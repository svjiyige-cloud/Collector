/**
 * 应用内灵动岛·渲染层（2026-10-29 用户需求「通知一到马上提醒；做成 iOS
 * 灵动岛那种效果；各方式都可开关」）：notice 新到达时（App 前台）从顶部
 * 滑下的深色胶囊横幅——5s 自动收回、点击开通知中心、多条合并计数、全部
 * 已读立即收回。**状态机在 notice-popup.ts 模块单例**（React 挂载时序
 * 免疫——事件桥实锤监听间歇缺失），本组件只订阅快照渲染。开关 noticePopup
 * （云端，默认开，设置「提醒」组）。
 *
 * 定位（用户实锤「盖住状态栏、被刘海挡、点不了」）：macOS 桌面窗口顶部
 * 是标题栏拖拽区（点击被系统截获为拖动窗口）+ 刘海居中；Android/web 状态
 * 栏同理——统一沉到状态栏/标题栏之下（safe-area + 4rem）。
 *
 * 动画只碰 transform（合成器属性——WebView 逐帧改布局属性会撕裂，
 * 见 memory coloros-webview-present-pipeline-tearing）。
 */
import { useSyncExternalStore } from "react";
import { useT } from "@/i18n";
import { useSetting } from "@/lib/settings";
import { openNoticeCenter } from "@/components/notice";
import { islandHide, islandSnapshot, subscribeIsland, type PopupPayload } from "./notice-island";
import { Bell } from "lucide-react";

const LEVEL_DOT: Record<PopupPayload["level"], string> = {
  info: "bg-sky-400",
  warn: "bg-amber-400",
  error: "bg-rose-400",
};

export function NoticePopup() {
  const { t } = useT();
  const [enabled] = useSetting<boolean>("noticePopup", true);
  const { payload, shown } = useSyncExternalStore(subscribeIsland, islandSnapshot, islandSnapshot);

  if (!enabled || !payload) return null;
  return (
    <button
      type="button"
      aria-label={t("notice.popupAria")}
      onClick={() => {
        // 收回即放行横幅（不再锁定抑制——collector_a79e1e8d：没点「知道了」
        // 横幅就得在；中心开着时 islandSuppress 兜住不双呈现）
        islandHide();
        openNoticeCenter();
      }}
      className="fixed inset-x-0 top-[calc(env(safe-area-inset-top,0px)+4rem)] z-[60] mx-auto flex w-fit max-w-[min(80vw,22rem)] items-center gap-2 rounded-full bg-foreground px-4 py-2 text-background shadow-lg outline-hidden transition-transform duration-300 ease-out"
      style={{
        transform: shown ? "translateY(0)" : "translateY(-160%)",
        pointerEvents: shown ? "auto" : "none",
      }}
    >
      <span className={`h-2 w-2 shrink-0 rounded-full ${LEVEL_DOT[payload.level] ?? LEVEL_DOT.info}`} />
      <Bell className="h-3.5 w-3.5 shrink-0 opacity-70" />
      <span className="min-w-0 truncate text-sm">{payload.title}</span>
      {payload.n > 1 && (
        <span className="shrink-0 rounded-full bg-background/20 px-1.5 text-xs tabular-nums">
          {payload.n}
        </span>
      )}
    </button>
  );
}
