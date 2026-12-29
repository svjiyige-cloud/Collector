// ─── rt-bridge 的本地乐观层（2026-10-15 从 rt-bridge.ts 抽出）───
// 两个职责（移动端桥接的离线优先核心）：
// 1. 本地乐观合并：真机实锤「toast 很快出来了，但卡片半天才变化」——
//    桥接层 transact 此前只发 Rust 等服务端广播回来才进显示层（中转网络
//    往返实测 ~550ms），移动端写操作从没有过本地乐观。补齐：写后立即把
//    ops 合并进**所有含该 entity 的订阅 key**（行级合并无 where 语义——
//    应用层消费 filter 消化，同 SDK write-through 行缓存口径；广播回来
//    pushData 权威接管，出队前乐观行保留与 SDK 队列语义一致）。
// 2. 在途写对账（断网恢复闪没根治）：断网期间乐观行进了显示层；网络恢复
//    rt-data 推全量帧（Rust 侧已合并——每帧都是该订阅的完整行集），**帧里
//    没有的在途行 = 服务端未落库**（WAL 还没发/正在发）→ 帧落地后重放补
//    回，消除「乐观行闪没再等补发」的窗口。行在帧里 = 服务端已知 → 移出
//    在途（值以权威为准——可能是别端更新的）。TTL 兜底：写让行离开某订阅
//    where 时（resolve 后行不再匹配 #1），该订阅的帧永远不含它——靠别的
//    key 的帧或 TTL 移出。
// lookup 合成 id / link / unlink 无真实行——跳过等权威（同 SDK opsToPatch）。
import { logDiag } from "@/lib/diag";
import type { QueryShape, TxOp } from "@unified-service/realtime/protocol";

type DataMap = Record<string, unknown[]>;

export interface RtOptimisticDeps {
  keyStore: Map<string, { data: DataMap; fresh: boolean }>;
  keySubs: Map<string, Set<() => void>>;
  /** 写队列非空探测（桥路径 = Rust WAL pending + JS hold 条目）：true 时
   *  在途写不过 TTL（collector_67abae75 待阅标完成回弹根治，语义对齐 JS SDK
   *  路径的 overlayOnAuthority——未 ack 队列重放覆盖权威帧、无 TTL）。 */
  hasQueuedWrites?: () => boolean;
}

// 跨集合只补符合目标状态的条目。原地更新仍保留转态行，供 useItems
// 在服务端确认前显示。一次性查询等非 JSON 键没有可用的 where。
function acceptsItem(key: string, row: Record<string, unknown>): boolean {
  if (!key.startsWith("{")) return true;
  try {
    const where = JSON.parse(key)?.items?.$?.where;
    return ["resolved", "archived"].every((k) =>
      typeof where?.[k] !== "boolean" || where[k] === (row[k] === true)
    );
  } catch {
    return true;
  }
}

export function createRtOptimistic(deps: RtOptimisticDeps) {
  const { keyStore, keySubs } = deps;
  const hasQueuedWrites = () => deps.hasQueuedWrites?.() === true;

  // ── 保险补拍（2026-10-30 collector_49e8a215「编辑已发送条目保存后 UI 不立即
  //    更新、广播回来才变」）——真机（Android beta.84 桥）实锤保存瞬间 UI 不动，
  //    而静态审查与隔离实测（seedQuery + transact + useQuery 探针渲染）里首拍
  //    bump 60ms 内必生效；真机运行环境的失效点无法远程确证（无 adb/无 WebView
  //    CDP）。工程兜底：touched 的 key 在 400ms 后补拍一次订阅 bump——幂等
  //    （重渲读同一 keyStore 现值，无写副作用），首拍正常时是一次空转
  //    reconcile，首拍在个别 WebView 环境被吞时由补拍接管显示；权威帧到达
  //    前后补拍都无害（帧落地走 pushData 独立 bump）。微任务拍与 React 18
  //    批渲染同拍无增益，不做。
  // ── 多拍化（2026-12-04 collector_aa5c775d「浮层/快录 sheet 保存后首页收集
  //    箱不可见、过了一会儿才看到」）——单拍 400ms 实锤不够：保存瞬间是
  //    Android WebView 上渲染最拥挤的窗口（sheet 退场 300ms + 键盘收起
  //    resize + Masonry 头插重排同窗竞争），首拍与 400ms 补拍双双落窗内被
  //    吞——行已 append 进 keyStore 但 UI 不重渲，直到下一个外部 bump（服务
  //    帧帧 / 用户交互）才可见；安静时段 #1（where/order/limit 订阅）帧间隔
  //    可达几十秒，用户观感就是「过了一会儿才看到」。三拍（400/1200/3000ms
  //    幂等空转）跨越风暴窗 + 可见性恢复钩子（WebView 后台挂起恢复必经
  //    visibilitychange，回前台补拍一拍 pending keys）——「写后可见」从依赖
  //    渲染时机运气变成确定性。──
  function rebounce(keys: string[]) {
    for (const k of keys) keySubs.get(k)?.forEach((f) => f());
  }
  const pendingRebounce = new Set<string>();
  let visHooked = false;
  function hookVisRebounce() {
    if (visHooked || typeof document === "undefined") return;
    visHooked = true;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;
      const keys = [...pendingRebounce];
      pendingRebounce.clear();
      for (const k of keys) keySubs.get(k)?.forEach((f) => f());
    });
  }

  // 探头聚合（2026-11-08 collector_2da4bc71 根治「日志好多警告」）：业务行
  // update 未命中订阅行集大概率是**按设计**的形态——写不在当前订阅视图里的
  // 行（MCP/Agent 写、别的分类/视图、已解决行、冷启动订阅未建立窗口……），
  // 真机实测 3 小时 240+ 条同一探头的 warn，把真错误（ticket/写失败）淹没。
  // 改为按 kind 每 30 分钟最多一条：首条照常报（发现链路保留），窗口内后续
  // 只累计次数，下一个窗口的首条带上「此前 N 条同类已合并」。
  const PROBE_AGG_MS = 30 * 60_000;
  const probeAgg = new Map<string, { n: number; at: number }>();
  function noteProbeWarn(kind: string, detail: string, level: "warn" | "info" = "warn") {
    const now = Date.now();
    const cur = probeAgg.get(kind);
    if (cur && now - cur.at < PROBE_AGG_MS) {
      cur.n++;
      return;
    }
    const merged = cur?.n ?? 0;
    probeAgg.set(kind, { n: 0, at: now });
    logDiag(kind, merged > 0 ? `${detail}（此前 ${merged} 条同类已合并）` : detail, level);
  }

  function applyLocalPatch(ops: TxOp[]) {
    const entities = new Set(ops.map((o) => o.entity));
    // 跨行集源行合成（2026-10-30 collector_2d17e9b2 搜索视图转待办后条目
    // 丢失）：update 落 append 时目标行集没有该行，但行常在**别的订阅行集**
    // 里（活路径：已解决行在 #3、不在 #1——reopen 后 append 进 #1 的是只带
    // resolved/resolvedAt 的半行，title/body/metadata 全缺 = 搜索 matchQ/
    // isTodoItem 当拍全不可判，得等服务端增量 ~550ms）。append 前按 id 跨
    // keyStore 找源行，源行打底 + op.data 覆盖 = 整行落目标集；找不到源
    //（真新行/冷启动订阅面空）维持半行原语义。惰性建表（无 append 不扫）。
    const srcMaps = new Map<string, Map<string, Record<string, unknown>>>();
    const srcRow = (entity: string, id: string) => {
      let m = srcMaps.get(entity);
      if (!m) {
        m = new Map();
        for (const [, e] of keyStore) {
          const rows = e.data[entity];
          if (!Array.isArray(rows)) continue;
          for (const r of rows) {
            const rid = (r as { id?: unknown }).id;
            if (typeof rid !== "string") continue;
            const prev = m.get(rid);
            const row = r as Record<string, unknown>;
            // 投影往往先注册。跨列表重开需要完整正文，且不能用旧领取行打底。
            if (!prev || (entity === "items" && typeof row.body === "string" &&
              (typeof prev.body !== "string" || Number(row.updated_at ?? 0) > Number(prev.updated_at ?? 0))))
              m.set(rid, row);
          }
        }
        srcMaps.set(entity, m);
      }
      return m.get(id);
    };
    // 观测探头（collector_49e8a215）：update 未命中任何含该 entity 的行集
    // （全部走 append）→ warn——正常只发生在「新订阅未含该行」的写入；真机
    // 编辑已有条目仍命中此探头 = keyStore 行集与显示脱节，deviceLog 直接暴露。
    // ⚠️ 2026-11-08 collector_2da4bc71「日志里怎么那么多警告」：探头只对**业务行**
    // （非 settings）的 update 计数——settings 偏好/diag 行由本地偏好态与
    // Rust rtstore 持有，桥接路径 JS keyStore 恒无落点，对它们报警没有诊断
    // 意义（diag 自身上报此前已按同理排除，混合事务仍会漏出 deviceLog id）。
    const probeOps = ops.filter(
      (o) =>
        o.op === "update" &&
        o.entity !== "settings" &&
        // 整行写（data 自带可渲染 body：新建 update 语法 / 全量编辑）无源行时
        // 走 append 是正常形态，不是「局部 update 无落点」的故障信号——排除出
        // 探针（2026-12-13 collector_9272eaff：quick 等保存面新建全走 update
        // 语法，不排除会让每次新建都刷一条 opt-miss 误报）
        typeof (o.data as { body?: unknown } | null | undefined)?.body !== "string" &&
        (!("id" in o) || typeof o.id !== "string" || (!o.id.startsWith("deviceLog:") && !o.id.startsWith("lookup:")))
    );
    /** 业务行 probe update 真正 merge 进某个键的计数（opt-miss 判据）。 */
    let mergedProbeKeys = 0;
    /** keyStore 里是否存在任何含该 entity 的订阅行集（opt-nokey 判据——
     *  没有落点分两种：订阅面压根不存在 vs 订阅在但该行不在任何行集）。 */
    let hadEntityKey = false;
    const touchedKeys: string[] = [];
    for (const [key, e] of keyStore) {
      let data = e.data;
      let touched = false;
      let probeMergedThisKey = false;
      for (const entity of entities) {
        const rows = data[entity];
        if (!Array.isArray(rows)) continue;
        hadEntityKey = true;
        let next = rows;
        let eTouched = false;
        for (const op of ops) {
          if (op.entity !== entity) continue;
          if (!("id" in op) || typeof op.id !== "string" || op.id.startsWith("lookup:")) continue;
          if (op.op === "delete") {
            const before = next.length;
            next = next.filter((r) => (r as { id?: string }).id !== op.id);
            if (next.length !== before) eTouched = true;
          } else if (op.op === "create" || op.op === "update") {
            const i = next.findIndex((r) => (r as { id?: string }).id === op.id);
            if (i >= 0) {
              // 幂等守卫：merge 后内容与现值相同则不动（对账重放高频复用同一路
              // 径——引用不变才不触发订阅 bump，防反复重渲）
              const cur = next[i] as Record<string, unknown>;
              const merged: Record<string, unknown> = { ...cur, ...op.data, id: op.id };
              let same = true;
              for (const k of Object.keys(merged)) if (merged[k] !== cur[k]) { same = false; break; }
              if (same) continue;
              next = next.map((r, j) => (j === i ? (merged as unknown) : r));
              eTouched = true;
              if (op.op === "update" && op.entity !== "settings") probeMergedThisKey = true;
            } else {
              const src = op.op === "update" ? srcRow(entity, op.id) : undefined;
              // ⚠️ 无源 update 不改 append 半行（2026-12-09 collector_f586df4f
              // 「待阅标已完成又进收集箱」第五次复发实锤）：跨行集源行合成
              // 只在**别处真有可渲染整行**时才有意义（reopen：行在 #3，append
              // 进 #1 的是带 body 的整行）；源行缺失或只是无 body 的投影行
              //（INDEX_QUERY）时 append 出来的 `{id, ...op.data}` 既不可渲染
              //（视图 sorted() 必滤无 body 行）又曾污染 use-items 的活跃行
              // 守门（liveActiveIds 曾把无 resolved 的半行当未解决活跃行）→
              // 快照里该条的陈旧 resolved:false 行放行进收集箱。跳过。
              // ── 2026-12-13 collector_9272eaff（「quick 窗保存的条目要等一会
              // 儿才能在主窗看见」二次排查，两窗同时可见）──：保存面新建一律走
              // `tx.items[id].update({整行})`（id 本地新生成，InstantDB upsert
              // 惯用法），跨窗广播到兄弟窗时对方 keyStore 无源行——旧判据只认
              // 「跨行集源行」，把**op 自带整行**的新建也跳过，兄弟窗只能等 WS
              // 往返的服务端权威帧（几百 ms～数秒，中转更慢）才见新条目，跨窗
              // 即时可见（collector_99c95f4b）被半行守卫回归吃掉。判据补 op.data：
              // 自带可渲染正文（body 是 string）= 整行写，append 安全（新建带
              // resolved/archived/createdAt 全字段，活跃行守门无碍）；局部写
              //（metadata/resolve 单字段）无 body，照旧跳过半行。
              const srcBody = src && typeof (src as { body?: unknown }).body === "string";
              const opBody =
                typeof (op.data as { body?: unknown } | null | undefined)?.body === "string";
              // 独立状态行的 update 自带整行，只有匹配该前缀的增量订阅才能接收。
              const state = entity === "settings" && op.data?.key === "state";
              if (state) {
                const where = JSON.parse(key)?.settings?.$?.where?.id;
                if (!where?.$gte || op.id < where.$gte || op.id >= where.$lt) continue;
              }
              if (op.op === "update" && !srcBody && !opBody && !state) continue;
              const added = { ...(src ?? {}), ...(op.data ?? {}), id: op.id };
              if (entity === "items" && !acceptsItem(key, added)) continue;
              next = [...next, added];
              eTouched = true;
            }
          }
        }
        if (eTouched) {
          data = { ...data, [entity]: next };
          touched = true;
        }
      }
      // fresh 透传原值：权威帧上的乐观补丁仍算权威内容（广播回来同值覆盖无感）
      if (touched) {
        keyStore.set(key, { data, fresh: e.fresh });
        touchedKeys.push(key);
        keySubs.get(key)?.forEach((f) => f());
      }
      if (probeMergedThisKey) mergedProbeKeys++;
    }
    // 探头与保险补拍（上方块注释）：**纯 update** 未命中任何行集（落成 append
    // 半行）→ warn 记档——新建（create 走 append 是正常形态）与 create+update
    // 混合（同 id 先 append 后 merge 命中）不误报；真机编辑已有条目命中此
    // 探头 = keyStore 行集与显示层脱节，deviceLog 直接暴露断点。
    // 盲区补记（2026-10-30 collector_37227926 排查实锤）：touchedKeys 为空
    // （keyStore 里**没有任何含该 entity 的订阅**——rt_sub 在途/重连窗口/
    // 订阅被重置）时 update 静默落空，连 opt-miss 都不记——排查黑洞。分开
    // 记 opt-nokey，把「写发生时订阅面是否存在」也变成可观测。
    if (probeOps.length > 0 && mergedProbeKeys === 0) {
      const ids = probeOps
        .map((o) => ("id" in o ? String(o.id) : "?"))
        .join(",");
      const probeEntities = [...new Set(probeOps.map((o) => o.entity))].join("/");
      if (touchedKeys.length > 0) noteProbeWarn("opt-miss", `update 未命中任何订阅行集（走 append）：${ids}`);
      else if (!hadEntityKey)
        noteProbeWarn(
          "opt-nokey",
          `update 落空：keyStore 无含 ${probeEntities} 的订阅（订阅未建立/重连窗口）：${ids}`
        );
      // 订阅在、但该行不在任何行集（跨端 resolve 后已不在 #1 / 重连窗口）：
      // update 无可渲染落点，按设计跳过半行 append（见上方 else 分支注释）
      // ——info 留痕不报警（正常形态，warn 会淹没真故障）。
      else noteProbeWarn("opt-skip", `update 无落点（该行不在任何订阅行集，跳过半行 append）：${ids}`, "info");
    }
    if (touchedKeys.length > 0) {
      // 多拍补拍（见上方块注释）：三拍 + 可见性恢复各拍一次 pending keys，
      // 全部幂等——首拍正常时后续是空转 reconcile（重渲读同一 keyStore 现值）。
      for (const k of touchedKeys) pendingRebounce.add(k);
      hookVisRebounce();
      for (const ms of [400, 1200, 3000])
        setTimeout(() => {
          rebounce(touchedKeys);
          // 末拍收账：清 pending（仍不可见只剩 visibilitychange 一条腿的场景
          // 是「WebView 长期后台」，回来时 visibility 钩子已足够）
          if (ms === 3000) for (const k of touchedKeys) pendingRebounce.delete(k);
        }, ms);
    }
  }

  // 在途写按 id **累积**（2026-10-30 collector_2d17e9b2 搜索视图转待办后条目
  // 丢失）：同 id 的连续多笔写（先 reopen 的 resolved:false、再转待办的
  // metadata.todo）此前 Map 整笔覆盖——无帧窗口（订阅 init 在途/重连）里只有
  // 最后一笔进 overlay，前一笔的字段被顶掉 = 行停留在旧集合分类（resolved
  // 垫场滤掉、all 垫场进不去），条目从所有视图蒸发直到权威帧。改字段级累积：
  // update/create 的 data 合并（同字段后写胜）、delete 重置为 del。
  const inflight = new Map<string, { entity: string; del: boolean; data: Record<string, unknown>; at: number }>();
  const INFLIGHT_TTL = 60_000;

  // 全量帧、增量帧和同 id 后续写必须共用过期规则。否则旧领取补丁
  // 会在回前台时重放，或借下一次 metadata 更新重新获得完整 TTL。
  const expired = (at: number, now: number) => now - at > INFLIGHT_TTL && !hasQueuedWrites();

  /** 写入在途记账（transact / finalizeHold 的 ops；Map by id 字段级累积）。 */
  function trackInflight(ops: TxOp[]) {
    const now = Date.now();
    for (const op of ops) {
      if (!("id" in op) || typeof op.id !== "string" || op.id.startsWith("lookup:")) continue;
      if (op.op === "delete") {
        inflight.set(op.id, { entity: op.entity, del: true, data: {}, at: now });
        continue;
      }
      if (op.op !== "update" && op.op !== "create") continue; // link/unlink 无行——等权威（同 applyLocalPatch 口径）
      const d = (op.data ?? {}) as Record<string, unknown>;
      const prev = inflight.get(op.id);
      inflight.set(op.id, {
        entity: op.entity,
        del: false,
        // create 接在 delete 后 = 重建：丢弃删前残留字段，以 create 全行为基
        data: prev && !prev.del && prev.entity === op.entity && !expired(prev.at, now) ? { ...prev.data, ...d } : d,
        at: now,
      });
    }
  }

  /** rt-data 帧落地后对账（值感知，2026-10-30 collector_37227926「已领取
   *  tab 查看显示旧值、过一会儿才变新」根治）：帧里没有的在途行重放补回
   *  （原语义）；帧里**有**该行时按 op 类型分——
   *  - update：帧行按 op.data **字段级比对**——全部相等 = 写已体现（落库
   *    后的广播帧），清账；任一不等 = 帧行没体现这次写（重连 init 帧的
   *    快照生成于写落库之前——服务端行已是新值、帧却是旧值），重放保住
   *    乐观值，记账保留等下一个真帧再验。旧行为「行存在即清账」正是滞后
   *    窗口的根：乐观值被旧 init 帧覆盖后无人再救，UI 显示旧值直到该行
   *    被任何端再写一次（连 router 写 metadata 的广播帧都算）——用户实测
   *    「编辑后查看还是旧的，过了约 9 秒才变新」（写落库 → router 派发写
   *    之间的空窗，审计+设备日志三方对时还原）。
   *  - delete：行消失才算落（行还在 = 删在途，重放滤行）。
   *  - create/upsert：行存在 = 幂等完成，清账。
   *  ⚠️ 权衡：值不等也可能来自**别端同字段写**（我的写在途、别端先落库）
   *    ——重放会把显示拉回我的值，但仅本地显示层（重放只 applyLocalPatch
   *    不上网），下个权威帧自然回正，60s TTL 兜底；比「静默丢乐观值、旧
   *    帧无人推翻」伤得小。 */
  function reconcileInflight(data: DataMap) {
    if (inflight.size === 0) return;
    const now = Date.now();
    const replay: TxOp[] = [];
    const findRow = (id: string): Record<string, unknown> | null => {
      for (const rows of Object.values(data)) {
        if (!Array.isArray(rows)) continue;
        for (const r of rows) {
          if ((r as { id?: string }).id === id) return r as Record<string, unknown>;
        }
      }
      return null;
    };
    for (const [id, e] of inflight) {
      // 写队列非空 = 在途写仍在 Rust WAL / hold 里、终将落库——TTL 不弃账
      // （collector_67abae75：WAL 积压 3-7 分钟期间 60s TTL 到期，重连 init
      // 帧带着无 reviewedAt 的服务器行到达，乐观值被冲掉 → 待阅条目回弹。
      // 队列清空后回到正常 TTL 兜底，别端同字段写仍能回正）
      if (expired(e.at, now)) {
        inflight.delete(id);
        continue;
      }
      const row = findRow(id);
      if (e.del) {
        // 行还在 = 删在途；行消失才算落
        if (row != null) replay.push({ op: "delete", entity: e.entity, id } as TxOp);
        else inflight.delete(id);
        continue;
      }
      if (row == null) {
        // 帧里没有在途行：写未落库，重放累积字段保乐观
        replay.push({ op: "update", entity: e.entity, id, data: e.data } as TxOp);
        continue;
      }
      // 累积写全字段比对（原语义，见上方块注释）：全等 = 已体现清账；
      // 任一不等 = 帧没体现这次写（旧 init 帧），重放保乐观。对象字段
      //（metadata 这类）按值比——服务端回显的是等值新引用，引用比较会把
      // 已确认的写一直挂在账上直到 TTL（垫场 overlay 消费面没有 keyStore
      // 引用回写那一轮兜底，collector_2d17e9b2）
      const fieldEq = (a: unknown, b: unknown): boolean => {
        if (a === b) return true;
        if (a !== null && b !== null && typeof a === "object" && typeof b === "object")
          return JSON.stringify(a) === JSON.stringify(b);
        return false;
      };
      let done = true;
      for (const k of Object.keys(e.data)) {
        if (!fieldEq(row[k], e.data[k])) {
          done = false;
          break;
        }
      }
      if (done) inflight.delete(id);
      else replay.push({ op: "update", entity: e.entity, id, data: e.data } as TxOp);
    }
    if (replay.length > 0) applyLocalPatch(replay);
  }

  /** 增量帧在途对账（2026-12-18 collector_4fff2640，rt-data patch 化配套）：
   * patch 只含**变化行**——出现的行照 reconcileInflight 同款比对清账/重放；
   * 不在 patch 里的在途行不做任何判断（行没变化 ≠ 未落库），留给全量帧
   * （reset）/回前台 resync / TTL 兜底。 */
  function reconcileInflightPatch(patch: { put: Record<string, unknown[]> }) {
    if (inflight.size === 0) return;
    const rows = new Map<string, Record<string, unknown>>();
    for (const list of Object.values(patch.put ?? {})) {
      if (!Array.isArray(list)) continue;
      for (const r of list) {
        const id = (r as { id?: string })?.id;
        if (typeof id === "string") rows.set(id, r as Record<string, unknown>);
      }
    }
    if (rows.size === 0) return;
    const replay: TxOp[] = [];
    const fieldEq = (a: unknown, b: unknown): boolean => {
      if (a === b) return true;
      if (a !== null && b !== null && typeof a === "object" && typeof b === "object")
        return JSON.stringify(a) === JSON.stringify(b);
      return false;
    };
    const now = Date.now();
    for (const [id, e] of inflight) {
      if (expired(e.at, now)) {
        inflight.delete(id);
        continue;
      }
      const row = rows.get(id);
      if (row == null) continue; // patch 没提这行：不下结论（见块注释）
      if (e.del) {
        // 行还在 patch 里 = 删在途，重放滤行
        replay.push({ op: "delete", entity: e.entity, id } as TxOp);
        continue;
      }
      let done = true;
      for (const k of Object.keys(e.data)) {
        if (!fieldEq(row[k], e.data[k])) {
          done = false;
          break;
        }
      }
      if (done) inflight.delete(id);
      else replay.push({ op: "update", entity: e.entity, id, data: e.data } as TxOp);
    }
    if (replay.length > 0) applyLocalPatch(replay);
  }

  /** 垫场行集合并本地在途写（消费侧接口，经 rt-bridge 的 overlayLocalWrites
   *  导出）：在途 update/create 的 data 按 id merge 进 rows 里**已存在**的行
   *  （无该 id 忽略——绝不 append 半行）；在途 delete 把行滤掉。
   *  场景（2026-10-30 collector_b78740e3 待阅删备注实锤）：#3 等条件订阅
   *  权威帧未达时，use-items 的 resolved/all 垫场走 snapshot state（不经
   *  keyStore）——写操作在 keyStore 无落点（opt-miss 探头实锤），垫场数据
   *  不动 = 删完备注卡片驻留待阅、aiNote 还是旧值，直到权威帧（1000 行经
   *  中转秒级）到达才消失。overlay 让垫场也吃到本地写；权威帧落地后消费
   *  侧自然用帧数据（reconcileInflight 同步清记账，无重叠窗口）。
   *  ⚠️ 跨集写（resolved 翻转这类改变订阅 where 归属的字段）在「先滤后
   *  overlay」的消费面两头落空（旧集被滤、新集进不去）——消费侧必须把
   *  overlay 提到分类过滤**之前**（use-items 垫场基盘，collector_2d17e9b2）。 */
  function overlayInflight(entity: string, rows: unknown[]): unknown[] {
    if (inflight.size === 0) return rows;
    const now = Date.now();
    // 先收集（行 id → 累积在途写），再单趟重建——首个命中的行起分叉
    // （前缀 slice + 逐行 push，删的跳过），无原地位移、无索引漂移
    const hits = new Map<string, { del: boolean; data?: Record<string, unknown> }>();
    for (const [id, e] of inflight) {
      // 与 reconcileInflight 同口径：队列非空时在途写不过期（垫场不被旧帧冲掉）
      if (expired(e.at, now)) continue;
      if (e.entity !== entity) continue;
      hits.set(id, { del: e.del, data: e.data });
    }
    if (hits.size === 0) return rows;
    let out: unknown[] | null = null;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i] as { id?: unknown };
      const hit = typeof row.id === "string" ? hits.get(row.id) : undefined;
      if (!hit) {
        // 已分叉则后续行全部跟栈（含命中行之间的普通行）
        out?.push(row);
        continue;
      }
      if (out === null) out = rows.slice(0, i);
      if (hit.del) continue; // 跳过 = 从垫场行集移除
      out.push({ ...row, ...(hit.data as Record<string, unknown>), id: row.id });
    }
    return out ?? rows;
  }

  return {
    rejectDeletes(ids: string[], row?: string) {
      for (const id of ids) {
        const hit = inflight.get(id);
        if (hit?.entity === "items" && hit.del) inflight.delete(id);
        for (const [key, state] of inflight) if (state.entity === "settings" &&
          (key === "state:deletions:" + id || key.endsWith(":state:deletions:" + id)))
          inflight.delete(key);
      }
      if (!row) return;
      const hit = inflight.get(row);
      const value = hit?.data.value;
      if (hit?.entity !== "settings" || !Array.isArray(value)) return;
      const rejected = new Set(ids);
      hit.data = { ...hit.data, value: value.filter((id) => !rejected.has(id)) };
    },
    applyLocalPatch,
    trackInflight,
    reconcileInflight,
    reconcileInflightPatch,
    overlayInflight,
  };
}

/** 未用（类型保活：QueryShape 是 keyStore 键的来源类型）。 */
export type _QueryShape = QueryShape;
