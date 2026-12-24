import { useT } from "@/i18n";
/**
 * 卡片首图（2026-10-31 从 card-blocks 拆出——行数守卫 550：耗电第三刀
 * 补 onError 把 card-blocks 顶过线，CardImage 是内聚单元独立成文件）。
 * 展示逻辑纯函数在 lib/cards.ts。
 */
import { useEffect, useRef, useState } from "react";
import { isPendingQueued, pendingObjectUrl } from "@/lib/image-outbox";
import { cachedImgSize, rememberImgSize } from "@/lib/image-size-cache";
import { relayUrl } from "@/lib/relay";
import { mirrorFileUrl } from "@/lib/file-mirror";
import { uploadPercent, useUploadProgress } from "@/lib/upload-progress";

/** 卡片图：img-pending 走本地 IndexedDB blob，远程 URL 直连。⚠️ 单一
 * <img> 元素跨「marker → 上传回填 URL」切换复用（2026-09-27 用户定案
 * 「已渲染出来的就别动，感知不到上传」）：浏览器换 src 保留旧帧直到新图
 * 解码完成——本地帧 → 远程帧无缝替换，零 shimmer 零跳动；曾显示过帧后
 * 不再进加载态（首次加载显示流光，缓存尺寸用于预留空间）。此前
 * marker/URL 双分支 + NetworkImage 的「src 变化重置加载态」把同一张图
 * 当两张图重走 shimmer（真机「同步回来又加载一次」）。 */

export function CardImage({
  src,
  onClick,
  onContextMenu,
}: {
  src: string;
  onClick?: (e: React.MouseEvent) => void;
  /** 右键菜单（复制图片/复制链接/移除——指针端；触屏不挂，点图=放大查看）。 */
  onContextMenu?: (e: React.MouseEvent) => void;
}) {
  const { t } = useT();
  const [local, setLocal] = useState<string | null | undefined>(undefined);
  // 曾有过显示中的帧（onLoad 过一次即 true，之后换 src 走旧帧保留路径）
  const shownRef = useRef(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!src.startsWith("img-pending:")) return;
    let alive = true;
    setLocal(undefined);
    void pendingObjectUrl(src.slice("img-pending:".length)).then((u) => {
      if (alive) setLocal(u ?? null); // null = IndexedDB 也拿不到（图数据丢失）
    });
    return () => {
      alive = false;
    };
  }, [src]);
  const isPending = src.startsWith("img-pending:");
  // outbox 重传进度（本端队列在传时占位图上叠细进度条，collector_9ba4020f
  // 上传进度可见；收件端/无上传时无条——静态占位照旧）
  const up = useUploadProgress(isPending ? src.slice("img-pending:".length) : null);
  const upPct = uploadPercent(up);
  /** marker 对应 blob 已确认不在本机（2026-10-25 事故：误判死出队把 blob 删了，
   *  渲染层从空横杠改为可诊断占位——用户至少知道这图是丢了不是没加载）。 */
  const isLost = isPending && local === null;
  /** 数据层目标帧（原始 URL 域：marker → 本地 objectURL / 回填 → 远程 URL）。 */
  const target = isPending ? local : src;
  /** 实际渲染的 src（与 target 分离：旧帧显示中时经预载门控再切）。 */
  const [display, setDisplay] = useState<string | null>(null);
  useEffect(() => {
    if (target === display) return;
    if (!target) {
      setDisplay(null);
      return;
    }
    if (!shownRef.current) {
      setDisplay(target); // 首载直走（骨架流程照旧）
      return;
    }
    // 无缝换帧（NetworkImage 2026-09-27 同款语义）：旧帧已显示，先预载新
    // src、加载完成才切——Chrome 换 src 本会保留旧帧，但 WKWebView/Safari
    // **立即丢弃旧帧**（marker→上传回填 URL 的瞬间到新图就绪之间空窗，
    // 暗色容器底被看见 =「暗一下再亮」，2026-10-03 用户实锤）；预载与显示
    // 同走 relayUrl（同缓存键；中转环境下卡片图也免梯）
    const im = document.createElement("img");
    im.referrerPolicy = "no-referrer";
    im.onload = () => setDisplay(target);
    im.onerror = () => setDisplay(target); // 预载失败也得切（跟随数据真相，img 自行重试）
    im.src = relayUrl(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
  const resolved = display;
  // 双区回退（2026-11-15 阶段 B）：主 URL 失败换镜像再试一次（直接改
  // display 走既有换 src 语义；display 是 state，resolved 名只是别名）
  const triedMirrorRef = useRef(false);
  useEffect(() => {
    triedMirrorRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolved]);
  // resolved 变化：已有帧 → 不重置加载态（旧帧保留）；首次 → shimmer
  useEffect(() => {
    if (resolved) setLoading(!shownRef.current);
  }, [resolved]);
  const size = resolved && !resolved.startsWith("blob:") ? cachedImgSize(resolved) : null;
  // 骨架态 = 首帧加载中（含等待本地 blob，换帧走预载无缝）——⚠️ 骨架
  // 容器内必须渲染 img（opacity-0 加载、onLoad 淡入）：纯 div 骨架不渲染
  // img 则 onLoad 永不触发 = 死锁（两轮实锤）。容器骨架 + 透明 img 加载
  // failed：加载失败（死链/防盗链/断网）停掉 shimmer——img-shimmer 是
  // 1.3s infinite 扫光，无 onError 时失败图永远闪（2026-10-31 耗电第三刀）
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resolved]);
  const skeleton = loading && !isLost && !failed;
  return (
    <div
      className={`relative w-full overflow-hidden rounded-[10px] border border-border ${
        skeleton ? "img-shimmer" : ""
      }`}
      // 骨架态给容器高度（有缓存尺寸=aspect 零跳；无=minHeight 兜底）；
      // 非骨架态不设高——img 自然比例撑高被 max-h 裁（img 不用 h-full：
      // 容器无高时 h-full=0，图不显示——web 端实锤）。⚠️ 骨架占位必须与
      // 加载后同封顶（max-h-44）：竖长图 aspectRatio 按宽撑能到 900px，
      // 瀑布流实测轮会把「未加载巨卡」当真（2026-10-06 生意分类排歪根因
      // 之一）——加载完成高度塌回 176，布局白重排一轮
      style={
        skeleton && size
          ? { aspectRatio: `${size[0]} / ${size[1]}`, maxHeight: "11rem" }
          : skeleton
            ? { minHeight: "11rem" }
            : undefined
      }
    >
      {resolved ? (
        failed ? (
          <div className="flex h-16 items-center justify-center gap-1.5 rounded-md bg-muted/60 text-xs text-muted-foreground">
            {t("media.load")}
          </div>
        ) : (
        <img
          // 本地帧（blob:）原样；远程 URL 过 relayUrl（中转免梯）——与预载
          // 同出口同缓存键；referrerPolicy 防盗链图床多数放行空 Referer
          src={resolved.startsWith("blob:") ? resolved : relayUrl(resolved)}
          // data-src = 数据层真相（原始 body 值：远程 URL 或 img-pending
          // marker）——右键/长按菜单取它而不是渲染 src（relayUrl 改写过的
          // IP 地址既不能复制出去也不能匹配 body 做移除，2026-10-06 修正）
          data-src={src}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            rememberImgSize(resolved, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
            shownRef.current = true;
            setLoading(false);
          }}
          onError={() => {
            const mirror = resolved && !resolved.startsWith("blob:")
              ? mirrorFileUrl(resolved)
              : null;
            if (!triedMirrorRef.current && mirror) {
              triedMirrorRef.current = true;
              setDisplay(relayUrl(mirror));
              return;
            }
            setFailed(true);
          }}
          onClick={(e) => {
            e.stopPropagation();
            onClick?.(e);
          }}
          onContextMenu={(e) => {
            if (!onContextMenu) return;
            e.preventDefault();
            e.stopPropagation();
            onContextMenu(e);
          }}
          className={`w-full max-h-44 object-cover object-center transition-opacity duration-200 motion-reduce:transition-none ${
            skeleton ? "opacity-0" : "opacity-100"
          }`}
        />
        )
      ) : isLost ? (
        <div className="flex h-16 items-center justify-center gap-1.5 rounded-md bg-muted/60 text-xs text-muted-foreground">
          {/* 队列里有 id = 本机的图、blob 真丢了；没有 = 别端的 marker（blob
              在发送方设备，本机无从同步）——文案别说「缺失」吓人 */}
          {isPendingQueued(src.slice("img-pending:".length))
            ? t("media.lost")
            : t("media.pending")}
        </div>
      ) : null}
      {isPending && upPct != null && (
        <div className="absolute inset-x-2 bottom-1.5 flex items-center gap-2">
          <span className="h-1 flex-1 overflow-hidden rounded-full bg-muted-foreground/25">
            <span
              className="block h-full rounded-full bg-primary transition-[width] duration-150"
              style={{ width: `${upPct}%` }}
            />
          </span>
          <span className="text-[10px] tabular-nums text-muted-foreground">{upPct}%</span>
        </div>
      )}
    </div>
  );
}
