// ─── 系统通知直达宿主（2026-10-31 collector_a52230c1 用户实锤「点击通知栏
//    的通知进入应用后，并没有打开系统通知弹窗显示该通知，甚至连横幅也没
//    有」）：系统通知（notice 条目到达提醒）点击后一步直达通知内容——
//    单条 → 单条直达弹窗（ViewerDialog 壳），多条/未知 → 通知中心。
//
//    直达事件（window CustomEvent `collector-notice-focus`，detail {id}）
//    三个来源（AiNoteFocusHost 同款分层）：
//    - Android 后台到达：NoticeWatchService 发的原生通知，PendingIntent
//      extra focusNotice（单条 = 条目 id，多条 = "center"）——onNewIntent
//      派本事件（冷启动 onCreate 读 extra 由 ipcPoll 兜底补派，mainReady
//      未置位同样等就绪后补派——事件不白丢）；
//    - Android 前台到达：useNoticeNotify 走 IPC 自建通知（notice-notify.flag
//      → MainActivity postNoticeNotify，extra 同上）；
//    - web：sendNotify 的 Notification.onclick（click 参数通道）；
//    - 桌面（macOS）：插件不给点击回调，点开回应用（横幅在首页）。
//
//    内容快照零等待直弹（2026-11-08 collector_a5b2002c 用户实锤「点横幅
//    跳到首页竟然啥也没有，过了一会儿才看到——姗姗来迟」）：Android 两条
//    native 通知链的点击事件带 title/body/at 快照（本地正有内容）——点
//    通知常是冷启动/回前台，新条目不在 rtstore 本地快照里、live query
//    init 又要几秒，只等池必然「首页空白等数据」。有快照立即构造最小
//    Item 直弹（弹窗只消费 id/title/body/metadata/createdAt，见
//    NoticeItem），真条目随后落池不打扰（事件一次消费）。无快照（web
//    通道 / "center"）与桌面回落原等池路径。
//
//    等数据兜底：点击通知常是冷启动——live query init 还在路上，条目此刻
//    不在池里；轮询等它出现（上限 WAIT_MS），超时回落通知中心（有已读回看
//    与空态，绝不让点击落空）。别的弹窗开着时让位（modalVisible，弹窗单显
//    规矩）——等它关闭再弹，不打断进行中的编辑。───
import { useEffect, useRef, useState } from "react";
import { openNoticeCenter, openNoticeSingle } from "@/components/notice";
import { modalVisible } from "@/lib/ui-events";
import type { Item } from "@/lib/realtime";

/** 直达事件名（MainActivity 的 evaluateJavascript 与 notify.ts 的 web
 *  onclick 都派这个；名字保持字面量一致，同 AI_NOTE_FOCUS_EVENT 先例）。 */
export const NOTICE_FOCUS_EVENT = "collector-notice-focus";

/** 等数据上限：冷启动 live init 慢网兜底——超时回落通知中心。 */
const WAIT_MS = 15_000;

/** 直达目标：id（条目 id / "center"）+ 可选内容快照（native 通知链带）。 */
interface FocusTarget {
  id: string;
  snap?: { title: string; body: string; at: number };
}

export function NoticeFocusHost({ items }: { items: Item[] }) {
  const [focus, setFocus] = useState<FocusTarget | null>(null);
  // items 引用每渲染变（Main 的订阅全集）——ref 供 interval 内取最新
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<{ id?: unknown; title?: unknown; body?: unknown; at?: unknown }>).detail;
      if (typeof d?.id !== "string" || !d.id) return;
      // 快照只认单条（"center" 无意义）且 title 非空才构得成弹窗主体
      const snap =
        d.id !== "center" && typeof d.title === "string" && d.title
          ? {
              title: d.title,
              body: typeof d.body === "string" ? d.body : "",
              at: typeof d.at === "number" && d.at > 0 ? d.at : Date.now(),
            }
          : undefined;
      setFocus({ id: d.id, ...(snap ? { snap } : {}) });
    };
    window.addEventListener(NOTICE_FOCUS_EVENT, h);
    return () => window.removeEventListener(NOTICE_FOCUS_EVENT, h);
  }, []);

  // 开启调度：400ms 拍轮询——①让位（别的弹窗开着时等）；②等数据（冷启动
  // 条目还在 live init 路上；有快照跳过此等）；③超时兜底开通知中心。
  // 三者齐备才开，开了即清 focus（一次直达一次消费）。
  useEffect(() => {
    if (!focus) return;
    let done = false;
    const deadline = Date.now() + WAIT_MS;
    const tick = () => {
      if (done || modalVisible()) return;
      // 快照直弹（collector_a5b2002c）：伪 item 只喂弹窗消费面——
      // metadata.notice 兜 info 级（native 侧不读 level，色差可接受）
      const snapItem =
        focus.snap &&
        ({
          id: focus.id,
          title: focus.snap.title,
          body: focus.snap.body,
          createdAt: focus.snap.at,
          metadata: { notice: { level: "info", kind: "notice" } },
          resolved: false,
          archived: false,
        } as Item)
      const target =
        snapItem ??
        (focus.id === "center"
          ? null
          : (itemsRef.current.find((x) => x.id === focus.id) ?? null));
      if (target || focus.id === "center" || Date.now() > deadline) {
        done = true;
        window.clearInterval(t);
        if (target) openNoticeSingle(target);
        else openNoticeCenter();
        setFocus(null);
      }
    };
    const t = window.setInterval(tick, 400);
    return () => {
      done = true;
      window.clearInterval(t);
    };
  }, [focus]);

  return null;
}
