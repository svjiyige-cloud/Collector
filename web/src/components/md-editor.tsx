import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import type { EditorView } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import { TaskList } from "@tiptap/extension-list";
import { TaskItemCopy } from "@/lib/task-item-ext";
import { QuickCat, QuickTag, QuickWhen } from "@/lib/quick-extensions";
import { QuickDelay } from "@/lib/delay-deco";
import { QuickCatSuggest } from "@/lib/cat-suggest";
import { QuickPush, QuickPushSuggest } from "@/lib/push-deco";
import { mentionEnterPick, QuickMention } from "@/lib/quick-mention";
import { CodeHighlight } from "@/lib/editor-highlight";
import { NO_IME_SUGGEST_PM } from "@/lib/input-attrs";
import { EDITOR_IMG_CLASS, ImageExt, imageEditorProps, uploadAndReplace } from "@/lib/editor-images";
import { codeBlockPlainCopy, newlineLikeEnter, serializeKey } from "@/lib/quick-keys";
import { normalizeLinkMd, normalizeTaskListMd } from "@/lib/quick-parse";
import { useImageViewer } from "@/components/editor-image-view";
import Placeholder from "@tiptap/extension-placeholder";
import { Markdown } from "tiptap-markdown";
import { useEffect, useRef } from "react";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { EDITOR_LINK_OPTIONS } from "@/lib/editor-link";

/** tiptap-markdown 的 storage 无公开类型，集中一个安全取值点。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getMd(editor: { storage: any }): string {
  const md = editor.storage.markdown as { getMarkdown?: () => string } | undefined;
  return normalizeTaskListMd(normalizeLinkMd(md?.getMarkdown?.() ?? ""));
}

// ─── IME 组合期守卫（2026-12-09 collector_3a0346c5「回复弹窗输入选区崩溃」）───
// 崩溃链路：打字中 editor.commands.focus("end") → tiptap focus 命令在 rAF 里
// 调 view.focus() → selectionToDOM → domSel.collapse(node, offset)。IME 组合
// 窗口内 ProseMirror 保护浏览器持有的 DOM 文本节点不重绘
// （protectLocalComposition），而文档/desc 位置已前进——collapse 拿到的
// offset 会越过 DOM 节点实际长度，抛 IndexSizeError（报错原文「The offset 6
// is larger than the node's length (5)」即此形态）。两层防御：
// ① 组合中不对编辑器做 setContent/focus（下面 whenComposingDone 延迟到
//   组合结束）；
// ② view.focus() 安全网（guardPmFocusCrash）——focus 命令的 rAF 回调外部
//   try/catch 够不着，且抛出点夹在 domObserver.stop()/start() 之间，观察器
//   被留在停止态编辑器就「变哑」了，兜底吞掉并补 start() 自愈。

/** 组合期安全执行：composing 中则轮询等到组合结束（PM 的 composing 标记
 * 在 compositionend 处理器里同步落 false；Android 上 PM 另有 5s 无事件
 * 的内部组合超时，无 DOM 事件，轮询形态两者都覆盖）。返回清理函数。 */
function whenComposingDone(editor: Editor, fn: () => void): () => void {
  let disposed = false;
  let timer = 0;
  const tick = () => {
    if (disposed || editor.isDestroyed) return;
    if (editor.view.composing) {
      timer = window.setTimeout(tick, 400);
      return;
    }
    fn();
  };
  try {
    if (editor.view.composing) timer = window.setTimeout(tick, 400);
    else fn();
  } catch {
    // view 未挂载（延迟重试窗口）：什么都不做，调用方的外层重试会再来
  }
  return () => {
    disposed = true;
    window.clearTimeout(timer);
  };
}

/** view.focus() 实例级安全网：崩溃吞掉（留 console.warn 诊断，不进红条
 * 上报），观察器必恢复。 */
function guardPmFocusCrash(editor: Editor) {
  let view: EditorView;
  try {
    view = editor.view;
  } catch {
    return; // view 未挂载（理论到不了 onCreate 之后，防御）
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const v = view as any;
  if (v.__focusGuarded) return;
  v.__focusGuarded = true;
  const orig = v.focus!.bind(v);
  v.focus = () => {
    try {
      orig();
    } catch (e) {
      // selectionToDOM 在 DOM/doc 脱同步窗口抛 IndexSizeError：选区由
      // PM 自身 selectionchange/变异观察自愈；但抛出点跳过了
      // domObserver.start()——必须补上，否则编辑器停止响应输入
      console.warn("[md-editor] view.focus() 崩溃已兜底（组合期脱同步）:", e);
      try {
        v.domObserver?.start();
      } catch {
        /* view 已销毁 */
      }
    }
  };
}

/**
 * 所见即所得 Markdown 编辑器（TipTap v3 + tiptap-markdown）。
 *
 * 契约：value/onChange 都是 markdown 字符串（与 MCP add_items 的 body 一致）。
 * 输入 `# `、`- `、`**bold**` 等语法即时渲染；复制/粘贴自动走 markdown 转换。
 * 排版 class 与 vendor ui Markdown 渲染组件对齐，编辑/展示视觉一致。
 */
export function MdEditor({
  value,
  onChange,
  className,
  placeholder,
  minHClass = "min-h-40",
  focusEnd = false,
  scrollEndOnMount = true,
  enterSubmit,
  onEnterSubmit,
  onReady,
  cats,
  whenActive,
  pushNames,
}: {
  value: string;
  onChange: (md: string) => void;
  className?: string;
  placeholder?: string;
  /** 编辑区最小高度类（默认 min-h-40 = 主编辑弹窗/import 的可点/占位下限）。
   *  回复弹窗这类「短消息 + 弹窗高度应贴内容」的场景传更小值（min-h-24）
   *  ——默认下限会把 fit-content 弹窗顶出一截空白（2026-11-20
   *  collector_e4ba3898「回复两栏窗口太长了，应该适应内容」）。 */
  minHClass?: string;
  /** 挂载/回填后聚焦并把光标置于内容末尾（编辑续写；默认不主动聚焦）。 */
  focusEnd?: boolean;
  /** 挂载贴底滚动开关（默认 true＝续写长文要滚到末尾）。回复弹窗这类「进来
   *  多为空/短草稿」场景传 false：移动端键盘弹起布局收缩后，贴底循环会把
   *  编辑器容器滚出 scrollTop>0，placeholder 顶部被裁出可视区
   *  （2026-11-07 collector_67ee007a「进来的时候不要上滑」）。只关滚动，
   *  聚焦（拉起键盘）不受影响。 */
  scrollEndOnMount?: boolean;
  /** 保存键（serializeKey 形态，如 "mod+Enter"）——与 quick 弹窗键位同步
   *  （2026-09-27 用户需求）：编辑弹窗按同一组合触发 onEnterSubmit。 */
  enterSubmit?: string;
  onEnterSubmit?: () => void;
  /** 对照原文（语音条目 AI 整理前的原始转写，2026-10-08「在 diff 视图上
   *  直接编辑」）：回填内容后把整理新增段绿高亮；任何编辑即清除。 */
  /** 编辑器实例就绪（onCreate）——调用方接剪贴板自动粘贴等打开期动作。 */
  onReady?: (editor: Editor) => void;
  /** 分类词表 getter（传入才挂 `/分类` QuickCat 装饰，2026-10-22 用户需求
   *  「编辑条目这边也要能支持分类高亮」——主窗编辑弹窗传，import-dialog
   *  等不传保持无装饰）。getter 形态：extensions 静态创建（deps []），
   *  词表 live 跟随靠每次扫描现读。 */
  cats?: () => string[];
  /** 时间高亮激活 getter（传入才挂 QuickWhen 装饰——2026-10-27 collector_
   *  Lv27YEb1「触发提示对齐 quick 窗」：主窗编辑弹窗新建态传 true、编辑
   *  已有条目传 false（保存走 prev 口径，高亮开着会误导，quick-sheet 同款
   *  active 门）；import-dialog 等不传保持无装饰。 */
  whenActive?: () => boolean;
  /** 可推频道名单 getter（传入才挂 `》频道名` QuickPush 装饰 + 联想——
   *  2026-11-20 collector_96d69c12 续做「输入 》 没有提示也不高亮」：
   *  主窗编辑弹窗传 pushableProjectNames；import-dialog 等不传保持无装饰。
   *  getter 形态同 cats——extensions 静态创建，名单 live 跟随现读。 */
  pushNames?: () => string[];
}) {
  // 占位文案 i18n（分片 D）：extensions 一次创建（deps []），经 ref 读最新
  // 翻译（设置里切语言、已开的编辑器占位随之刷新）
  const { t } = useT();
  const phRef = useRef({ custom: placeholder, t });
  phRef.current = { custom: placeholder, t };
  const editorRef = useRef<ReturnType<typeof useEditor>>(null);
  // 图片点击放大 + 裁剪（2026-11-02 collector_6a9220ee）：裁剪产物走
  // uploadAndReplace——按原始 src 定位文档节点，上传新图原位替换（失败/
  // 离线自动降 img-pending 入队，与插入图片同一条链路）
  const { onContainerClick, viewer } = useImageViewer({
    onCrop: (blob, imgSrc) => {
      const ed = editorRef.current;
      if (ed && !ed.isDestroyed) void uploadAndReplace(ed, imgSrc, blob);
    },
  });
  // useEditor options 一次性（deps []）——键位/回调经 ref 透传保持最新
  const enterSubmitRef = useRef({ key: enterSubmit, fn: onEnterSubmit });
  enterSubmitRef.current = { key: enterSubmit, fn: onEnterSubmit };
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const catsRef = useRef(cats);
  catsRef.current = cats;
  const whenActiveRef = useRef(whenActive);
  whenActiveRef.current = whenActive;
  const pushNamesRef = useRef(pushNames);
  pushNamesRef.current = pushNames;
  const editor = useEditor(
    {
      extensions: [
        // codeBlock 换 lowlight 高亮版（2026-09-29 编辑器内代码高亮）
        StarterKit.configure({
          codeBlock: false,
          // Link 配方单点（协议白名单 / 自动转链守卫 / 编辑态点链接不跳转，
          // 详见 lib/editor-link）
          link: EDITOR_LINK_OPTIONS,
        }),
        // 待办列表（2026-10-17 用户需求「列表条目右键转待办 + 卡片打钩」）：
        // schema 节点就位后 tiptap-markdown 按 name 自动挂 `- [ ]` 序列化
        TaskList,
        // TaskItemCopy = TaskItem + 单条复制按钮（2026-10-18 编辑弹窗待办
        // 项右侧复制；quick/quick-sheet 同款一致）
        TaskItemCopy.configure({ nested: true }),
        CodeHighlight,
        ImageExt,
        Placeholder.configure({
          placeholder: () => phRef.current.custom ?? phRef.current.t("ed.mdPlaceholder"),
        }),
        // `/分类` 高亮（2026-10-22 编辑弹窗接入）：词表 getter 经 ref 现读
        //（extensions 静态创建，词表 live 跟随）；不传 cats 不挂（无装饰）；
        // QuickCatSuggest 联想 plugin 同门（2026-10-29 collector_c3f18102——
        // quick-sheet 经此获得唤起态，建议条 UI 由各窗自行挂）
        ...(cats
          ? [QuickCat.configure({ cats: () => catsRef.current?.() ?? [] }), QuickCatSuggest]
          : []),
        // `》频道名` 推送高亮 + 联想（2026-11-20 collector_96d69c12 续做）：
        // pushNames getter 传入才挂（主窗编辑弹窗传 pushableProjectNames，
        // 名单 live 跟随现读——同 cats 形态）；建议条 UI 由各窗自行挂
        // （PushSuggestBar，quick-sheet 同款）
        ...(pushNames
          ? [
              QuickPush.configure({ names: () => pushNamesRef.current?.() ?? [] }),
              // 同名单注入（Tab 补全判定用——collector_24b910a6：前缀唯一
              // 命中时 Tab 直接收口，与 QuickPush 同 getter 保持同源）
              QuickPushSuggest.configure({ names: () => pushNamesRef.current?.() ?? [] }),
            ]
          : []),
        // #tag 高亮 + 日期时间高亮（2026-10-27 collector_69e5737b「触发提示
        // 对齐 quick 窗」）：QuickTag 纯装饰无害恒挂（import-dialog 同享）；
        // QuickWhen 走 whenActive 门（编辑已存条目关——保存 prev 口径，
        // quick-sheet 同款），不传不挂
        QuickTag,
        ...(whenActive ? [QuickWhen.configure({ active: () => whenActiveRef.current?.() ?? false })] : []),
        // `~HH:MM` 定时任务高亮（2026-11-21）：与 QuickWhen 同门——新建态
        // 开（登记会生效）、编辑已存条目关（调度配置归创建时表达）
        ...(whenActive ? [QuickDelay.configure({ active: () => whenActiveRef.current?.() ?? false })] : []),
        QuickMention,
        Markdown.configure({
          html: false,
          linkify: false, // 裸域名/CJK 误吞链（collector_ee02be1f）——显式 [t](u)/<url> 照常
          breaks: false,
          transformPastedText: true,
          transformCopiedText: true,
        }),
      ],
      content: value,
      editorProps: {
        attributes: {
          // min-h 类可调（默认 min-h-40）= 可点/占位下限；容器（App Editor）
          // 定高内滚，内容超出滚
          class: `md-editor-content ${minHClass} px-4 py-3 outline-none ${EDITOR_IMG_CLASS}`,
          // 禁用输入法建议/自动改写（2026-10-09，速记场景零噪音）
          ...NO_IME_SUGGEST_PM,
        },
        // 复制代码块不带 ```lang fence（2026-10-08 用户需求）：单块选中还原
        // 纯代码，其余落回 markdown 序列化（transformCopiedText 语义保留）。
        // PM 运行时 null = 回退默认链（tiptap-markdown 同款），tiptap 类型
        // 声明只认 string——断言一处
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        clipboardTextSerializer: codeBlockPlainCopy as any,
        // 粘贴/拖拽图片直传（桌面与网页端的主路径）
        ...imageEditorProps(() => editorRef.current),
        handleKeyDown: (_view, event) => {
          // 与 quick 弹窗同一保存键（云端偏好 quickKeys，2026-09-27 用户需求
          // 「同步 quick 弹窗和编辑弹窗的快捷键」）：保存键触发 onEnterSubmit，
          // 其余一切 Enter（含 ⇧⏎/⌥⏎）一律换行——与 quick 同语义走
          // newlineLikeEnter（此前 ⇧⏎ 在 ⌘⏎ 保存模式下落 HardBreak 插 <br>、
          // 在 ⏎ 保存模式下走 splitBlock 会出「列表项内缩进段」，2026-09-30 统一）
          if (event.key !== "Enter" || event.isComposing || _view.composing) return false;
          // @建议回车补全（2026-10-28 collector_b2b7cdfc「回车补全」）：建议
          // 激活且有候选时优先补全（先补全再保存——补全尾空格收口建议，下一
          // 个 Enter 才是保存）；IME 组合期是选词放行
          if (mentionEnterPick(editorRef.current)) return true;
          const { key, fn } = enterSubmitRef.current;
          if (!fn) return false;
          const k = serializeKey(event);
          if (k === key) {
            fn();
            return true;
          }
          return newlineLikeEnter(editorRef.current);
        },
      },
      onUpdate: ({ editor }) => {
        onChange(getMd(editor));
      },
      onCreate: ({ editor }) => {
        editorRef.current = editor;
        // view.focus() 安全网（collector_3a0346c5 链路②）：tiptap focus 命令
        // 的 rAF 回调里 selectionToDOM 崩溃外部够不着，实例级包一层
        guardPmFocusCrash(editor);
        onReadyRef.current?.(editor);
      },
    },
    []
  );

  // 外部 value 重置（key remount 之外的安全网）。isDestroyed 防御：卸载/热更
  // 竞态下 editor 引用还在但已 destroy（commandManager 为 null，调命令即抛）。
  // view 竞态防御（2026-09-28 红条实锤）：lazy chunk 首渲染/StrictMode 双跑
  // 窗口里 EditorContent 尚未 commit，editor 实例在但 view 未建——tiptap v3
  // 的 view getter 直抛「view is not available」，setContent/focus 全撞。探
  // 测到未挂载就延迟一帧重试（view 通常下一帧就有）。
  // ⚠️ 延迟重试的 apply 必须读最新 value（collector_3a0346c5）：旧实现闭包
  // 捕获挂载时的 value，rAF 落在用户已开始打字之后（Android 键盘弹起重排
  // 会把帧推迟几百毫秒）就拿旧值对当前文档比出「不等」——setContent(旧值)
  // 抹掉刚输入的内容再 focus("end")，恰落在 IME 组合窗口内触发选区崩溃。
  // 经 ref 取当前值后，打字态下 value === getMd(editor) 恒成立，不再误触发。
  const valueRef = useRef(value);
  valueRef.current = value;
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    let raf = 0;
    let stopDefer: (() => void) | null = null;
    const apply = () => {
      if (editor.isDestroyed) return;
      const cur = valueRef.current;
      if (cur === getMd(editor)) return;
      // IME 组合中不动文档/选区（collector_3a0346c5 崩溃链路①）——延到
      // 组合结束再执行；期间 value 又变则本轮跳过，交给新一轮 effect
      stopDefer = whenComposingDone(editor, () => {
        if (editor.isDestroyed || cur !== valueRef.current) return;
        editor.commands.setContent(cur, { emitUpdate: false });
        if (focusEnd) editor.commands.focus("end"); // 光标置于末尾（续写）
      });
    };
    try {
      void editor.view; // getter 未挂载即抛——下一帧再试
      apply();
    } catch {
      raf = requestAnimationFrame(apply);
    }
    return () => {
      cancelAnimationFrame(raf);
      stopDefer?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  // 挂载即聚焦末尾 + 视图滚到底（首次进入也生效——上面的分支只在 value 变化时跑）。
  // scrollEndOnMount=false 只关贴底滚动不关聚焦（回复弹窗，collector_67ee007a）
  useEffect(() => {
    if (editor && !editor.isDestroyed && focusEnd) {
      // 组合中不抢焦点（collector_3a0346c5 链路①同款守卫）：挂载瞬间即组合
      // 中的窗口极窄，但 focus 命令的 rAF 在 Android 键盘弹起重排期间可能
      // 推迟到组合已开始后才落——延到组合结束再聚焦
      const stop = whenComposingDone(editor, () => {
        if (!editor.isDestroyed) editor.commands.focus("end");
      });
      if (scrollEndOnMount) {
        // 多轮贴底（内容/图片异步撑高，单帧滚动会被顶回——见 quick-sheet 同款注释）。
        // ⚠️ 滚动边界（quick-sheet 同款约定 data-quick-scroll-root）：主窗编辑弹窗
        // 场景不限界会一路爬出 fixed 弹窗到 body/html，弹窗一开就把首页列表滚到底
        // （2026-09-28 桌面实锤「点条目整个列表上滑」）；有标记只滚界内祖先，无标记
        // （quick 独立小窗，单页无列表）保持向上找第一个可滚祖先的原行为。
        for (const delay of [100, 300, 700]) {
          setTimeout(() => {
            if (editor.isDestroyed) return;
            try {
              const dom = editor.view.dom;
              const root = dom.closest("[data-quick-scroll-root]");
              if (root) {
                for (
                  let el: HTMLElement | null = dom;
                  el && el !== root.parentElement;
                  el = el.parentElement
                ) {
                  if (el.scrollHeight > el.clientHeight)
                    el.scrollTo({ top: el.scrollHeight });
                }
              } else {
                let el: HTMLElement | null = dom;
                while (el && el.scrollHeight <= el.clientHeight)
                  el = el.parentElement;
                el?.scrollTo({ top: el.scrollHeight });
              }
            } catch {
              // view 尚未挂载（同上竞态窗）——本拍放弃，下一拍再试
            }
          }, delay);
        }
      }
      return stop;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  return (
    <div className="flex min-h-0 flex-1 flex-col" onClick={onContainerClick}>
      <EditorContent
        editor={editor}
        className={cn(
        // 排版对齐 vendor ui Markdown 渲染组件（编辑/展示视觉一致）。
        // 列表用 pl 不用 ml：outside marker 悬挂在 li box 左外，滚动容器 overflow-y-auto
        // 会把另一轴算成 auto（非 visible）→ ml 挪 box 但 marker 溢出被裁（序号截半）；
        // pl-5 让 marker 画进 ol/ul 自己的 padding 内，不溢出
        "[&_a]:text-primary [&_a]:underline [&_blockquote]:border-border [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_h1]:mt-3 [&_h1]:text-base [&_h1]:font-semibold [&_h2]:mt-3 [&_h2]:text-sm [&_h2]:font-semibold [&_h3]:mt-2 [&_h3]:text-sm [&_h3]:font-medium [&_ol]:list-decimal [&_ol]:pl-7 [&_p]:my-1.5 [&_pre]:max-h-60 [&_pre]:overflow-x-auto [&_pre]:overflow-y-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-2 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_strong]:font-semibold [&_ul]:list-disc [&_ul]:pl-5",
        className
      )}
      />
      {viewer}
    </div>
  );
}
