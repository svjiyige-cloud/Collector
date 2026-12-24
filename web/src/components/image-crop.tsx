"use client";

// ─── lightbox 裁剪 overlay（2026-11-02 collector_6a9220ee 用户需求「传图
// 后，再次点击图片，可放大，也要能裁剪」）───
// 盖在 LightboxImage 之上的一层：裁剪框（四角拖拽调大小 / 框内拖动平移 /
// 框外阴影遮罩 + 三分构图线），确认后把框换算成自然坐标交给 onConfirm
// （切图在 lib/image/crop.ts 的 cropImageBlob，替换编辑器节点在
// image-insert 的 uploadAndReplace）。
//
// 手势面同 lightbox 纪律：Pointer Events + touch-action:none 断浏览器默认
// 手势；overlay 拦下全部 down/click（stopPropagation）——裁剪中不触发
// lightbox 的缩放手势与单击关闭。
import { useEffect, useRef, useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { containArea, type CropRect } from "@/lib/image/crop";
import { useT } from "@/i18n";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** 框最小边（px，显示坐标）——太小没法再拖。 */
const MIN_BOX = 32;

type Handle = "nw" | "ne" | "sw" | "se";

/** 拖角语义：锚定对角，拖动角随指针走（clamp 进图片区），再归一成矩形。 */
function resizeBox(b: Box, h: Handle, px: number, py: number, area: Box): Box {
  const ax = h === "nw" || h === "sw" ? b.x + b.w : b.x;
  const ay = h === "nw" || h === "ne" ? b.y + b.h : b.y;
  const cx = Math.min(Math.max(px, area.x), area.x + area.w);
  const cy = Math.min(Math.max(py, area.y), area.y + area.h);
  const x1 = Math.min(ax, cx);
  const x2 = Math.max(ax, cx);
  const y1 = Math.min(ay, cy);
  const y2 = Math.max(ay, cy);
  return { x: x1, y: y1, w: Math.max(MIN_BOX, x2 - x1), h: Math.max(MIN_BOX, y2 - y1) };
}

/** 平移框（clamp 在图片区内）。 */
function moveBox(b: Box, dx: number, dy: number, area: Box): Box {
  return {
    ...b,
    x: Math.min(Math.max(b.x + dx, area.x), area.x + area.w - b.w),
    y: Math.min(Math.max(b.y + dy, area.y), area.y + area.h - b.h),
  };
}

/** 初始框：图片区 80% 居中。 */
function initBox(area: Box): Box {
  const w = area.w * 0.8;
  const h = area.h * 0.8;
  return { x: area.x + area.w * 0.1, y: area.y + area.h * 0.1, w, h };
}

export function CropOverlay({
  imgRef,
  wrapRef,
  busy,
  onConfirm,
  onCancel,
}: {
  imgRef: React.RefObject<HTMLImageElement | null>;
  wrapRef: React.RefObject<HTMLDivElement | null>;
  /** 切图进行中（确认按钮转圈，防重复提交）。 */
  busy: boolean;
  onConfirm: (r: CropRect) => void;
  onCancel: () => void;
}) {
  const { t } = useT();
  const rootRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<Box>(() => containArea(imgRef.current, wrapRef.current));
  const [box, setBox] = useState<Box>(() => initBox(containArea(imgRef.current, wrapRef.current)));
  /** 活动拖拽（mode = 四角 / move；start = 指针起点 + 起始框快照）。 */
  const drag = useRef<{ mode: Handle | "move"; sx: number; sy: number; box: Box } | null>(null);

  // 容器/图片尺寸变化（旋转、窗口 resize）重算图片区并重置框（裁剪是短时
  // 交互，重置比强行等比映射简单可靠）
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const a = containArea(imgRef.current, el);
      setArea(a);
      setBox(initBox(a));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startDrag = (e: React.PointerEvent, mode: Handle | "move") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    try {
      rootRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* 非 trusted 事件无 active pointer */
    }
    drag.current = { mode, sx: e.clientX, sy: e.clientY, box };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    e.stopPropagation();
    if (d.mode === "move") setBox(moveBox(d.box, e.clientX - d.sx, e.clientY - d.sy, area));
    else setBox(resizeBox(d.box, d.mode, e.clientX, e.clientY, area));
  };
  const endDrag = (e: React.PointerEvent) => {
    if (!drag.current) return;
    e.stopPropagation();
    drag.current = null;
  };

  // 确认：显示坐标 → 自然坐标（等比 contain，scale 两轴一致）
  const confirm = () => {
    const img = imgRef.current;
    const nw = img?.naturalWidth ?? 0;
    if (!area.w || !nw) return;
    const scale = nw / area.w;
    onConfirm({
      sx: (box.x - area.x) * scale,
      sy: (box.y - area.y) * scale,
      sw: box.w * scale,
      sh: box.h * scale,
    });
  };

  const handleCls =
    "absolute size-7 flex items-center justify-center cursor-pointer touch-none";
  // 四角手柄的 L 形线（白底描边，深浅底都可见）
  const corner = (pos: string) => (
    <span
      className={`absolute size-5 border-white ${pos}`}
      style={{ filter: "drop-shadow(0 0 1px rgba(0,0,0,.6))" }}
    />
  );

  return (
    <div
      ref={rootRef}
      className="absolute inset-0 z-20 touch-none"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onClick={(e) => e.stopPropagation()}
    >
      {/* 裁剪框：box-shadow 巨量外扩做四周遮罩（wrap overflow 之外的部分被
          lightbox 蒙层吃掉，视觉即「框外压暗」） */}
      <div
        className="absolute cursor-move touch-none"
        style={{
          left: box.x,
          top: box.y,
          width: box.w,
          height: box.h,
          boxShadow: "0 0 0 9999px rgba(0,0,0,.55)",
          border: "1.5px solid rgba(255,255,255,.95)",
        }}
        onPointerDown={(e) => startDrag(e, "move")}
      >
        {/* 三分构图线 */}
        <div className="pointer-events-none absolute inset-0">
          <span className="absolute top-1/3 bottom-1/3 left-0 w-px bg-white/30" />
          <span className="absolute top-1/3 bottom-1/3 right-0 w-px bg-white/30" />
          <span className="absolute left-1/3 right-1/3 top-0 h-px bg-white/30" />
          <span className="absolute left-1/3 right-1/3 bottom-0 h-px bg-white/30" />
        </div>
        {/* 四角拖拽手柄（透明命中区 28px，L 形线可视） */}
        <div
          className={handleCls}
          style={{ left: -14, top: -14 }}
          onPointerDown={(e) => startDrag(e, "nw")}
        >
          {corner("left-0 top-0 border-l-2 border-t-2 rounded-tl-sm")}
        </div>
        <div
          className={handleCls}
          style={{ right: -14, top: -14 }}
          onPointerDown={(e) => startDrag(e, "ne")}
        >
          {corner("right-0 top-0 border-r-2 border-t-2 rounded-tr-sm")}
        </div>
        <div
          className={handleCls}
          style={{ left: -14, bottom: -14 }}
          onPointerDown={(e) => startDrag(e, "sw")}
        >
          {corner("left-0 bottom-0 border-l-2 border-b-2 rounded-bl-sm")}
        </div>
        <div
          className={handleCls}
          style={{ right: -14, bottom: -14 }}
          onPointerDown={(e) => startDrag(e, "se")}
        >
          {corner("right-0 bottom-0 border-r-2 border-b-2 rounded-br-sm")}
        </div>
      </div>

      {/* 底部动作条：取消 / 完成（safe-area 让位手势条） */}
      <div className="absolute inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] flex items-center justify-center gap-3">
        <button
          type="button"
          className="flex items-center gap-1 rounded-full bg-white/15 px-4 py-2 text-sm text-white backdrop-blur-md transition-colors hover:bg-white/25"
          onClick={(e) => {
            e.stopPropagation();
            onCancel();
          }}
        >
          <X className="size-4" />
          {t("ed.crop.cancel")}
        </button>
        <button
          type="button"
          disabled={busy}
          className="flex items-center gap-1 rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
          onClick={(e) => {
            e.stopPropagation();
            confirm();
          }}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
          {t("ed.crop.ok")}
        </button>
      </div>
    </div>
  );
}
