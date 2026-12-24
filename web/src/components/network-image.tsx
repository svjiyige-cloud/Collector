import { useEffect, useState } from "react";
import { cn } from "@unified-service/ui/lib/utils";
import { cachedImgSize, rememberImgSize } from "@/lib/image-size-cache";
import { relayUrl } from "@/lib/relay";
import { mirrorFileUrl } from "@/lib/file-mirror";

/**
 * 网络图片（shimmer 加载态，2026-09-26 用户定）：
 * - 加载中显示灰底扫光骨架（transform 动画合成层，不卡），**不逐步显现**
 *   （图片数据到齐 onLoad 后 200ms fade-in 一次性亮相）；
 * - 占位区与图同尺寸：有缓存尺寸（首载记录进 image-size-cache）时用
 *   aspect-ratio 撑住加载完成零跳动，没有则退化为 minHeight 条；
 * - 容器 className 决定布局（卡片传 max-h/w-full，查看器传撑满）。
 *
 * src 切换的无缝模式（2026-09-27，导入图片转存回填）：旧图已显示时不回
 * shimmer，先预载新 src，加载完成才切换——转存副本与原图内容相同，视觉零
 * 变化（「一眼看出重新渲染」的来源就是闪回加载态）。
 */
export function NetworkImage({
  src,
  alt = "",
  className,
  imgClassName,
  minHeight = "5rem",
  onClick,
}: {
  src: string;
  alt?: string;
  /** 容器（占位与图共用，保证加载前后同盒）。 */
  className?: string;
  /** img 自身附加样式（object-cover 之类）。 */
  imgClassName?: string;
  /** 无缓存尺寸时的占位最小高度。 */
  minHeight?: string;
  onClick?: (e: React.MouseEvent) => void;
}) {
  // 国内中转改写（仅展示层）：不挂梯时 api 域图片也加载；缓存 key 随端点
  const rSrc = relayUrl(src);
  // 双区回退（2026-11-15 阶段 B）：主后端失败先换镜像 URL（COS↔R2 同 key
  // 直推，见 file-mirror）再试一次；镜像也失败才停 shimmer 显失败态
  const mirror = mirrorFileUrl(src);
  const [fbSrc, setFbSrc] = useState<string | null>(null);
  // shownSrc：实际渲染的 src——src 变化先预载（无缝切换），完成才跟上
  const [shownSrc, setShownSrc] = useState(rSrc);
  const [loaded, setLoaded] = useState(false);
  // 加载失败（死链/防盗链 403/断网）：停掉 shimmer 占位——img-shimmer 是
  // 1.3s infinite 扫光动画，无 onError 时失败图片永远闪（2026-10-31 耗电
  // 第三刀：常驻无限动画 = 合成器满帧率连产帧，前台耗电主体）
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFbSrc(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rSrc]);
  useEffect(() => {
    if (rSrc === shownSrc) return;
    if (!loaded) {
      // 旧图未显示（还在 shimmer/未挂载）：无旧内容可保持，直接切（原行为）
      setShownSrc(rSrc);
      return;
    }
    // 无缝切换：预载新图，完成才换（期间旧图保持显示）
    const im = document.createElement("img");
    im.onload = () => {
      rememberImgSize(rSrc, im.naturalWidth, im.naturalHeight);
      setShownSrc(rSrc); // loaded 保持 true，不闪加载态
    };
    im.onerror = () => setShownSrc(rSrc); // 预载失败也切：交给 <img> 自行重试
    im.referrerPolicy = "no-referrer"; // 防盗链图床（腾讯 COS 等）多数允许空 Referer
    im.src = rSrc;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rSrc]);
  // 首次挂载不同 src（列表回收复用实例）：重置加载态走正常 shimmer
  useEffect(() => {
    setLoaded(false);
    setFailed(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownSrc]);
  const size = cachedImgSize(shownSrc);

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-md border border-border",
        !loaded && !failed && "img-shimmer",
        failed && "bg-muted",
        className
      )}
      style={loaded ? undefined : size ? { aspectRatio: `${size[0]} / ${size[1]}` } : { minHeight }}
    >
      {!failed && (
        <img
          src={shownSrc}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            rememberImgSize(shownSrc, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
            setLoaded(true);
          }}
          onError={() => {
            // 双区回退：主 URL 失败且镜像未试 → 换镜像再走一轮（shownSrc
            // 变化重置 failed 回 shimmer）；否则真失败
            if (!fbSrc && mirror) {
              const m = relayUrl(mirror);
              setFbSrc(m);
              setShownSrc(m);
              return;
            }
            setFailed(true);
          }}
          onClick={onClick}
          className={cn(
            "h-full w-full object-cover transition-opacity duration-200",
            loaded ? "opacity-100" : "opacity-0",
            imgClassName
          )}
        />
      )}
    </div>
  );
}
