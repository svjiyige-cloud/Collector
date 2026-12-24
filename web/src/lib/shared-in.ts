/**
 * Android「打开方式 / 分享」传入文件（2026-10-27 collector_626b6070 用户需求
 * 「Collector 注册支持打开手机内其他文件——打开方式选到 Collector，文件进
 * 编辑 sheet」）——前端读取侧。
 *
 * 原生链路：ShareRelayActivity（透明中转）把 content URI 复制到
 * cacheDir/shared-in/（读权限只在收 intent 的 Activity 生命周期内有效，落地
 * 私有 cache 是唯一可靠持久化），元数据写 pending-share.json
 * （{at, target:"main", files:[{name,mime,size,file}]}）后唤起主窗——Main
 * 挂载/visibilitychange/onNewIntent 事件三路检测自动开快录 sheet。
 *
 * 恒走主窗（2026-10-28 collector_26989af6 用户定案「永远不要在 Collector
 * 应用内打开浮层 sheet」）：10-27 首版的浮层（overlay QuickPanel）消费链路
 * ——CollectorBridge 桥读 meta + AssetLoader /shared/ HTTP 取字节——真机翻车
 * 退役：浮层插入靠事件广播驱动，冷启动竞态下插入静默丢（浮层里见的是草稿
 * 旧图）、meta 不消费又触发原生轮询无限重弹（「sheet 取消不了」）。target
 * 字段恒 "main" 保留（老 meta 兼容）；读取只剩主窗 Rust invoke 一条通道
 * （read_flag 拿 meta + read_shared_binary 二进制 ipc::Response）。
 */
import { isAndroidApp } from "@/lib/platform";

export interface SharedFileMeta {
  name: string;
  mime: string;
  size: number;
  /** shared-in/ 下的落盘文件名（UUID+后缀，防路径穿越的寻址键）。 */
  file: string;
}
export interface SharedInMeta {
  at: number;
  target: "overlay" | "main";
  files: SharedFileMeta[];
  /** 纯文本分享兜底（SEND EXTRA_TEXT，无文件）——非空时 files 为空数组。 */
  text?: string;
}

function parseMeta(raw: string | null | undefined): SharedInMeta | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<SharedInMeta>;
    const files = Array.isArray(v.files)
      ? v.files.filter(
          (f): f is SharedFileMeta =>
            !!f && typeof f.file === "string" && typeof f.name === "string"
        )
      : [];
    const text = typeof v.text === "string" ? v.text : undefined;
    if (files.length === 0 && !text) return null;
    return {
      at: typeof v.at === "number" ? v.at : 0,
      target: v.target === "overlay" ? "overlay" : "main",
      files,
      ...(text ? { text } : {}),
    };
  } catch {
    return null;
  }
}

/** 读传入文件元数据（无 = null）。仅主窗环境（Tauri invoke）。 */
export async function readSharedMeta(): Promise<SharedInMeta | null> {
  if (!isAndroidApp) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return parseMeta(await invoke<string>("read_flag", { name: "pending-share.json" }));
  } catch {
    return null;
  }
}

/** 读单个传入文件的字节（file = meta 里的落盘文件名）。 */
export async function readSharedBytes(file: string): Promise<ArrayBuffer | null> {
  if (!isAndroidApp) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const buf = await invoke<ArrayBuffer | Uint8Array>("read_shared_binary", { file });
    if (!buf || buf.byteLength === 0) return null;
    // Android invoke 的二进制返回可能是 Uint8Array 非 ArrayBuffer（同
    // readPendingScreenshot 的归一化）
    return buf instanceof Uint8Array
      ? (buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
      : buf;
  } catch {
    return null;
  }
}

/** 消费（删元数据 + shared-in/ 文件；Rust 幂等）。 */
export async function consumeShared(): Promise<void> {
  if (!isAndroidApp) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("consume_shared_file");
  } catch {
    // 删除失败无碍：槽残留由 TTL（24h）清，最多下次打开再插一次
  }
}
