/**
 * 站点 logo 探测客户端（2026-10-08 链接卡片）：GET /api/logo?host= 拿真实
 * logo URL——服务端（gw worker / dev gw-server）fetch 目标站首页解析
 * <link rel=icon>，登录墙站（favicon.ico 302 到 signin）的真 logo 也在
 * 登录页 HTML 里声明着，都能拿到。localStorage 缓存 7 天 + 会话内 inflight
 * 共享（瀑布流同 host 多卡只探一次）；端点跟随中转设置（ticketEndpoint，
 * 同 cos-sign 模式）。
 */
import { ticketEndpoint } from "@/lib/relay";
import { GW_URL } from "@/lib/relay";
import { gwToken } from "@/lib/platform-auth";

const CACHE_KEY = "collector:site-logos";
const TTL = 7 * 86400_000;
const inflight = new Map<string, Promise<string>>();

type CacheShape = Record<string, { url: string; at: number }>;

import {localRows} from "./local-rows";
const logos = localRows<[string, CacheShape[string]]>(CACHE_KEY,r=>r[0],data=>Object.entries(data as CacheShape));

export async function siteLogoUrl(host: string): Promise<string> {
  let hit: CacheShape[string] | undefined;
  try { hit = logos.all().get(host)?.[1]; } catch {}
  if (hit && Date.now() - hit.at < TTL) return hit.url;
  const going = inflight.get(host);
  if (going) return going;
  const p = (async () => {
    const token = gwToken();
    const base = GW_URL ? ticketEndpoint(GW_URL) : "";
    const res = await fetch(`${base}/api/logo?host=${encodeURIComponent(host)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) throw new Error(`logo HTTP ${res.status}`);
    const { url } = (await res.json()) as { url: string };
    try {
      logos.put([host,{url,at:Date.now()}]);
      const rows = logos.all();
      if (rows.size > 500) for (const [k] of [...rows.values()].sort((a,b)=>a[1].at-b[1].at).slice(0,-500))
        logos.remove(k);
    } catch {}
    return url;
  })().finally(() => inflight.delete(host));
  inflight.set(host, p);
  return p;
}
