/**
 * 移动端快录的工具与小组件（2026-10-03 从 quick-sheet 拆出）：初始内容
 * 组装 / markdown 读取 / 快捷按钮 / 编辑器贴底滚动 / 版式常量。
 */
import { useEffect, useRef } from "react";
import { EDITOR_IMG_CLASS } from "@/lib/editor-images";
import { normalizeRecallMd } from "@/lib/quick-history";
import { normalizeLinkMd, normalizeTaskListMd, tagsInBody } from "@/lib/quick-parse";
import type { Item } from "@/lib/realtime";

/** 编辑已有条目的初始内容：显式 heading 承载标题（视觉上与正文分明，真机
 *  反馈「正文里混进标题」——纯文本首行看不出是标题）+ 正文 + 标签补缺失。
 *  保存时 parseInput 优先取 heading 为标题，语义闭环。
 *  ⚠️ tags 只补 body 原文里没有的（2026-09-29 实锤「原文只有一个 #tag、
 *  末尾又多一个」——tag 在原文里、无条件拼回与原文重复，保存即固化）；
 *  存量数据 tags 不在 body 的照旧拼回（不丢数据）。编辑器必须保持原始输入。 */
export function composeInitial(item: Item): string {
  const parts: string[] = [];
  if (item.title) parts.push(`# ${item.title}`); // title 恒纯文字（底层已清洗）
  // 单换行归一（2026-11-04 collector_a91b0a41「quick 记录的条目编辑丢
  // 换行」）：编辑回填与桌面 Editor compose 同口径——body 非结构上下文的
  // 单 \n 在 breaks:false 装载下折叠成空格（丢行），装载前归一成段落分隔
  //（召回链 normalizeRecallMd 2026-10-20 定案的同款防御，fence/列表/
  // hard break 原样保留，\n\n no-op）。
  if (item.body) parts.push(normalizeRecallMd(item.body));
  const inBody = tagsInBody(item.body ?? "");
  const missing = (item.tags ?? []).filter((t) => !inBody.has(t));
  if (missing.length) parts.push(missing.map((t) => `#${t}`).join(" "));
  return parts.join("\n\n");
}

/** 安全取 tiptap-markdown storage（同 quick-capture/md-editor）；保存归一
 *  （链接文字删参后 href 残留退化为裸 URL）见 lib/quick-parse。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getMd(editor: { storage: any }): string {
  const md = editor.storage.markdown as { getMarkdown?: () => string } | undefined;
  return normalizeTaskListMd(normalizeLinkMd(md?.getMarkdown?.() ?? ""));
}

/** 最近的可滚祖先（内容有溢出即认，overflow:hidden/clip 的轴赋值天然
 *  no-op 无害）——QuickBtn 手动滚动接力的驱动目标。 */
function scrollAncestorOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p.scrollWidth > p.clientWidth + 1 || p.scrollHeight > p.clientHeight + 1)
      return p;
  }
  return null;
}

/** 快捷按钮：icon + active 态（对应 mark/node 生效时高亮）。
 *  勿用 Tailwind 的 active:/hover: 变体——触屏 WebView 上 :active/:hover
 *  点击后粘滞不灭（真机反馈「代码块始终选中」的元凶之一）；hover 反馈
 *  用 media 限定仅在真指针设备生效。className 透传（截图提示闪烁等）。 */
export function QuickBtn({
  icon: Icon,
  label,
  active,
  className,
  ping,
  onClick,
  onLongPress,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  active?: boolean;
  className?: string;
  /** 待处理提示（绿色扩散波纹点，右上角）——有待插入截图时图片按钮用。 */
  ping?: boolean;
  onClick: () => void;
  /** 长按（2026-10-24 collector_e063682c：分类按钮长按插 `+`）：500ms 手势
   *  契约（卡片长按同款——位移 >10px 取消、震动触觉）。⚠️ 执行挂 touchend
   *  （手势链内）而非 timer 回调——Android WebView 非手势链的 focus 拉不起
   *  IME，插入后要继续打字就得键盘在手。带本 prop 的按钮**完全自管触摸**
   *  （touchstart 层 preventDefault，见 effect 内注释）——短按的 click 也改
   *  由 touchend 手动执行，键盘全程纹丝不动（2026-10-24 collector_859624f2）。 */
  onLongPress?: () => void;
}) {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  // latest-ref：listener 只挂一次跑到底，回调经 ref 取每次渲染的最新闭包
  //（onLongPress 里的 editor 引用随渲染换，effect 闭包会拿到旧值）
  const clickRef = useRef(onClick);
  clickRef.current = onClick;
  const longRef = useRef(onLongPress);
  longRef.current = onLongPress;
  const hasLong = onLongPress != null;
  useEffect(() => {
    // 无长按的按钮不接管——原生 click 链最稳（没有 IME 扰动问题就别自管）
    if (!hasLong) return;
    const el = btnRef.current;
    if (!el) return;
    let timer = 0;
    let longFired = false; // 500ms 到点（震动即此刻；执行仍挂 touchend）
    let moved = false; // 位移 >10px：短按长按都不执行（拖动/滚动意图让位）
    let xy: [number, number] = [0, 0];
    let lastXY: [number, number] = [0, 0]; // 手动滚动接力的上一帧坐标
    const clear = () => {
      if (timer) window.clearTimeout(timer);
      timer = 0;
    };
    const onStart = (e: TouchEvent) => {
      // —— 键盘纹丝不动的根（2026-10-24 collector_859624f2「长按分类按钮
      //  键盘先缩一下再弹起」）：此前只吞 contextmenu 治标不治本——WebView
      //  的长按判定成立瞬间（~500ms，与 timer 同拍）对命中区域做 hit-test/
      //  焦点扰动，IME 因此暂收，松手 focus 才弹回。touchstart 层
      //  preventDefault 把触摸流标记为已消费：tap/long-press 手势判定、
      //  合成鼠标事件（含 click）、系统长按链（contextmenu/长按选择）全部
      //  不生成——编辑器焦点全程不被打扰，键盘原地不动。
      //  ⚠️ 必须 native {passive:false} 挂载：React 19 对 touchstart/
      //  touchmove/wheel 的根监听一律 passive:true，onTouchStart 里
      //  preventDefault 是空操作（react-dom 源码实锤）。
      //  代价（有意接受，collector_859624f2）：①浏览器不再合成 click——
      //  短按改由 onEnd 手动执行；②原生滚动手势被阻断——由 onMove 的手动
      //  滚动接力兜底（见下，2026-10-29 collector_052c63cf）。
      //  ⚠️ 勿用 touch-action: none 替代——它只挡滚动，挡不住长按链与合成
      //  click，本 bug 治不了。select-none 保留（防残余路径长按选中文本）。
      e.preventDefault();
      longFired = false;
      moved = false;
      const t = e.touches[0];
      xy = [t ? t.clientX : 0, t ? t.clientY : 0];
      lastXY = [xy[0], xy[1]];
      clear();
      timer = window.setTimeout(() => {
        longFired = true;
        try {
          navigator.vibrate?.(12); // 触觉确认（best-effort）
        } catch {}
      }, 500);
    };
    const onMove = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      if (!moved && Math.hypot(t.clientX - xy[0], t.clientY - xy[1]) > 10) {
        moved = true;
        clear();
      }
      // —— 手动滚动接力（2026-10-29 collector_052c63cf 用户实锤「快捷输入
      //  栏有时候滚动不生效，手指在中间区域拖动」）：touchstart 的
      //  preventDefault 把原生滚动手势一并吃了——手指落在带长按的按钮
      //  （分类/代码等）上起手拖动 = 从此滚不动。位移确认滚动意图（>10px，
      //  长按已取消）后手动驱动最近可滚祖先跟随手指（横向快捷栏/纵向列表
      //  通吃，不可滚轴的赋值天然 no-op）。无 fling 惯性是可感知的差距，
      //  但「从按钮上能滚」是底线——从按钮间隙/无长按按钮起手仍走原生
      //  滚动（有惯性），两条路并存。
      if (moved) {
        const sc = scrollAncestorOf(el);
        if (sc) {
          sc.scrollLeft -= t.clientX - lastXY[0];
          sc.scrollTop -= t.clientY - lastXY[1];
        }
      }
      lastXY = [t.clientX, t.clientY];
    };
    const onEnd = (e: TouchEvent) => {
      clear();
      if (longFired) {
        longFired = false;
        longRef.current?.(); // 手势链内执行（见 prop 注释）
        return;
      }
      if (moved) return;
      // 短按自管：preventDefault 已吃掉浏览器合成的 click，这里手动补——
      // 松手点须仍在按钮内（对齐原生 click 的落点语义，拖出按钮不算点击）
      const t = e.changedTouches[0];
      const r = el.getBoundingClientRect();
      if (
        t &&
        t.clientX >= r.left &&
        t.clientX <= r.right &&
        t.clientY >= r.top &&
        t.clientY <= r.bottom
      )
        clickRef.current();
    };
    const onCancel = () => clear(); // 系统接管（来电/手势冲突）：只清 timer，啥都不执行
    el.addEventListener("touchstart", onStart, { passive: false });
    el.addEventListener("touchmove", onMove, { passive: true });
    el.addEventListener("touchend", onEnd);
    el.addEventListener("touchcancel", onCancel);
    return () => {
      clear(); // 卸载兜底（sheet 关闭/组件树拆走）
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onCancel);
    };
  }, [hasLong]);
  return (
    <button
      ref={btnRef}
      type="button"
      aria-label={label}
      aria-pressed={active ?? false}
      // 鼠标/键盘路径专用：触摸路径 touchstart 已 preventDefault（浏览器不再
      // 合成 click），与 onEnd 的手动执行不会双发。旧版「longFired 吞松手
      // click」逻辑随完全自管一并退役——长按后根本没有合成 click 产生
      onClick={onClick}
      // 触摸长按经 touchstart preventDefault 已到不了 contextmenu；留作非
      // 触摸路径兜底（触控笔长按直接派 contextmenu 不走 touch 事件）+ 防
      // 个别 WebView 变体的系统菜单抢焦
      onContextMenu={hasLong ? (e) => e.preventDefault() : undefined}
      className={`relative flex size-9 select-none items-center justify-center rounded-lg text-muted-foreground transition-colors [@media(hover:hover)]:hover:bg-muted ${
        active ? "bg-muted text-foreground" : ""
      } ${className ?? ""}`}
    >
      {ping && (
        <span className="pointer-events-none absolute right-1 top-1 flex size-2">
          <span className="absolute inline-flex size-2 animate-ping rounded-full bg-primary opacity-70" />
          <span className="relative inline-flex size-2 rounded-full bg-primary" />
        </span>
      )}
      <Icon className="size-4" />
    </button>
  );
}

/** 浮层自建选图网格（替代系统选择器，2026-09-26）：系统选择器是 Activity，
 *  overlay 的 Z 序高于一切 Activity——要么被浮层盖住没法点、要么先收浮层
 *  （切换感 + 恢复竞态）。自建网格（浮层全屏态的主体）：缩略图/原图走
 *  QuickPanel AssetLoader 的 /thumb/、/full/ HTTP 通道（浏览器自管懒加载
 *  缓存），点图 fetch 原图插入，全程不出浮层。 */
/** 编辑器滚动到底（多轮重试：首帧内容未完全布局/图片未加载时 scrollHeight
 *  还小，滚了也会被后续撑高顶回——逐轮贴底，幂等；横屏 IME 平移完成晚，
 *  拍数要拉到 1.8s）。打开回填与插图后共用。
 *  ⚠️ 滚动边界（2026-09-28 真机实锤「点 FAB 列表滚到底」的根因之一）：向上
 *  找可滚祖先必须止于面板根（data-quick-scroll-root）——不限界时一路穿透到
 *  页面 main，sheet 一开就把首页列表滚到底；scrollIntoView 同理会滚所有
 *  可滚祖先，一并改为限界内手动贴底（多个可滚祖先一次到位的语义保留）。
 *  无面板根标记（overlay 浮层——单页无列表，穿透无害）退回原向上找逻辑。 */
export function scrollEditorToBottom(
  editor: { view: { dom: HTMLElement } },
  delays: number[] = [50, 200, 500, 1000, 1800]
) {
  for (const delay of delays) {
    setTimeout(() => {
      const dom = editor.view.dom;
      const root = dom.closest("[data-quick-scroll-root]");
      if (root) {
        // 面板内逐层贴底（含面板根自身——横屏「编辑器 max-h + 外壳」双层都在界内）
        for (let el: HTMLElement | null = dom; el && el !== root.parentElement; el = el.parentElement) {
          if (el.scrollHeight > el.clientHeight) el.scrollTo({ top: el.scrollHeight });
        }
        return;
      }
      let el: HTMLElement | null = dom;
      while (el && el.scrollHeight <= el.clientHeight) el = el.parentElement;
      el?.scrollTo({ top: el.scrollHeight });
      dom.lastElementChild?.scrollIntoView({ block: "end" });
    }, delay);
  }
}

// 版式比桌面 quick 松：sheet 空间大、移动端编辑长文多，段落间距/行高放宽
//（桌面紧凑是浮窗快录的设计前提，不照搬）
export const EDITOR_CLASS =
  EDITOR_IMG_CLASS +
  " min-h-24 max-h-[45svh] overflow-y-auto outline-none text-[15px] leading-6.5 [&_p]:my-1.5 [&_p]:min-h-5 [&>p:first-child]:font-medium [&_h1]:my-1.5 [&_h1]:text-xl [&_h1]:font-semibold [&_h1]:tracking-tight [&_h2]:my-1.5 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:my-1.5 [&_h3]:text-sm [&_h3]:font-semibold [&_a]:text-primary [&_a]:underline [&_blockquote]:my-1.5 [&_blockquote]:border-border [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-7 [&_li]:my-0.5 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_pre]:my-1.5 [&_pre]:max-h-60 [&_pre]:overflow-x-auto [&_pre]:overflow-y-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-2 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_strong]:font-semibold";
