// ─── 浮层编辑器长按文本 pop 菜单（2026-10-24 collector_767109b9 子项③；
//     2026-10-25 collector_673c929e 升级为二态原生风 pop）───
// 背景：浮层 WebView（TYPE_APPLICATION_OVERLAY 内嵌）的长按文本选择工具栏
// （ActionMode floating toolbar）在部分 ROM（ColorOS 真机）上不显示——
// 2026-10-15 的 ContextThemeWrapper 修的是工具栏「构建崩溃」（模拟器验证
// 定位），真机上工具栏的 PopupWindow 子窗仍被 ROM 拦下，表象 = 长按零反应。
// 前端替代：接管编辑器的 contextmenu（Android 长按会派发该事件——item-card
// 的触屏 gate 用的就是这一行为），preventDefault + 自建 pop。**仅 overlay 形态
// 挂**（quick-sheet 传 overlay 才接）：app 内 / 移动 web 的原生长按工具栏正常，
// 勿接管。
// 二态（2026-10-25 collector_673c929e 用户反馈定案，模拟 Android 原生文本
// 选择菜单）：
// - 未选中文本（selection 为光标）→「粘贴」，浮在长按点上方
// - 已选中文本（双击/水滴手柄拖出选区后长按）→「复制 | 全选」横排两项，
//   浮在选区可视盒上方居中
// 白色系圆角气泡 = 深色气泡先例（bg-foreground text-background，meta-spot
// 移动端 Popover）的反色版：bg-background 浅色主题白底、深色主题深底；
// background 与面板底（popover）几乎同色，光靠阴影分不出层次，补 ring-border。
// 剪贴板文本经 CollectorBridge.clipboardText 原生读（ClipboardManager——
// 面板窗口持焦点时应用拥有系统输入焦点，后台剪贴板限制不触发；IME 能挂
// 到本窗即是窗口已聚焦的证明）；写走 navigator.clipboard.writeText（WebView
// 写剪贴板默认放行，菜单 tap 是手势链），被拒回落 execCommand。
import { Fragment, Slice } from "@tiptap/pm/model";
import { AllSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { toast } from "sonner";

/** 当前唯一实例：新开先关旧（同 image-menu 的单例外壳模式）。 */
let pasteMenuEl: HTMLElement | null = null;

function closePasteMenu() {
  pasteMenuEl?.remove();
  pasteMenuEl = null;
  window.removeEventListener("pointerdown", onDocDownClose, true);
}
function onDocDownClose(e: PointerEvent) {
  if (pasteMenuEl && !pasteMenuEl.contains(e.target as Node)) closePasteMenu();
}

/** 读剪贴板文本：桥优先（浮层唯一可靠通道——navigator.clipboard.readText
 *  在 WebView 里多半被拒/不存在），无桥（浏览器调试浮层入口）回落浏览器
 *  API（contextmenu 后的菜单 tap 是手势链，放行概率更高）。null = 读不到。 */
async function readClipboardText(): Promise<string | null> {
  const b = (
    window as unknown as { CollectorBridge?: { clipboardText?: () => string | null } }
  ).CollectorBridge;
  const viaBridge = b?.clipboardText?.();
  if (viaBridge != null) return viaBridge || null; // "" = 剪贴板无文本
  try {
    return (await navigator.clipboard.readText()) || null;
  } catch {
    return null;
  }
}

/** 写文本进剪贴板：writeText 优先（WebView 默认放行），被拒回落
 *  execCommand（老的同步 copy 在 WebView 上依然可靠）——两条都在菜单 tap
 *  手势链内。 */
async function writeClipboardText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** 插入到当前选区/光标：replaceSelection（长按若选中了词，粘贴替换选区——
 *  与真实粘贴语义一致）；多行文本用 hardBreak 节点承载换行
 *  （insertContent/纯字符串会按 HTML 解析把换行吞掉），schema 节点经 view 现取。 */
function insertAtCursor(view: EditorView, text: string) {
  const { schema } = view.state;
  const hardBreak = schema.nodes.hardBreak;
  const nodes: ReturnType<typeof schema.text>[] = [];
  text.split("\n").forEach((line, i) => {
    if (i && hardBreak) nodes.push(hardBreak.create());
    if (line) nodes.push(schema.text(line));
  });
  // Slice(…, 1, 1) = 剪贴板粘贴的标准形态（两端 inline 开放——与光标前后
  // 文字直接融合，不另起新段落）
  if (nodes.length)
    view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.fromArray(nodes), 1, 1)));
  view.focus(); // 菜单 tap 后焦点回编辑器（拉回 IME）
}

/** 选区可视盒（已选形态的锚点——pop 浮在选区上方居中，原生语义）。
 *  折叠/未渲染（zero-size rect）返回 null，调用方回落长按点。
 *  DOM 选区走 window.getSelection()（use-pending-shot 同款先例——编辑器
 *  持焦点时它就是编辑器的选区，不依赖 view 的类型面）。 */
function selectionRect(view: EditorView): DOMRect | null {
  try {
    const domSel = window.getSelection();
    if (!domSel || domSel.rangeCount === 0 || domSel.isCollapsed) return null;
    // 必须锚在本编辑器内（纯防御）
    if (!domSel.anchorNode || !view.dom.contains(domSel.anchorNode)) return null;
    const rect = domSel.getRangeAt(0).getBoundingClientRect();
    return rect.width || rect.height ? rect : null;
  } catch {
    return null;
  }
}

/** pop 项按钮（横排小按钮——非菜单列表样式，原生 pop 观感）。 */
function popItem(label: string, fn: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "rounded-lg px-3 py-1 text-foreground transition-colors hover:bg-muted";
  b.textContent = label;
  b.addEventListener("click", (ev) => {
    ev.stopPropagation();
    closePasteMenu();
    fn();
  });
  return b;
}

/** contextmenu handler（编辑器 editorProps 挂载；返回 true = 已接管）。
 *  锚点（2026-10-25 collector_673c929e）：已选 = 选区可视盒顶边中点，pop 浮
 *  在选区上方；未选 = 长按点。上方优先（原生 pop 语义），顶端放不下回落锚点
 *  下方。宽度随形态不同（「复制|全选」比「粘贴」宽），append 后测量再定位。 */
export function showOverlayPasteMenu(
  view: EditorView,
  event: Event,
  t: (key: string, params?: Record<string, unknown>) => string
): boolean {
  const e = event as MouseEvent;
  e.preventDefault();
  closePasteMenu();
  const empty = view.state.selection.empty;
  const menu = document.createElement("div");
  // data-overlay：手写弹层标记（main.tsx 的清 toast 监听识别用）
  menu.setAttribute("data-overlay", "menu");
  menu.className =
    "fixed z-[999] flex items-center overflow-hidden rounded-xl bg-background py-0.5 pl-0.5 pr-0.5 text-sm shadow-lg ring-1 ring-border";
  if (empty) {
    menu.appendChild(
      popItem(t("ed.paste.paste"), () => {
        void readClipboardText().then((text) => {
          if (!text) {
            view.focus(); // button 抢焦会收 IME——无内容也把键盘拉回
            toast(t("ed.paste.empty"));
            return;
          }
          insertAtCursor(view, text);
        });
      })
    );
  } else {
    menu.appendChild(
      popItem(t("common.copy"), () => {
        const { from, to } = view.state.selection;
        const text = view.state.doc.textBetween(from, to, "\n\n");
        view.focus(); // button 抢焦会收 IME——复制后键盘照常在
        void writeClipboardText(text).then((ok) =>
          ok ? toast.success(t("ed.paste.copied")) : toast.error(t("ed.paste.copyFailed"))
        );
      })
    );
    menu.appendChild(
      popItem(t("ed.paste.selectAll"), () => {
        view.focus(); // 菜单 tap 手势链内 focus 可拉 IME（Android WebView 纪律）
        view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
        // 全选后菜单立即刷新为选中态（2026-11-14 用户实锤「全选后那个 pop
        // 就消失了，应该显示复制 pop 的」）：popItem 的 click 先关菜单再执行，
        // 原生 Android 语义是菜单**不消失**——变形回「复制|全选」浮在新选区
        // 上方（复制随手可点）。rAF 等 dispatch 后 DOM 选区同步（selectionRect
        // 锚定全选后的选区盒；拿不到回落本次长按点坐标）再按二态重弹
        requestAnimationFrame(() => showOverlayPasteMenu(view, event, t));
      })
    );
  }
  document.body.appendChild(menu);
  pasteMenuEl = menu;
  let anchorX = e.clientX;
  let anchorTop = e.clientY;
  if (!empty) {
    const rect = selectionRect(view);
    if (rect) {
      anchorX = (rect.left + rect.right) / 2;
      anchorTop = rect.top;
    }
  }
  const w = menu.offsetWidth;
  const h = menu.offsetHeight;
  menu.style.left = `${Math.max(8, Math.min(anchorX - w / 2, window.innerWidth - w - 8))}px`;
  menu.style.top = `${anchorTop - h - 12 >= 8 ? anchorTop - h - 12 : Math.min(anchorTop + 20, window.innerHeight - h - 8)}px`;
  // 捕获阶段全局 pointerdown：点到菜单外即关（同 image-menu）
  window.addEventListener("pointerdown", onDocDownClose, true);
  return true;
}
