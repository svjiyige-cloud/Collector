// ─── 跨窗保存接收口（Android 浮层 → 主窗）───
// 挂在 Main = 过密码门才生效——gate 期间零请求是架构红线。浮层移交的
// 条目 + pending 图 blob。图片先入本地 IndexedDB（adoptPendingImage——
// 浮层与主窗 origin 隔离，blob 必须显式带过来，卡片的 CardImage 命中本地
// 渲染不 shimmer，上传由主窗 outbox 接管）。条目落库按 `.ok` 送达标记分流
// （2026-12-13 collector_e8d1d474）：原生直写已上网 → **仅本地补丁**
// （adoptLocalOnly，立即可见不上网）；未确认 → transact 承担交付。
// 2026-09-27 用户定案「用户感受必须是本地优先，不管几个 WebView」。
// ⚠️ 2026-10-29 起浮层在 :ball 独立进程（Android 耗电整改
// collector_e1d65773）：原「浮层 → MainActivity.pushCrossSave 直调主窗
// evaluateJavascript」的进程内通路消失，改为文件 IPC ——
// QuickPanel.savedItem 把整包 JSON 落 cross-save 存档 + 写 cross-save-now.flag
// 唤醒信号 → 主进程 ipcPoll 读删信号后派 `collector-cross-save` 事件 → 本
// hook 立刻 drain（毫秒级 → ~1s 级，功能不变）。
// 同一 effect 还管两件事：① main-ready.flag 就绪信号——Kotlin 侧
// IpcFlags.mainReady 据此判定送达（只看 WebView 存在会把密码门期间的浮层
// 保存误判送达后静默吞掉，浮层还删了本地 pending = 条目+图全丢）；②
// cross-save 兜底存档收养——主窗不健在时浮层落盘的整包 JSON（图片 blob
// 不再困死浮层 origin 的 IndexedDB，2026-09-27 两条 img-pending 永久滞留的
// 根治），挂载即一轮 + 30s 常态扫（flag 读失败误 stash 的场景也覆盖）。
import { useEffect } from "react";
import { adoptLocalOnly, db, isAndroidApp } from "@/lib/realtime";
import { applyMetaPatch, queueMetaPatch, type MetaPatch } from "@/lib/meta-patch";
import { mergedSnapshot } from "@/lib/snapshot";
import { base64ToArrayBuffer } from "@/lib/floating-ball";
import { adoptPendingImage } from "@/lib/image-outbox";
import { logDiag } from "@/lib/diag";

export function useCrossSave() {
  useEffect(() => {
    type CrossSaveItem = Record<string, unknown> & {
      /** ext（2026-10-25 附件）：浮层已在本地算好原扩展名——普通文件
       *  （pdf/zip/docx）无法从 MIME 反推可靠后缀，缺省回落图片映射表。 */
      images?: { id: string; type: string; b64: string; ext?: string }[];
      /** 浮层直派任务的收养存档（2026-12-22 collector_da47a8b9）：派发状态由
       *  原生 OverlayDispatcher 独占写，收养只做显示补丁 + 内容交付。 */
      dispatch?: boolean;
      /** 浮层编辑 / 召回已有条目的 metadata 补丁（2026-12-23）：不入条目数据，
       *  收养时入待发箱按服务端最新行套用。 */
      metaPatch?: unknown;
    };
    const EXT_BY_TYPE: Record<string, string> = {
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/webp": "webp",
      "image/gif": "gif",
    };
    /** 非图片附件的扩展名兜底（type/subtype → 后缀字符集收敛）。 */
    const extOf = (img: { type: string; ext?: string }): string => {
      if (typeof img.ext === "string" && /^[a-z0-9]{1,10}$/i.test(img.ext)) return img.ext;
      const mapped = EXT_BY_TYPE[img.type];
      if (mapped) return mapped;
      const sub = img.type.split("/")[1]?.replace(/[^a-z0-9]/gi, "").toLowerCase();
      return sub && sub.length <= 10 && sub !== "octetstream" ? sub : "bin";
    };
    const adoptItem = async (item: CrossSaveItem, nativeSent: boolean) => {
      if (typeof item?.id !== "string") return;
      // metaPatch（2026-12-23）：浮层编辑 / 召回已有条目的 metadata 变化——补丁
      // 不进条目数据（整列照抄 = 拿浮层的旧副本洗掉路由器 / Agent 写的领取键），
      // 由这里入待发箱、按服务端最新行套用（lib/meta-patch）
      const { id, images, dispatch, metaPatch, ...fields } = item;
      try {
        if (Array.isArray(images)) {
          for (const img of images) {
            if (typeof img?.id !== "string" || typeof img?.b64 !== "string") continue;
            const buf = base64ToArrayBuffer(img.b64);
            await adoptPendingImage(
              img.id,
              new Blob([buf], { type: img.type || "image/png" }),
              extOf(img),
              id // itemId：回填按 id 直查兜底（见 adoptPendingImage 注释）
            );
          }
        }
      } catch {
        // 图入库失败不拦条目（图片丢失可接受，条目不能丢）
      }
      if (dispatch === true) {
        // 浮层直派任务的收养存档（2026-12-22 collector_da47a8b9）：条目的派发
        // 状态（claimed / shareToUid / metadata）由原生 OverlayDispatcher 独占写
        // ——占位 → 派发 → 终态 / 回滚在 :ball 后台线程串行跑，主窗若把存档里
        // 的占位态发上服务端，可能盖掉随后落地的终态（会话 key / router 留痕，
        // 正是旧版「条目停在进行中却没有会话」的成因之一）。这里只做两件事：
        // ① 显示层乐观补丁（立即进「进行中」，权威帧到达后回正）；② 内容字段
        // 交付——任务万一发不出去条目也不丢；内容段带 createdAt，服务端重放
        // 挡板只应用内容字段，与派发状态互不干扰。
        void adoptLocalOnly([db.tx.items[id].create(fields)]);
        const { claimed, shareToUid, metadata, ...content } = fields;
        db.transact(db.tx.items[id].update(content));
        return;
      }
      // 仅本地显示补丁里的 metadata = 本地行现状 + 补丁（待发箱随后按服务端
      // 最新行落库，权威帧到达后按字段比对清账）；补丁本身不随本地补丁上网
      const patch = metaPatch && typeof metaPatch === "object" ? (metaPatch as MetaPatch) : null;
      const shown = patch
        ? { ...fields, metadata: applyMetaPatch(mergedSnapshot().find((r) => r.id === id)?.metadata, patch) }
        : fields;
      if (nativeSent) {
        // 条目已在服务端（CrossSaveWriter 原生直写成功，伴生 .ok 标记）——
        // 收养只做**仅本地补丁**：乐观合并进订阅行集 = 打开主窗立即可见
        // （不依赖 Rust WS 是否健在）；不发送 = 绝不把存档里的旧字段回写到
        // 可能已被别端更新的服务端行上。权威帧到达按字段比对清账（等值即
        // 确认、不等本地重放 60s TTL 回正）。⚠️ 必须 create op 整行——update
        // 无源行会被半行守卫跳过（rt-bridge.transactLocal 注释）。
        void adoptLocalOnly([db.tx.items[id].create(shown)]);
      } else {
        // 原生直写未确认（失败/无凭据）——收养承担交付，照旧 transact
        //（update = upsert 幂等，交付语义与 2026-12-01 前一致）。
        db.transact(db.tx.items[id].update(fields));
      }
      if (patch) queueMetaPatch(id, patch);
    };
    // 直调口（存量通道）：无 .ok 送达标记信息，按「未确认」走 transact——
    // 交付优先（宁可重复一次幂等 update，不让条目滞留本地）。
    (window as unknown as { __collectorCrossSave?: (item: CrossSaveItem) => void }).__collectorCrossSave = (
      item
    ) => void adoptItem(item, false);

    let cancelled = false;
    const drain = async () => {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const list = await invoke<{ json: string; nativeSent: boolean }[]>("drain_cross_saves");
        const ids: string[] = [];
        for (const stash of list) {
          try {
            const item = JSON.parse(stash.json) as CrossSaveItem;
            if (typeof item?.id === "string") ids.push(item.id);
            await adoptItem(item, stash.nativeSent);
          } catch {
            // 坏档跳过（文件已删；条目另有浮层 SDK 队列/原生直写保底落库）
          }
        }
        // deviceLog 归因（2026-12-01 collector_c0283c8e）：主窗收养到浮层
        // 存档 = 说明主窗重启/打开时补了那批写。空轮不记（30s 常态扫）。
        if (ids.length)
          logDiag(
            "cross-save-drain",
            `收养 ${ids.length} 条浮层存档：${ids.join(",")}`
          );
      } catch {
        // invoke 不可用（isAndroidApp gate 下理论到不了这里）
      }
    };
    if (isAndroidApp) {
      void import("@tauri-apps/api/core").then(({ invoke }) => {
        if (!cancelled)
          void invoke("write_cache_flag", { name: "main-ready.flag", content: "1" }).catch(() => {});
      });
      void drain();
    }
    // 浮层保存的即时唤醒（原生侧 ipcPoll 读删 cross-save-now.flag 后派）：
    // 收到就立刻 drain，不用等 30s 常态扫——「保存完切回 app 条目已经在」
    const onWake = () => {
      if (!cancelled) void drain();
    };
    window.addEventListener("collector-cross-save", onWake);
    // 回前台必 drain（2026-12-13 collector_e8d1d474「浮层 sheet 保存后主窗
    // 过 ~1 分钟才看到」）：WebView 后台冻结期间，ipcPoll 派的
    // collector-cross-save 事件与 30s 扫的 interval 拍都会丢/延迟——用户
    // 「保存完切回主窗」的动作必经 visibilitychange，在这里收养一次 =
    // 本地补丁落显示层（离线也立即可见），确定性不依赖任何事件运气。
    const onVisible = () => {
      if (!cancelled && document.visibilityState === "visible") void drain();
    };
    document.addEventListener("visibilitychange", onVisible);
    const timer = isAndroidApp ? setInterval(() => void drain(), 30_000) : null;

    return () => {
      cancelled = true;
      window.removeEventListener("collector-cross-save", onWake);
      document.removeEventListener("visibilitychange", onVisible);
      delete (window as unknown as { __collectorCrossSave?: unknown }).__collectorCrossSave;
      if (timer) clearInterval(timer);
      if (isAndroidApp) {
        // 失活：退出登录回密码门期间不再假装可送达（onWebViewCreate 也会
        // 代际重置，双保险）
        void import("@tauri-apps/api/core").then(({ invoke }) => {
          void invoke("write_cache_flag", { name: "main-ready.flag", content: "0" }).catch(() => {});
        }).catch(() => {});
      }
    };
  }, []);
}
