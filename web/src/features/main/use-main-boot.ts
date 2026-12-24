// ─── Main 启动副作用（2026-10-06 从 Main.tsx 拆出控行数）───
// 空闲预取编辑器 chunk / 旧 outbox 一次性迁移 / 首次进主页的导航教学 toast
// / ASR 通道预热。
import { useEffect } from "react";
import { toast } from "sonner";
import { isTouch } from "@/features/items/actions";
import { migrateLegacyOutbox } from "@/lib/outbox";
import { warmAsr } from "@/lib/asr";
import { tCurrent } from "@/i18n";

export function useMainBoot(): void {
  // 空闲时预取 MdEditor chunk（TipTap 520KB lazy 包）：首开编辑器也秒开，
  // 不占用首屏关键路径；quick-sheet（触屏快录）同批预取；md 查看面 chunk
  // （react-markdown 家族——分享/已发送/AI 备注/通知弹窗正文）同批预热：
  // 首开弹窗即时渲染，加载态骨架一闪而过甚至不出现（2026-11-01
  // collector_0b029a86「首次打开弹窗加载 md 有漂移感」的根治半边——
  // 多数场景 chunk 早已就绪，另一半是 MdBodySkeleton 加载态兜底）
  useEffect(() => {
    const idle =
      window.requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 1500));
    idle(() => {
      void import("@/components/md-editor");
      void import("@/components/quick-sheet");
      void import("@unified-service/ui/components/markdown");
    });
  }, []);
  // 旧版应用层 outbox 存量一次性搬进 SDK 持久队列（幂等，无存量零成本）
  useEffect(() => {
    migrateLegacyOutbox();
  }, []);
  // ASR 通道预热（2026-10-08 真机诊断「重启后第一次长按语音不上屏」：手机→
  // ECS 8443 的 TCP/TLS 首连偶发卡，第二连即好）：就绪后 10s 连一条握手即关
  // 焐 TLS ticket——错开冷启动关键路径（换票/WS/manifest 抢无线网跑道的窗口）
  useEffect(() => {
    const t = setTimeout(warmAsr, 10_000);
    return () => clearTimeout(t);
  }, []);
  // 导航教学（2026-09-28 用户反馈「长按归档/点 logo 开菜单不直观」）：首次
  // 进主页 toast 一遍三个长按/单击入口，localStorage 去重只弹一次（菜单本身
  // 的存在即是单击教学；分类项编辑有 Pencil 按钮自带可发现性，无需提示）
  useEffect(() => {
    if (localStorage.getItem("collector:hint:nav") === "1") return;
    localStorage.setItem("collector:hint:nav", "1");
    const t = setTimeout(() => {
      toast.info(
        isTouch ? tCurrent("hint.nav.touch") : tCurrent("hint.nav.pointer"),
        { duration: 8000 }
      );
    }, 1500);
    return () => clearTimeout(t);
  }, []);
}
