/** 浮层自建选图网格（替代系统选择器，2026-09-26）：系统选择器是 Activity，
 *  overlay 的 Z 序高于一切 Activity——要么被浮层盖住没法点、要么先收浮层
 *  （切换感 + 恢复竞态）。自建网格（浮层全屏态的主体）：缩略图/原图走
 *  QuickPanel AssetLoader 的 /thumb/、/full/ HTTP 通道（浏览器自管懒加载
 *  缓存），点图 fetch 原图插入，全程不出浮层。 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { queryNativeImages } from "@/lib/floating-ball";
import { useT } from "@/i18n";

export function OverlayImagePicker({
  onPicked,
  className,
}: {
  onPicked: (file: File) => void;
  className?: string;
}) {
  const { t } = useT();
  // 原生相册查询只在挂载跑一次（deps []），错误文案经 ref 读最新翻译
  const tRef = useRef(t);
  tRef.current = t;
  const [images, setImages] = useState<{ id: number; ts: number }[] | null>(null);
  const [err, setErr] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);
  const askedPerm = useRef(false); // perm 错误只自动发起一次申请
  // 分批渲染上限（必须在所有 early return 之前——hooks 规则，放条件 return
  // 后曾触发 React #310）
  const [limit, setLimit] = useState(60);
  useEffect(() => {
    const json = queryNativeImages();
    if (json == null) {
      setErr(tRef.current("ed.picker.unavailable"));
      return;
    }
    try {
      const parsed = JSON.parse(json) as
        | { id: number; ts: number }[]
        | { error: string };
      if ("error" in parsed) {
        // 无权限：自动发起系统申请（原生先收浮层再弹 requestPermissions——
        // 权限对话框 Z 序低于 overlay 会被盖住；授完权回来重点图片即可）。
        // ref 防重：拒绝过就不再骚扰（下次开面板仍可重试）
        if (parsed.error === "perm" && !askedPerm.current) {
          askedPerm.current = true;
          (window as unknown as { CollectorBridge?: { requestImagesPerm?: () => void } })
            .CollectorBridge?.requestImagesPerm?.();
          setErr(tRef.current("ed.picker.needPermission"));
        } else {
          setErr(tRef.current("ed.picker.noPermission"));
        }
        return;
      }
      setImages(parsed);
    } catch {
      setErr(tRef.current("ed.picker.readFailed"));
    }
  }, []);

  if (err) return <p className="py-3 text-center text-xs text-muted-foreground">{err}</p>;
  if (!images)
    return <div className="flex flex-wrap gap-1 py-1">{Array.from({ length: 8 }, (_, i) => <div key={i} className="w-[calc((100%-0.75rem)/4)] animate-pulse overflow-hidden rounded-md bg-muted"><span className="block w-full pt-[100%]" /></div>)}</div>;
  if (images.length === 0)
    return <p className="py-3 text-center text-xs text-muted-foreground">{t("ed.picker.empty")}</p>
  // 分批渲染（2026-09-27 真机「展开图区锯齿卡顿」）：相册几百张全渲染时，
  // 窗口高度动画每帧 resize 都驱动整包节点 reflow（300 节点×每帧）→ 主线程
  // 过载掉帧。首屏 60 张（视口 ~7 行 + 缓冲），滚动近底再追加 60。
  return (
    <div
      className={`flex flex-wrap gap-1 overflow-y-auto ${className ?? "max-h-40"}`}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 400)
          setLimit((l) => (l < images.length ? Math.min(l + 60, images.length) : l));
      }}
    >
      {images.slice(0, limit).map(({ id }) => (
        <button
          key={id}
          type="button"
          disabled={busyId != null}
          // ⚠️ 2026-09-27 真机（ColorOS WebView）两级实锤：grid 自动行高对
          // 「高由宽派生」的策略（aspect-ratio / padding-%）都算 0——aspect-square
          // 行高塌 2.76px 图片竖向堆叠、pt spacer 更是细条。彻底弃 grid，用
          // flex-wrap + 固定宽（(100%-3gap)/4）+ pt-[100%] 撑高：flex item 宽由
          // basis 先定、pt 无循环依赖，旧引擎也稳
          // 横屏（面板 ≥ sm 宽）5 列（2026-09-27 用户定案：格子小看着更清楚，
          // 4 列格子物理 ~573px 一行都进不了横屏面板）；竖屏 4 列不变
          className="relative w-[calc((100%-0.75rem)/4)] sm:w-[calc((100%-1rem)/5)] overflow-hidden rounded-md bg-muted"
          onClick={() =>
            void (async () => {
              setBusyId(id);
              try {
                // 同 origin 相对路径 → AssetLoader 的 /full/<id>（原图流）
                const res = await fetch(`/full/${id}`);
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const blob = await res.blob();
                onPicked(
                  new File([blob], `image-${id}.jpg`, {
                    type: blob.type || "image/jpeg",
                  })
                );
              } catch (e) {
                toast(t("ed.picker.imageFailed", { msg: e instanceof Error ? e.message : String(e) }), {
                  duration: 3000,
                });
              } finally {
                setBusyId(null);
              }
            })()
          }
        >
          {/* 横屏（sm）固定矮格（h-24=96dp，4:3 裁切）：5 列正方形格 135dp 在
              横屏面板（~271dp）里一行都进不去（2026-09-27 用户「选区高度不够
              单张图」）；矮格一行稳放、object-cover 裁切看着更大更清楚。竖屏
              保持正方形 */}
          <span aria-hidden className="block w-full pt-[100%] sm:pt-0 sm:h-24" />
          <img src={`/thumb/${id}`} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />
          {busyId === id && (
            <span className="absolute inset-0 flex items-center justify-center bg-background/60 text-xs text-muted-foreground">
              {t("ed.picker.loading")}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
