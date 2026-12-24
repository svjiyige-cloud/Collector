import { tCurrent } from "@unified-service/i18n";
/**
 * 腾讯 COS 图床——前端上传（2026-10-05，「图片加载慢」的根治：R2 走 CF
 * 国内慢，COS 南京直连快）。
 *
 * 链路：密钥不进前端——换票 worker（生产）/ gw-server（dev）的
 * /api/cos-sign 按 Bearer 访问密码签发 10 分钟有效的预签名 PUT URL，前端
 * 拿到后浏览器直传 COS（国内直连腾讯云，不经任何中转）。签名端点跟随
 * 「国内中转」设置（relayUrl 改写 ticket 域 → ECS 8443 反代，中转免梯
 * 场景签名也通）。
 *
 * 开关 = 云端 settings `cosImage`（默认关）——useSetting 镜像
 * `collector:setting:cosImage` 是非 React 场景（上传在编辑器/迁移器里）
 * 的读取口，同 relayEnabled 模式。
 */
import { ticketEndpoint } from "@/lib/relay";
import { GW_URL } from "@/lib/relay";
import { logDiag } from "@/lib/diag";
import { gwToken } from "@/lib/platform-auth";
import { xhrUpload } from "@/lib/upload-transport";

/** COS 桶公开读域名（桶公有读，对象 URL 即展示 URL——relayUrl 不改写
 *  myqcloud 域，直连腾讯云本来就是目的）。 */
export const COS_PUBLIC = "https://image-bed-1315938829.cos.ap-nanjing.myqcloud.com";

/** 图床开关（读 useSetting 的 localStorage 镜像；未设置 = false 走 R2）。 */
export function cosImageEnabled(): boolean {
  try {
    const raw = localStorage.getItem("collector:setting:cosImage");
    return raw === null ? false : JSON.parse(raw) === true;
  } catch {
    return false;
  }
}

/** 签名端点：生产 = 换票 worker（跟随中转设置）；dev = 同源 vite proxy。 */
function cosSignBase(): string {
  return GW_URL ? ticketEndpoint(GW_URL) : "";
}

/** 预签名 PUT URL 签发（Bearer 访问密码鉴权，同换票）。ticketEndpoint 已按
 *  中转设置择端点（中转开 = ECS 8443，nginx 其余路径反代 CF worker，免梯可达）。 */
async function cosSignPutUrl(key: string): Promise<string> {
  const token = gwToken();
  if (!token && cosSignBase()) throw new Error(tCurrent("media.noToken"));
  const url = cosSignBase() ? `${cosSignBase()}/api/cos-sign` : "/api/cos-sign";
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ key }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`cos-sign HTTP ${res.status} ${body.slice(0, 120)}`);
  }
  const { url: putUrl } = (await res.json()) as { url: string };
  return putUrl;
}

/**
 * 直传一个文件到 COS，返回公开读 URL（2026-11-15 起带上传进度——XHR
 * upload.onprogress，大文件可见进度 collector_9ba4020f）。网络层失败抛错
 * （调用方自决定重试/入队）；R2 上传失败同样的错误语义——两条路径对
 * uploadBlob 调用方等价。超时 10 分钟：预签名 URL 本身 10 分钟有效，
 * 大文件慢网下旧 120s 会把还能传完的上传掐死。
 */
export async function cosUpload(
  blob: Blob,
  key: string,
  onProgress?: (loaded: number, total: number) => void
): Promise<string> {
  const putUrl = await cosSignPutUrl(key);
  try {
    await xhrUpload("PUT", putUrl, blob, {
      // 附件（大视频/压缩包）也走这里：无 type 时别误标 image/png
      contentType: blob.type || "application/octet-stream",
      onProgress,
      timeoutMs: 600_000,
    });
  } catch (e) {
    logDiag("cos-upload", tCurrent("media.putError", { msg: e instanceof Error ? e.message : String(e) }));
    throw e;
  }
  return `${COS_PUBLIC}/${key}`;
}
