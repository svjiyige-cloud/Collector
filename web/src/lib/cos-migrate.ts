/**
 * 存量图片迁移：R2（api.instantdb.pro/files）→ 腾讯 COS（2026-10-05）。
 *
 * 语义（用户四条要求）：
 * - 设置开启「腾讯 COS 图床」（settings `cosImage`）即触发；
 * - **完全后台**：串行逐张下载→上传，fire-and-forget，不阻塞任何操作，
 *   关掉设置面板照常进行（模块层状态机，不依赖组件存活）；
 * - **实时进度**：total/done/failed 持久化 + 订阅广播（设置面板进度条）；
 * - **断网续传**：断网中止本轮（进度保留），online / WS 重连事件自动续跑；
 *   幂等根基 = 扫描只认 body 里的 R2 URL——已迁移的图 URL 已是 COS 域，
 *   重扫自然跳过，无需逐张记账。
 *
 * 回填竞态防御（与 image-outbox 全量回填同源）：回填前**重读该条目当前
 * body**（live 数据 ref），在最新内容上只做 URL 替换——迁移期间用户的编辑
 * 不会被扫描时的旧快照洗掉。条目已删则跳过回填（孤儿对象可接受，同 R2
 * 孤儿语义）。回填只送 body 字段（编辑保存只送内容字段原则）。
 *
 * 失败语义：网络层失败（断网/超时）中止本轮等恢复事件；业务失败（HTTP
 * 4xx/5xx）保留 R2 链接跳过计 failed。一轮下来毫无进展（纯失败）即停转，
 * 不空转烧流量——重开开关 / 重启 / 网络恢复都会再触发一轮。
 *
 * 下载 R2 走 relayUrl（中转免梯场景 R2 直连不通）；上传 COS 直连腾讯云
 * （relayUrl 不改写 myqcloud，这正是迁移的目的）。
 */
import { db, type Item } from "@/lib/realtime";
import { cosUpload } from "@/lib/cos";
import { relayUrl } from "@/lib/relay";
import { logDiag } from "@/lib/diag";

const STORE_KEY = "collector:cos-migrate";
const R2_FILE = /https:\/\/api\.instantdb\.pro\/files\/unified-collector\/([A-Za-z0-9._-]+)/g;
/** R2 URL → COS URL（同 key——R2 的 /files/<app>/<name> 路径即桶内对象名）。 */
const COS_PUBLIC = "https://image-bed-1315938829.cos.ap-nanjing.myqcloud.com";

export interface CosMigrateState {
  total: number;
  done: number;
  failed: number;
  running: boolean;
  /** 剩余为 0 时置位——此后不再自动跑（重开开关重置）。 */
  finished: boolean;
}

const EMPTY: CosMigrateState = { total: 0, done: 0, failed: 0, running: false, finished: false };

function load(): CosMigrateState {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as CosMigrateState) } : { ...EMPTY };
  } catch {
    return { ...EMPTY };
  }
}

// ─── 状态广播（设置面板进度条订阅；useSyncExternalStore 形状）───
let state: CosMigrateState = load();
const cbs = new Set<() => void>();
const emit = () => {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    // quota 等：进度是可再生的（重扫即得），持久化失败不阻断
  }
  cbs.forEach((cb) => cb());
};
export function subscribeCosMigrate(cb: () => void): () => void {
  cbs.add(cb);
  return () => {
    cbs.delete(cb);
  };
}
export function getCosMigrate(): CosMigrateState {
  return state;
}
const patch = (p: Partial<CosMigrateState>) => {
  state = { ...state, ...p };
  emit();
};

// ─── 数据源（Main 喂全量条目——迁移器自己不建订阅）───
let itemsRef: Item[] = [];
let wantRun = false;
let loopRunning = false;
/** 本会话已成功上传的 R2 URL（重扫过滤——回填经 SDK 队列 + live query 推回
 *  有时延，立即重扫会看到旧 body 把同一张图传两遍；跨会话靠 body 已回填
 *  自然跳过，极端时序（上传成功回填未落）重传是 COS 同 key 幂等覆盖，自愈）。 */
const migrated = new Set<string>();

/** live 条目集快照（含归档/已解决——R2 引用可能在任何视图的条目里）。 */
export function attachCosMigrateItems(items: Item[]): void {
  itemsRef = items;
  if (wantRun && !loopRunning) ensureCosMigration();
}

/** 扫描当前条目集里待迁移的 R2 引用（幂等：COS 域不匹配 + 会话内已传）。 */
function scanTasks(): { id: string; urls: string[] }[] {
  const tasks: { id: string; urls: string[] }[] = [];
  for (const it of itemsRef) {
    if (typeof it.body !== "string") continue;
    const urls = [...new Set([...it.body.matchAll(R2_FILE)].map((m) => m[0]!))]
      .filter((u) => !migrated.has(u));
    if (urls.length > 0) tasks.push({ id: it.id, urls });
  }
  return tasks;
}

/** 启动/续跑迁移（幂等）。触发源：开关开启、Main 挂载、网络恢复、items 更新。
 *  finished 不阻断：开关开着即持续看护——快照期扫空置 finished 后 live 首包
 *  发现新 R2 图（或迁移期间用户新存的图）照样续迁。 */
export function ensureCosMigration(): void {
  if (state.running || loopRunning) return;
  const tasks = scanTasks();
  if (tasks.length === 0) {
    if (!state.finished) patch({ finished: true, running: false });
    return;
  }
  wantRun = true;
  const remaining = tasks.reduce((n, t) => n + t.urls.length, 0);
  // 进度基线：恢复场景 total 对齐 done + remaining（不回退；期间有删除只会
  // 让进度显示保守，不会跳变）
  patch({
    running: true,
    failed: 0, // failed 是「本轮」口径——重试轮清零重记
    total: Math.max(state.total, state.done + remaining),
  });
  void runLoop();
}

/** 开关关闭：当前图做完即停（进度保留，重开开关续跑）。 */
export function pauseCosMigration(): void {
  wantRun = false;
}

/** 网络层失败（断网/超时）判定——中止本轮等恢复事件；业务错误走 failed 计数。 */
const isNetError = (e: unknown) =>
  e instanceof TypeError || (e instanceof Error && e.name === "TimeoutError");

async function runLoop(): Promise<void> {
  loopRunning = true;
  try {
    while (wantRun) {
      const tasks = scanTasks();
      if (tasks.length === 0) {
        patch({ running: false, finished: true });
        logDiag("cos-migrate", `迁移完成（累计 ${state.done} 张）`);
        return;
      }
      let doneRound = 0;
      let netStalled = false;
      for (const t of tasks) {
        if (!wantRun) break;
        /** 本条目本轮成功的替换对（回填在最新 body 上重放）。 */
        const repls: Array<[string, string]> = [];
        for (const url of t.urls) {
          if (!wantRun) break;
          const name = url.match(/\/files\/unified-collector\/([A-Za-z0-9._-]+)/)?.[1];
          if (!name) continue;
          try {
            // 下载 R2（中转跟随设置；空 Referer 防盗链兼容）→ COS 同 key 直传
            const r = await fetch(relayUrl(url), { referrerPolicy: "no-referrer" });
            if (!r.ok) throw new Error(`下载 HTTP ${r.status}`);
            const blob = await r.blob();
            await cosUpload(blob, `unified-collector/${name}`);
            migrated.add(url);
            repls.push([url, `${COS_PUBLIC}/unified-collector/${name}`]);
            doneRound++;
            patch({ done: state.done + 1 });
          } catch (err) {
            patch({ failed: state.failed + 1 });
            logDiag(
              "cos-migrate",
              `失败保留 R2 ${url.slice(0, 90)}：${err instanceof Error ? err.message : String(err)}`,
              "warn"
            );
            if (isNetError(err)) netStalled = true;
          }
          if (netStalled) break;
        }
        if (netStalled) break;
        // 回填前重读该条目最新 body，在其上重放替换——迁移期间的用户编辑
        // 不被洗掉；条目已删则跳过（对象孤儿可接受）。只送 body 字段。
        const cur = latestBody(t.id);
        if (repls.length > 0 && cur != null) {
          let next = cur;
          for (const [from, to] of repls) next = next.split(from).join(to);
          void db.transact(db.tx.items[t.id].update({ body: next })).catch(() => {});
        } else if (repls.length > 0) {
          logDiag("cos-migrate", `条目 ${t.id} 已删，跳过回填（对象已入 COS）`);
        }
      }
      if (netStalled || doneRound === 0) {
        // 断网中止（进度已持久化，恢复事件再续——wantRun 保持，attach/online
        // 会再触发）；纯失败无进展则降下 wantRun（不再被 live 推送反复叫醒
        // 空转，等显式触发：重开开关 / 重启 / 网络恢复事件）
        if (doneRound === 0 && !netStalled) wantRun = false;
        patch({ running: false });
        return;
      }
      // 本轮有进展但还有残留（failed 跳过的）——歇一拍继续重扫重试
      if (scanTasks().length > 0) await new Promise((r) => setTimeout(r, 5000));
    }
    patch({ running: false });
  } finally {
    loopRunning = false;
  }
}

/** live 数据里某条目的当前 body（null = 已删/不可见）。 */
function latestBody(id: string): string | null {
  const it = itemsRef.find((i) => i.id === id);
  return it && typeof it.body === "string" ? it.body : null;
}

/** 重置为未迁移态（设置里显式「重新迁移」用——正常流程不需要）。 */
export function resetCosMigration(): void {
  wantRun = false;
  patch({ ...EMPTY });
}
