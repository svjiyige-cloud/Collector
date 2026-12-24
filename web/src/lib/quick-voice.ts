import { tCurrent } from "@unified-service/i18n";
// ─── 桌面 quick 语音 push-to-talk 信号链（2026-10-07 用户需求「按 ⌥Space
//     唤起时左手一直按住 Option 不松开 = 实时转写，松开 Option 完成」；
//     2026-10-08 从 quick-capture 抽出——行数守卫）───
// 快捷键触发（Rust global-shortcut）→ quick show + focus（两路都调
// armVoiceProbe 武装探测窗）→ 按住键手势判定 → startAsr 转写全量文本逐帧
// setContent 进编辑器（JSON 内容对象——字符串会被 tiptap-markdown 劫持）→ 松开键
// finish 最终全文落编辑器 + 光标置尾，保存链复用（⌘⏎ source=quick-pc 零
// 改动）。blur 兜底收尾；失败静默降级（WKWebView 麦权限 TCC 拒绝等）——
// 不阻断打字路径。
//
// 双链手势（2026-10-08 用户四轮定案：设置二选一「按住 Option 说话」/
// 「按住 Space 说话」，settings quickVoiceKey 默认 option）：
//   A 链（option 模式）：松 Space 后 Option **持续按住 ≥250ms** 开始 → 松
//        Option 结束。A 链同款意图门槛（2026-10-27 collector_e5d166d1：
//        零门槛时正常按 ⌥Space 唤起的自然松手顺序「先松 Space 后松
//        Option」即误亮绿波——两键间隔常仅几十 ms，持续按住才明显是想说
//        话；真按住的用户无感，绿波亮起本就晚于松手时刻）
//   B 链（space 模式）：松 Option 后 Space 持续 repeat 到达开始 → 松
//        Space 结束。B 链防误触（点按 ⌥Space 自然松手时 Option 先松、
//        Space 泄漏 1-2 个 repeat）= 松 Option 250ms 后仍在 repeat 才算
//        意图——真按住的用户无感（repeat 每 30-80ms 一个源源不断）
// 两链的结束键天然互斥（开始形态决定了哪个键还按着），结束判定不分模式。
// 探测窗 3s（旧 1.2s 实锤太短：「唤起后过了一会儿才松 Space」直接不激活）。
//
// Space 输入语义（2026-10-08 用户定案）：识别前**不阻止**默认输入（正常
// 打字零延迟）；识别成立即回收长按已输入的空格串（只删光标前紧邻连续空
// 格，不碰文档别处）；聆听中阻止后续 Space 输入（说话期不进空格）；空转
// 写 finish 兜底再清一次（ASR 连接期间 repeat 可能还在进）。
import { useEffect, useRef, useState, type RefObject } from "react";
import type { Editor } from "@tiptap/react";
import { toast } from "sonner";
import { startAsr, type AsrHandle } from "@/lib/asr";
import { logDiag } from "@/lib/diag";
import { playVoiceDone, primeVoiceAudio } from "@/lib/voice-feedback";
import { normalizeSpokenMentions } from "@/lib/voice-mention";
import { useSetting } from "@/lib/settings";

export function useQuickVoice(
  editorRef: RefObject<Editor | null>,
  enabled = true,
) {
  const [phase, setPhase] = useState<"starting" | "listening" | "finishing" | null>(null);
  const [voiceKey] = useSetting<"option" | "space">("quickVoiceKey", "option");
  const voiceKeyRef = useRef<"option" | "space">("option");
  voiceKeyRef.current = voiceKey;
  const voiceRef = useRef<{ session: AsrHandle; finishing: boolean } | null>(null);
  const probeUntilRef = useRef(0);
  const altReleasedAtRef = useRef(0);
  const lastVoiceTextRef = useRef("");
  // A 链候选 timer（键盘事件链侧的「Option 持续按住 250ms」判定——modifier
  // 无 repeat 事件，用「250ms 内没等到 keyup Alt = 还按着」反证；期间 keyup
  // Alt 到达即取消。轮询链侧对应 optionHoldSince 局部变量，两链独立判定、
  // startQuickVoice 幂等门兜底）
  const optionHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ── 转写打字机释放（2026-10-08 用户三轮「光标跟随还是延迟，能明显感
  //     觉到」的观感根治）：ASR 增量帧一坨 0.3-1s 才到，整坨上屏 = 文字与
  //     光标一卡一卡跳；差量入队恒速流出（40ms/字 + 积压自适应加速），文字
  //     逐字流入光标逐字跟随 = 连续打字感。setInterval 不依赖窗口焦点
  //     （quick 失焦半透明期转写照跑；rAF 失焦即停会冻结）。───
  const dripRef = useRef<{ queue: string; timer?: ReturnType<typeof setInterval> } | null>(null);
  const appendText = (add: string) => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed || !add) return;
    // ⚠️ position 必须是**最后 textblock 内部**的末尾：doc.content.size 是
    // 块外边界，text 插在那会被 ProMirror Fitter 自动包新段落 = 转写每帧
    // 换一行（2026-10-08 真机实锤，差量各成一坨段）。末节点非 textblock
    // （图片等）时保持块外边界——Fitter 包新段恰好是想要的。
    const last = ed.state.doc.lastChild;
    const pos = last?.isTextblock ? ed.state.doc.content.size - 1 : ed.state.doc.content.size;
    ed.view.dispatch(ed.state.tr.insertText(add, pos));
  };
  /** 队列余量立即全部落盘 + 停表（finish 收尾/全量替换前必须清，防旧字符插脏）。 */
  const flushDrip = () => {
    const d = dripRef.current;
    if (!d) return;
    if (d.timer) clearInterval(d.timer);
    if (d.queue) appendText(d.queue);
    dripRef.current = null;
  };
  const drip = (add: string) => {
    if (!dripRef.current) {
      const d: { queue: string; timer?: ReturnType<typeof setInterval> } = { queue: "" };
      dripRef.current = d;
      d.timer = setInterval(() => {
        const cur = dripRef.current;
        if (!cur) return;
        // 130ms/字（≈7.7 字/s > 说话语速 4-5 字/s，匀速不积压）——2026-10-08
        // 用户实测认证的节奏区间：40ms 突发式（ASR 一坨 3-5 字瞬间流完再停
        // 顿）观感是「文本先到、光标慢半拍跟过来」，130ms 匀速 = 文字与光标
        // 同步逐字流动无延迟感；且音频管线活跃期主线程 timer 有漂移，长间隔
        // 的相对漂移远比 40ms 均匀。队列 >10 字按 1/10 加速追积压（网络慢补帧）
        const n = Math.max(1, Math.floor(cur.queue.length / 10));
        appendText(cur.queue.slice(0, n));
        cur.queue = cur.queue.slice(n);
        if (!cur.queue) flushDrip();
      }, 130);
    }
    dripRef.current.queue += add;
  };

  const voiceToEditor = (raw: string) => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed || !raw) return;
    // 口述 @ 归一（2026-10-28 collector_cd06a0c2）：说「发送给 edan」→
    // 「@edan」，交给保存链的 resolveMentions 发送（用户可先看到高亮）。
    // 每帧都过（名单外不转，未说完的前缀自然不改），lastVoiceTextRef 存
    // 归一后文本——归一改变了前缀时走全量分支重排。
    const text = normalizeSpokenMentions(raw);
    // 增量优先：ASR 每帧推全量但通常只在尾部增长——前缀一致时只把差量
    // 入打字机队列（ProMirror 增量事务零整块重渲染 + 光标逐字跟随）。
    const prev = lastVoiceTextRef.current;
    lastVoiceTextRef.current = text;
    if (text === prev) {
      flushDrip(); // 收尾帧与上帧同文：把队列流完（相等短路曾把未流完的尾巴吞掉）
      return;
    }
    if (prev && text.startsWith(prev)) {
      const add = text.slice(prev.length);
      // 差量含 \n 不走增量（insertText 不建段落，字面 \n 会渲染异常）——
      // 落到下面的全量分支按段落重排
      if (!add.includes("\n")) {
        drip(add);
        return;
      }
    }
    // 全量分支（首帧/识别修正了前文）：先清打字机队列（旧字符插进新文档
    // = 脏字）。⚠️ setContent 传字符串会被 tiptap-markdown 劫持走 markdown
    // 解析，<p> 包装被 markdown-it 当字面文本插出（真机实锤「转写带 <p> 标
    // 签」）——传 JSON 内容对象直达 ProMirror，文本即文本零解析；置尾让光
    // 标跟随最新文本。
    flushDrip();
    const paras = text
      .split(/\n+/)
      .map((p) => (p ? { type: "paragraph", content: [{ type: "text", text: p }] } : { type: "paragraph" }));
    ed.commands.setContent({ type: "doc", content: paras }, { emitUpdate: true });
    ed.commands.setTextSelection(ed.state.doc.content.size);
  };
  // ── 物理键轮询链（2026-10-08 桌面实锤「键盘事件链从未工作」的根治）───
  // 全局快捷键（Carbon hotkey）消费 ⌥Space 的 keydown、keyup 派发时窗口
  // 焦点未必已切到 quick——WebView 键盘事件在真机上等不到。Rust 的
  // modifier_state（CGEventSourceKeyState）直接查硬件状态：不依赖焦点、
  // 不被拦截。唤起即启动 60ms 轮询（armed 判手势 → listening 判松开），
  // 键盘事件链保留作 web/dev 与兜底双保险。
  const pollRunRef = useRef(0);
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const startKeyPolling = async () => {
    if (!("__TAURI_INTERNALS__" in globalThis)) return; // web/dev：键盘事件链
    const myRun = ++pollRunRef.current;
    let spaceHoldSince = 0;
    let optionHoldSince = 0;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      while (myRun === pollRunRef.current) {
        const st = (await invoke("modifier_state")) as { option: boolean; space: boolean } | null;
        if (!st) return;
        if (voiceRef.current) {
          // 聆听中：结束 = 模式的按住键松开
          const released = voiceKeyRef.current === "option" ? !st.option : !st.space;
          if (released) {
            void finishQuickVoice();
            return;
          }
        } else if (Date.now() < probeUntilRef.current) {
          if (!st.option && !st.space) return; // 普通唤起：全松，停
          if (voiceKeyRef.current === "option" && st.option && !st.space) {
            // Option 按着 Space 已松——持续 250ms 才算语音意图（正常唤起松
            // 手两键间隔几十 ms 会落空，见头部 A 链注释；到点转聆听探测）
            if (!optionHoldSince) optionHoldSince = Date.now();
            else if (Date.now() - optionHoldSince > 250) startQuickVoice();
          } else if (voiceKeyRef.current === "space" && !st.option && st.space) {
            // Option 已松 Space 按着——持续 250ms 才算意图（防点按松手泄漏）
            if (!spaceHoldSince) spaceHoldSince = Date.now();
            else if (Date.now() - spaceHoldSince > 250) startQuickVoice();
          } else {
            spaceHoldSince = 0;
            optionHoldSince = 0;
          }
        } else return; // 探测窗过
        await sleep(60);
      }
    } catch {
      /* invoke 失败（非 macOS 桌面等）——键盘事件链兜底 */
    }
  };
  /** 武装语音探测窗（quick-show 事件 + window focus 两路都调）。 */
  const armVoiceProbe = () => {
    probeUntilRef.current = Date.now() + 3000;
    void startKeyPolling();
  };
  /** 清掉长按 Space 期间已输入的空格串：只删**光标前紧邻**的连续空格
   *  （长按输入必然贴着光标），不碰文档别处的空格（缩进代码/正文间隔
   *  安全）。startQuickVoice 与 finish 的空文本分支各清一次。 */
  const clearTrailingSpaces = () => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed) return;
    try {
      const { from } = ed.state.selection;
      const $p = ed.state.doc.resolve(from);
      let start = from;
      while (start > $p.before() + 1) {
        const ch = ed.state.doc.textBetween(start - 1, start);
        if (ch !== " " && ch !== " ") break;
        start--;
      }
      if (start < from) ed.chain().deleteRange({ from: start, to: from }).run();
    } catch {
      /* 光标不在 text 位置（空文档/块边界）——无事可清 */
    }
  };
  const startQuickVoice = () => {
    if (voiceRef.current) return;
    flushDrip(); // 上轮打字机残留清空（异常路径未 flush 时不带脏队列进新一轮）
    setPhase("starting");
    lastVoiceTextRef.current = ""; // 增量基线复位（新一轮转写从首帧起）
    altReleasedAtRef.current = 0; // B 链候选态清零（下次唤起重新探测）
    // 延后一拍清空格：触发判定的这个 keydown 的默认插入发生在 JS handlers
    // 之后（同步清会被最后一个空格追上）
    setTimeout(() => {
      if (voiceRef.current) clearTrailingSpaces();
    }, 0);
    const session = startAsr({
      onReady: () => setPhase("listening"),
      onText: voiceToEditor,
      onError: error => {
        flushDrip();
        voiceRef.current = null;
        probeUntilRef.current = 0;
        setPhase(null);
        logDiag("asr-voice", `语音失败: ${error.message}`);
        toast.error(error.message || tCurrent("ui.voiceOffline"));
      },
    });
    voiceRef.current = { session, finishing: false };
  };
  /** A 链候选开始等待（option 模式）：keyup Space 时 Option 还按着——250ms
   *  内 Option 未松才算语音意图，到点仍按住则进入聆听（探测窗/幂等 gate
   *  双查，ASR 失败风暴防线不受影响）。 */
  const armOptionHold = () => {
    if (optionHoldTimerRef.current) return; // 已在候选中
    optionHoldTimerRef.current = setTimeout(() => {
      optionHoldTimerRef.current = null;
      if (!voiceRef.current && Date.now() < probeUntilRef.current) startQuickVoice();
    }, 250);
  };
  /** A 链候选取消：候选期内松 Option = 正常唤起的自然松手，意图不成立。 */
  const cancelOptionHold = () => {
    if (optionHoldTimerRef.current) {
      clearTimeout(optionHoldTimerRef.current);
      optionHoldTimerRef.current = null;
    }
  };
  const finishQuickVoice = async () => {
    const v = voiceRef.current;
    if (!v || v.finishing) return;
    v.finishing = true;
    probeUntilRef.current = 0;
    setPhase("finishing");
    primeVoiceAudio();
    const text = await v.session.finish();
    if (voiceRef.current !== v) return;
    voiceRef.current = null;
    setPhase(null);
    flushDrip();
    if (text.trim()) playVoiceDone();
    else clearTrailingSpaces();
    editorRef.current?.commands.focus("end");
  };
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.type === "keydown") {
        // 聆听中阻止 Space 继续输入（说话期不再进空格；识别前不阻止）
        if (voiceRef.current && e.key === " ") {
          e.preventDefault();
          return;
        }
        // keydown 只服务 B 链触发（space 模式：Option 已松 + Space 持续按
        // 住）；其余 keydown 一律短路——Option 按住期间 repeat 的 keydown
        // Alt 绝不能落进 finish（keyup Alt 才是「松开」信号）
        if (
          voiceKeyRef.current === "space" &&
          e.key === " " &&
          e.repeat &&
          !voiceRef.current &&
          altReleasedAtRef.current > 0 &&
          Date.now() - altReleasedAtRef.current > 250 &&
          Date.now() < probeUntilRef.current
        ) {
          startQuickVoice();
        }
        return;
      }
      if (e.key === "Alt") {
        // A 链结束 = 松 Option（仅 option 模式——space 模式 Option 早就松了，
        // 迟到的 keyup Alt 不能误关）
        if (voiceRef.current && voiceKeyRef.current === "option") void finishQuickVoice();
        else if (voiceKeyRef.current === "option") cancelOptionHold(); // 候选期内松手 = 正常唤起，意图不成立
        else if (voiceKeyRef.current === "space" && Date.now() < probeUntilRef.current)
          altReleasedAtRef.current = Date.now(); // B 链候选：Option 松了，等 Space repeat 确认
      } else if (e.key === " ") {
        // B 链结束 = 松 Space（仅 space 模式——option 模式开始那拍恰有 keyup
        // Space 到达，轮询链刚 start 会被它误关，双链打架实锤）
        if (voiceRef.current && voiceKeyRef.current === "space") void finishQuickVoice();
        else if (voiceKeyRef.current === "option" && e.altKey && Date.now() < probeUntilRef.current)
          armOptionHold(); // A 链候选（option 模式）：250ms 内 Option 未松才开始
      }
    };
    const onBlur = () => {
      if (voiceRef.current) void finishQuickVoice(); // 窗口失焦兜底收尾（保留已转写）
      cancelOptionHold(); // 失焦即无语音意图，候选作废（防 250ms 后凭空亮绿波）
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      pollRunRef.current++;
      voiceRef.current?.session.abort();
      voiceRef.current = null;
      if (dripRef.current?.timer) clearInterval(dripRef.current.timer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlur);
      cancelOptionHold();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  return { listening: !!phase, phase, armVoiceProbe };
}
