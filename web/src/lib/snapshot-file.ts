// ─── 桌面快照文件层（2026-11-22 collector_ed2b4233 用户定案「不该放
//     localStorage 的就不要放啊！彻底根治！重构！」）───
// 全库快照（1-2MB 大值）此前落 WKWebView localStorage，是它 5MB 配额里的
// 绝对大头：低频副本/idle 写穿透每轮全量重写同一键，SQLite 文件 + WAL 物理
// 膨胀后写通道整体失效（deviceLog 实锤：值不超限也 QuotaExceededError、
// removeItem 自愈无效——删除只标记不回收页）。快照放 LS 的唯一硬理由是
// MCP 跨进程读（Node 只读 WKWebView 的 LS SQLite 文件）——本层把这条迁到
// 独立 JSON 文件（Rust snapshot_file_write/read 命令，`<config_dir>/
// snapshot.json`，内容 `{v,tag,at,rows}`，原子写 tmp+rename）：
// - **读**：模块加载即拉文件喂内存镜像（readSnapshot 的桌面首帧数据源，
//   替代 LS 副本垫场）；
// - **写**：唯一写者 = 主窗（snapshot.ts 的 syncBackup 低频路径 + 删除路径
//   即时重写）；quick/浮层窗不写（它们的召回走 IDB/内存合并层，MCP 视野
//   由主窗覆盖）；
// - **迁移自愈**：模块加载顺手清 LS 里的旧快照键——给 LS 腾出被占的
//   1-2MB 逻辑配额，其他小键（auth/草稿/队列/墓碑）的写通道随即恢复。
// tag 与当前数据域的匹配在读时校验（模块加载早于 account-scope 初始化时
// currentScopeTag 还取不到）——不匹配（切号后旧域文件尚未被新域覆盖）就
// 不垫场：闪别账号内容比空一帧更糟，IDB 分域预热几十 ms 内接管。
// 从 snapshot.ts 拆出（守 550 行守卫线），消费面单一为 snapshot.ts。
import type { Item } from "@/lib/realtime";
import { logDiag } from "@/lib/diag";
import { isDesktop } from "@/lib/platform";
import { currentScopeTag } from "@/lib/account-scope";

import { parseSnapshot, snapshotDelta } from "./snapshot-rows";
const LS_KEY = "collector:items-snapshot";

interface SnapshotFileShape {
  v?: number;
  tag?: string;
  at?: number;
  rows?: unknown;
}

function validItems(arr: unknown): Item[] {
  if (!Array.isArray(arr)) return [];
  return (arr as Item[]).filter(
    (i) => i && typeof i.id === "string" && typeof i.body === "string"
  );
}

let fileSnapRows: Item[] | null = null; // 文件行内存镜像（待 tag 校验）
let fileSnapTag = "";
let saved = new Map<string, Item>();
let gen: string | undefined;
let patches = 0;
let persistedTag = "";
let writes = Promise.resolve();
let requested = false;

// 模块加载即拉文件 + 清 LS 旧键（import 副作用——与原 LS 垫场同为启动期就绪）
if (isDesktop && "__TAURI_INTERNALS__" in globalThis) {
  void import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke<string | null>("snapshot_file_read"))
    .then((raw) => {
      // 一次性清 LS 旧快照键（快照是缓存：丢了 IDB/服务端能补；这个 1-2MB
      // 大键离开后 LS 配额自愈）——放读回调里做，与文件读同为模块加载期
      try {
        localStorage.removeItem(LS_KEY);
      } catch {
        /* 写通道坏态时 removeItem 也可能失败——尽力而为，新版本不再写入 */
      }
      if (!raw || requested) return;
      let shape: SnapshotFileShape | null = null;
      try {
        const parsed = parseSnapshot(raw);
        shape = parsed;
        gen = parsed.gen;
        patches = parsed.patches;
        persistedTag = parsed.tag ?? "";
        saved = new Map(parsed.rows.map(r=>[r.id,r]));
      } catch {
        return;
      }
      const rows = validItems(shape?.rows);
      if (rows.length === 0) return;
      fileSnapRows = rows;
      fileSnapTag = typeof shape?.tag === "string" ? shape.tag : "";
    })
    .catch(() => {
      /* 命令不存在（旧版二进制）/读失败——文件层缺席，IDB/LS 兜底 */
    });
}

/** readSnapshot 的桌面数据源：文件镜像 tag 匹配当前数据域才返回（null =
 *  无文件/域不符——调用方回落 LS/空）。未登录（tag 空）时历史文件照用
 *  （与旧 LS 单键同语义——那也不分域；登录门页不渲染条目列表无泄漏面）。 */
export function fileSnapshot(): Item[] | null {
  if (!fileSnapRows) return null;
  const cur = currentScopeTag();
  if (!cur || fileSnapTag === cur) return fileSnapRows;
  return null;
}

/** 更新内存镜像（写路径同步调用——本窗 readSnapshot 立即最新；LS 时代靠
 *  写后失效读缓存重读达成，文件时代直接换引用）。 */
export function setFileSnapshot(items: Item[], tag: string): void {
  fileSnapRows = items;
  fileSnapTag = tag;
}

/** 写快照文件（fire-and-forget；tag = 受理时捕获的域——切号窗口语义同
 *  snapshot.ts 的 lastIdbKey）。失败记一条诊断。 */
export function writeSnapshotFile(items: Item[], tag: string): void {
  if (!("__TAURI_INTERNALS__" in globalThis)) return;
  requested = true;
  writes = writes.then(async () => {
    const {invoke} = await import("@tauri-apps/api/core");
    const {changed,removed,next} = snapshotDelta(saved,items);
    const reset = persistedTag !== tag || !gen;
    if (!reset && !changed.length && !removed.length) return;
    if (reset || patches >= 256) {
      const epoch = crypto.randomUUID();
      await invoke("snapshot_file_write", {json:JSON.stringify({v:2,tag,gen:epoch,at:Date.now(),rows:items})});
      gen = epoch;
      patches = 0;
      persistedTag = tag;
    } else {
      await invoke("snapshot_file_write", {json:JSON.stringify({patch:true,gen,tag,changed,removed})});
      patches++;
    }
    saved = next;
  }).catch(e => {
    gen = undefined;
    logDiag("snapshot-file", "快照文件写失败（"+String(e).slice(0,80)+"）", "warn");
  });
}
