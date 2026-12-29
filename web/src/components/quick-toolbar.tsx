// ─── 移动端快捷插入栏（quick-sheet 主体内的一条）：markdown 语法按钮 + 图片 + 保存 ───
// 触屏敲 # ** 1. 太费劲——按钮替代语法；点击同时 chain().focus() 把焦点带回
// 编辑器并拉起键盘（也是聚焦的兜底路径）。active 态由 useEditorState 订阅
// 驱动（调用方传入，见 quick-sheet 注释——直接 isActive 求值不会随事务刷新）。
// 保存按钮长按 500ms = 本次连续记录（fffe785：连续记录默认关，长按临时开）。
import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { useEditorState } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { AtSign, Bold, Check, ChevronRight, Code2, Hash, Heading1, ImagePlus, List, ListOrdered, Mic, Paperclip, Quote, X } from "lucide-react";
import { Button } from "@unified-service/ui/components/button";
import { cn } from "@unified-service/ui/lib/utils";
import { useT } from "@/i18n";
import { useMobileVoice } from "@/lib/mobile-voice";
import { useExitKeep } from "@/lib/enter-exit";
import { VoiceRecorder } from "./voice-recorder";
import { logDiag } from "@/lib/diag";
import { QuickBtn, getMd } from "./quick-sheet-utils";
import { hasMentionIntent } from "@/features/items/mention-targets";

export type ToolbarState = {
  h1: boolean;
  bullet: boolean;
  ordered: boolean;
  bold: boolean;
  code: boolean;
};

/** 「斜杠+加号」组合图标（2026-10-24 collector_bf8f946a 用户定案「做一个
 *  组合图标，要和现有图标风格保持一致」）：lucide 无现成组合——自绘同风格
 *  （stroke 2 / round cap）；近竖直斜线（与打出的 `/` 字符同形态，SlashUpright
 *  的方向）+ 右上小加号，一眼表达「短按插 /、长按插 +」。 */
function SlashPlus({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      <path d="M14.5 5 6.5 21" />
      <path d="M17.5 4.5h4M19.5 2.5v4" />
    </svg>
  );
}

/** 触发符按钮的纯文本插入（# / @ / + 共用）：必须 tr.insertText——
 *  insertContent 会被 tiptap-markdown 按 markdown 解析（斜杠/井号都是
 *  markdown 语法字符，实锤坑）。触发符需要空白边界：前面贴字时先补一个
 *  空格（@ 同理——MENTION_LIVE 的边界是「非词字符」，汉字也算词字符，
 *  「文字@」不弹建议条，「文字 @」才生效）。 */
const insertToken = (editor: Editor | null, tok: string) =>
  editor?.chain().focus().command(({ tr, state }) => {
    const pos = state.selection.from;
    const before = state.doc.textBetween(Math.max(0, pos - 1), pos);
    const prefix = before && !/\s/.test(before) ? " " : "";
    tr.insertText(prefix + tok, state.selection.from, state.selection.to);
    return true;
  }).run();

export function QuickToolbar({
  voiceScope,
  voiceDismiss,
  btn,
  direct,
  editor,
  saved,
  hasPendingShot,
  overlay,
  showPicker,
  openKey = 0,
  onSubmit,
  onInsertScreenshot,
  onTogglePicker,
  onFiles,
  onAttachmentFiles,
}: {
  voiceScope: unknown;
  voiceDismiss: React.MutableRefObject<(() => void) | null>;
  btn: ToolbarState;
  direct?: boolean;
  editor: Editor | null;
  saved: boolean;
  /** 悬浮球检测到系统截图待插入（图片按钮闪烁提示）。 */
  hasPendingShot: boolean;
  overlay: boolean;
  showPicker: boolean;
  /** 打开序号（每次 sheet 从关到开 +1，2026-10-24 collector_27e01299）。 */
  openKey?: number;
  /** 保存：无参 = 按设置（连续记录开则不关面板）；keepOpen=true（长按）
   *  强制连续记录。 */
  onSubmit: (keepOpen?: boolean) => void;
  onInsertScreenshot: () => void;
  onTogglePicker: () => void;
  /** 系统图片选择器选中文件（app 内形态——input 藏在本组件里）。 */
  onFiles: (files: File[]) => void;
  /** 系统文件选择器选中非图片附件（2026-10-25 collector_3f7a574b 团队协作
   *  传文件）：插成 markdown 链接，上传失败由 outbox 兜底。 */
  onAttachmentFiles: (files: File[]) => void;
}) {
  const { t } = useT();
  // 只在确认时插入一次纯文本，听写时不碰原稿、选区或撤销栈。
  const insert = (text: string) => {
    if (!editor || editor.isDestroyed) return;
    editor.chain().focus().command(({ tr }) => {
      tr.insertText(text);
      return true;
    }).run();
  };
  const voice = useMobileVoice(voiceScope);
  useEffect(() => {
    voiceDismiss.current = voice.state ? voice.dismiss : null;
    return () => { voiceDismiss.current = null; };
  }, [voiceDismiss, voice.state, voice.dismiss]);
  const voiceBar = useExitKeep(!!voice.state, 160);
  // 正文存在有效 @（成员/team/agent——@自己/无效不算）→ 保存按钮变「发送」
  //（2026-10-28 @ 即发送；doc 变化即重算，与高亮装饰同名单源）
  const sendIntent = useEditorState({
    editor,
    selector: ({ editor: e }) => (e && !e.isDestroyed && e.view ? hasMentionIntent(getMd(e)) : false),
  });
  /** 系统图片选择器（移动端）：隐藏 input，图片按钮触发 click 唤起。 */
  const fileRef = useRef<HTMLInputElement>(null);
  /** 系统文件选择器（不限类型）：附件按钮触发。 */
  const attRef = useRef<HTMLInputElement>(null);
  // 右侧还有更多按钮的渐变提示（2026-10-20 用户需求「营造出这一栏可以
  // 滚动、右侧有更多图标的感觉」）：横向滚动区右缘叠一段向背景色渐隐的
  // 遮罩——溢出没滚到底才显示（滚到底/放得下 = 没有更多，不误导）。
  // 按钮数固定，溢出态只在旋转/resize 变，除 onScroll 外补一拍初始检测
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [moreRight, setMoreRight] = useState(false);
  const checkMore = () => {
    const el = scrollerRef.current;
    if (!el) return;
    setMoreRight(el.scrollWidth - el.clientWidth - el.scrollLeft > 4);
  };
  useEffect(() => {
    checkMore();
    window.addEventListener("resize", checkMore);
    return () => window.removeEventListener("resize", checkMore);
  }, []);
  // 保存按钮长按（2026-10-06 ffffe785）：按住 500ms 即保存并连记（不等的
  // 原因：松手才触发会有「长按失败了？」的不确定感）；位移 >10px 取消；
  // 触发后吞掉松手 click（与卡片长按归类同款手势契约）
  const lpTimer = useRef<number>(undefined);
  const lpFired = useRef(false);
  const lpXY = useRef<[number, number]>([0, 0]);
  const lpClear = () => window.clearTimeout(lpTimer.current);
  useEffect(() => lpClear, []); // 卸载兜底
  // （表情面板已移除 2026-10-24 collector_e25f6141——组件归档在
  //  emoji-picker.tsx，将来要用重新接：QuickBtn + span onPointerDown
  //  preventDefault + 连点连插网格，见 git 历史）
  const saveTouchStart = (e: React.TouchEvent) => {
    lpFired.current = false;
    lpXY.current = [e.touches[0].clientX, e.touches[0].clientY];
    lpClear();
    lpTimer.current = window.setTimeout(() => {
      lpFired.current = true;
      try {
        navigator.vibrate?.(12); // 触觉确认（best-effort）
      } catch {}
      onSubmit(true);
    }, 500);
  };
  const saveTouchMove = (e: React.TouchEvent) => {
    if (lpFired.current) return;
    const [sx, sy] = lpXY.current;
    if (Math.hypot(e.touches[0].clientX - sx, e.touches[0].clientY - sy) > 10)
      lpClear();
  };
  // 打开淡入（2026-10-24 collector_27e01299 用户实锤「点 FAB 后底部看到快捷
  // 操作栏残影，键盘把它推上来才没」）：sheet 打开动画窗内工具栏已在底部
  // 全渲染，键盘弹起顶上来前的 ~200ms 是残影窗——淡入 180ms 盖住它（打字
  // 与点击不受影响，只是视觉渐显）
  const [shown, setShown] = useState(true);
  useEffect(() => {
    if (!openKey) return;
    setShown(false);
    const t = window.setTimeout(() => setShown(true), 180);
    return () => window.clearTimeout(t);
  }, [openKey]);
  return (
    // 列容器（2026-10-21）：表情面板展开时在按钮行下方多一格——收起时
    // 只剩一行子元素，版式与原先一致
    <div className={cn("flex flex-col gap-1 px-1 transition-opacity duration-150", shown ? "opacity-100" : "opacity-0")}>
      {/* 系统图片选择器（hidden input，「图片」按钮触发 click） */}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) onFiles(files);
          // change 触发但 files 空（正常取消选择器不会派 change）= 选择器
          // 返回被系统层吞了——留痕，防「点了没反应」零线索（collector_123f441d）
          else logDiag("img-pick", "选择器 change 触发但文件列表为空");
          e.target.value = ""; // 同文件可重复选
        }}
      />
      {/* 系统文件选择器（hidden input，「附件」按钮触发）：不设 accept——
          团队协作要传 pdf/zip/docx 等任意类型 */}
      <input
        ref={attRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) onAttachmentFiles(files);
          e.target.value = ""; // 同文件可重复选
        }}
      />
      {/* 按钮行（原工具栏主体）：格式区滚动 + 图片/保存固定右侧。表情面板
          展开时在行下方（见文件尾） */}
      {/* 格式按钮区：横向滚动（2026-10-20 用户需求——按钮多了放不下，图片/
          保存固定右侧不滚）；[&>button]:shrink-0 必须——flex 默认 shrink 会
          把按钮压扁变形而不是溢出成可滚；-mx-1 px-1 / -my-1 py-1 负 margin
          抵消 padding，内容对齐不变、给按钮 focus ring 留裁剪余量
          （TaskZones 列内滚动同款）。
          顺序（2026-10-20 用户定案）：H1/加粗排到后边——标题、加粗是
          低频排版动作，前边留给高频的标签/列表/引号；代码块之后依次
          标题、加粗收尾 */}
      {voiceBar.visible && (
        <div data-voice-phase={voice.state?.phase} className={voiceBar.leaving ? "voice-leave" : "animate-section-in"}>
          <VoiceRecorder voice={voice} compact onConfirm={({ text }) => {
            insert(text);
            voice.cancel();
          }} />
        </div>
      )}
      <div className={cn("flex items-center gap-1", voiceBar.visible && "hidden")}>
      <div className="relative min-w-0 flex-1">
        <div
          ref={scrollerRef}
          onScroll={checkMore}
          className="-mx-1 -my-1 flex items-center gap-1 overflow-x-auto px-1 py-1 [&>button]:shrink-0 [scrollbar-width:none]"
        >
          <QuickBtn
            icon={Hash}
            label={t("ed.toolbar.tag")}
            // 必须用 tr.insertText 纯文本插入：insertContent("#") 会被
            // tiptap-markdown 按 markdown 解析成空标题——已有标题时触发
            // SingleHeading 的「只支持一个标题块」toast（真机反馈的 bug）
            onClick={() =>
              editor?.chain().focus().command(({ tr, state }) => {
                tr.insertText("#", state.selection.from, state.selection.to);
                return true;
              }).run()
            }
          />
          <QuickBtn
            icon={List}
            label={t("ed.toolbar.bullet")}
            active={btn.bullet}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
          />
          <QuickBtn
            icon={ListOrdered}
            label={t("ed.toolbar.ordered")}
            active={btn.ordered}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          />
          {/* 引号快捷插入（2026-10-20 用户需求）：中文引号打字要切
              符号页太费劲——一键插一对 “”，光标落中间接着打字；有选区则包裹
              （“选中”）。与 # 按钮同款 tr.insertText 纯文本（引号非 markdown
              语法字符，但保持同链路零解析） */}
          <QuickBtn
            icon={Quote}
            label={t("ed.toolbar.quote")}
            onClick={() =>
              editor?.chain().focus().command(({ tr, state }) => {
                const { from, to, empty } = state.selection;
                if (empty) {
                  tr.insertText("“”", from, to);
                  tr.setSelection(TextSelection.create(tr.doc, from + 1));
                } else {
                  tr.insertText("“", from, from);
                  tr.insertText("”", to + 1, to + 1);
                  tr.setSelection(TextSelection.create(tr.doc, from + 1, to + 1));
                }
                return true;
              }).run()
            }
          />
          {/* 分类（2026-10-21 collector_9a496441；2026-10-24 三换图标——
              斜杠→FolderClosed→SlashPlus 组合，collector_bf8f946a 用户定案
              「斜杠和加号的组合图标」：短按/长按两个动作都在图标上）。点击插
              `/`（归类已有分类）、长按 500ms 插 `+`（声明新分类）；插入与
              空白边界补空格见 insertToken。
              带本 onLongPress 的 QuickBtn 完全自管触摸（touchstart 层
              preventDefault 阻断系统长按链，键盘全程纹丝不动——
              collector_859624f2，机制见 quick-sheet-utils）：两回调里的
              chain().focus() 保留——编辑器已聚焦时 no-op，键盘万一被收起
              过仍是兜底拉起路径 */}
          <QuickBtn
            icon={SlashPlus}
            label={t("ed.toolbar.category")}
            onClick={() => insertToken(editor, "/")}
            onLongPress={() => insertToken(editor, "+")}
          />
          {/* @（2026-10-28 collector_d563a994 用户需求「斜杠右侧加一个 @，
              快速插入 @」）：一键进 @ 提示——插入后 plugin state 对 docChanged
              事务重算 active，空前缀（刚敲 @）即唤起 MentionSuggestBar；
              输完名字保存按钮自动变「发送」（hasMentionIntent 同名单源） */}
          <QuickBtn
            icon={AtSign}
            label={t("ed.toolbar.mention")}
            onClick={() => insertToken(editor, "@")}
          />
          {/* 右箭头＝插 `>`（2026-11-06 collector_3b586064 用户定案「去掉 @ 后
              的沙漏图标，右箭头只输入右箭头不要加空格」——沙漏（2026-11-02
              `>稍后/>30m` 延后，**2026-11-21 起 `>` 退役**：`>`/`》` 是公共
              收集箱推送前缀，定时任务改用 `~HH:MM`）与引用块按钮（2026-10-26）
              合一到此）：纯文本插 `>` 不带尾空格；后续手动敲空格走 input
              rule 仍能成引用块（规则匹配的是块内既有文本，按钮插的 `>` 算数
              ——原「字面 `> ` 出不了引用」的坑只在两字符一并按钮插入时成立）。
              空白边界补前缀空格见 insertToken */}
          <QuickBtn
            icon={ChevronRight}
            label={t("ed.toolbar.gt")}
            onClick={() => insertToken(editor, ">")}
          />
          {/* （表情按钮已移除 2026-10-24 collector_e25f6141「移除快捷输入栏
              里边的表情，归档移除」——emoji-picker.tsx 文件留档将来可重接） */}
          {/* 代码双动作（2026-10-28 collector_d563a994 用户需求「点击插入
              行内代码块，长按插入代码块」）：行内 code 是高频动作给点击，
              fence 代码块低频让给长按——与分类按钮短按 /、长按 + 同款手势
              契约（带 onLongPress 完全自管触摸，机制同上）。active 覆盖两种
              形态（btn.code 由调用方合成） */}
          <QuickBtn
            icon={Code2}
            label={t("ed.toolbar.code")}
            active={btn.code}
            onClick={() => editor?.chain().focus().toggleCode().run()}
            onLongPress={() => editor?.chain().focus().toggleCodeBlock().run()}
          />
          <QuickBtn
            icon={Heading1}
            label={t("ed.toolbar.heading")}
            active={btn.h1}
            onClick={() => editor?.chain().focus().toggleHeading({ level: 1 }).run()}
          />
          <QuickBtn
            icon={Bold}
            label={t("ed.toolbar.bold")}
            active={btn.bold}
            onClick={() => editor?.chain().focus().toggleBold().run()}
          />
          {/* 附件（2026-10-25 collector_3f7a574b 用户需求「编辑 sheet 的快捷
              操作栏也要支持传文件，团队协作要用」）：不限类型的系统文件选择
              器，选中即插 markdown 链接（文件名），上传失败照旧 outbox 兜底。
              放滚动区末尾（2026-10-25 collector_5bfcb3ae 用户反馈「它不是
              那么重要，左滑可见」）——首版固定在图片按钮右侧显眼位被撤回，
              低频动作排最后，右缘渐隐遮罩 + 溢出检测（checkMore）自动适配 */}
          <QuickBtn
            icon={Paperclip}
            label={t("ed.toolbar.attachment")}
            onClick={() => attRef.current?.click()}
          />
        </div>
        {/* 右缘渐隐到面板背景（bg-popover）——内容淡出感 = 还有更多在右边；
            pointer-events-none 不挡按钮点击。
            贴着滚动容器自己的右缘（2026-10-21 用户实锤「没有紧贴滚动容器
            右侧，有间隙，透过可以看到底部的图标」）：滚动容器 -mx-1 px-1
            右向外扩了 4px，遮罩 -right-1 同步外扩贴住——挂父容器 right-0
            会内缩 4px，滚出的图标从缝里露出来。
            ⚠️ 只外扩 x 不外扩 y（2026-11-22 collector_deb0c827 用户实锤
            「右缘界影还覆盖到输入框底部」）：此前 -inset-y-1 上下各溢出
            4px，上沿越过工具栏顶、直接盖到上方编辑器（输入框）底部——
            y 方向对齐包层（inset-y-0 = 按钮行高）即可，按钮本体温不出
            上下 padding 缝（QuickBtn 无外扩 ring，-my-1 的余量无人消费） */}
        {moreRight && (
          <div className="pointer-events-none absolute inset-y-0 -right-1 w-9 bg-gradient-to-r from-transparent to-popover" />
        )}
      </div>
      {!overlay && navigator.mediaDevices && <QuickBtn icon={Mic} label={t("vo.dictate")} className="recorder-accent shrink-0 rounded-full! bg-current/[0.08] [&>svg]:size-[18px]" onClick={voice.start} />}
      {/* 图片：有待插入截图（悬浮球检测到系统截图）→ 绿色扩散波纹点提示
          （2026-10-05 用户定案效果：「逐渐扩散的那种闪烁效果，绿色」——
          animate-pulse 呼吸太弱被报「不闪」），点击直接插入（延迟 10s 上传
          给反悔留窗）；浮层 toggle 自建选图网格（展开收键盘，展开态图标换
          成 X——再点即收，2026-09-27 用户定案去掉「选择图片」标题行与右上
          角 ✕）；app 内照旧唤起系统选择器。选图/插完后 focus 回编辑器——
          file input 的 click 会抢焦点把已弹的 IME 收掉（真机反馈） */}
      <QuickBtn
        icon={overlay && showPicker ? X : ImagePlus}
        label={overlay && showPicker ? t("ed.toolbar.collapse") : t("ed.toolbar.image")}
        active={showPicker}
        ping={hasPendingShot}
        className={hasPendingShot ? "text-primary" : undefined}
        onClick={() => {
          if (hasPendingShot) {
            onInsertScreenshot();
            return;
          }
          if (overlay) {
            onTogglePicker();
            return;
          }
          fileRef.current?.click();
        }}
      />
      {/* 保存：快捷输入栏右侧 primary 按钮（移动端无键位预设的主保存入口）。
          长按 = 本次连续记录（保存后不关面板接着记） */}
      <Button
        type="button"
        size="sm"
        title={t("ed.quick.saveLongPress")}
        onTouchStart={saveTouchStart}
        onTouchMove={saveTouchMove}
        onTouchEnd={lpClear}
        onTouchCancel={lpClear}
        onClick={() => {
          if (lpFired.current) {
            lpFired.current = false;
            return; // 长按已保存过：吞掉松手 click
          }
          onSubmit();
        }}
        className="ml-auto h-9 rounded-xl px-4"
      >
        {saved ? (
          <>
            <Check className="size-3.5" />
            {t("ed.quick.saved")}
          </>
        ) : direct ? t("run.sendProject") : sendIntent ? (
          /* 有效 @ 在正文 → 保存即发送（2026-10-28 @ 即发送；与高亮集同源） */
          t("common.send")
        ) : (
          t("common.save")
        )}
      </Button>
      </div>
    </div>
  );
}
