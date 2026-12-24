import { toast } from "sonner";
import { tCurrent } from "@/i18n";
import { dragZoneMouseDown, isDragHandleTarget } from "@/lib/drag-zone";
import { isDesktopMain, isMacMain } from "@/lib/platform";

// 每个主窗独立记住扩展前的位置和宽度。按工作区的逻辑坐标保存，换屏后重新换算。
let previous: { left: number; width: number } | undefined;
let resizing = false;

async function toggleWidth() {
  if (resizing) return;
  resizing = true;
  try {
    const { currentMonitor, getCurrentWindow, PhysicalPosition, PhysicalSize } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    const [monitor, pos, outer, inner, fullscreen] = await Promise.all([
      currentMonitor(), win.outerPosition(), win.outerSize(), win.innerSize(), win.isFullscreen(),
    ]);
    if (!monitor || fullscreen) return;
    const { workArea, scaleFactor: scale } = monitor;
    const left = workArea.position.x;
    const width = workArea.size.width;
    const expanded = Math.abs(outer.width - width) <= scale;
    if (!expanded) previous = { left: (pos.x - left) / scale, width: outer.width / scale };
    // 初次打开就已占满屏幕时，回到默认的 1100 逻辑像素（小屏留出边距）。
    const defaultWidth = Math.max(720, Math.min(1100, width / scale * 0.85));
    const target = expanded ? Math.min(width, Math.round((previous?.width ?? defaultWidth) * scale)) : width;
    const offset = expanded ? Math.round(previous ? previous.left * scale : (width - target) / 2) : 0;
    const x = left + Math.max(0, Math.min(width - target, offset));
    // setSize 接收内容尺寸，外框宽度需扣除 Windows 的原生边框。
    await win.setSize(new PhysicalSize(target - (outer.width - inner.width), inner.height));
    await win.setPosition(new PhysicalPosition(x, pos.y));
  } catch {
    toast.error(tCurrent("window.resizeFailed"));
  } finally {
    resizing = false;
  }
}

export const mainTitleBar = isDesktopMain ? {
  "data-drag-zone": true,
  onMouseDown: isMacMain ? (e: React.MouseEvent) => {
    if (e.detail < 2 && isTitleTarget(e)) dragZoneMouseDown(e);
  } : undefined,
  onDoubleClick(e: React.MouseEvent) {
    if (e.button === 0 && isTitleTarget(e)) void toggleWidth();
  },
} : {};

function isTitleTarget(e: React.MouseEvent) {
  return e.target instanceof HTMLElement && e.currentTarget.contains(e.target)
    && isDragHandleTarget(e.target) && !e.target.closest(".library-search, [role=button]");
}
