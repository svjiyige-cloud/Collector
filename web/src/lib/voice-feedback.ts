// ─── 语音快录反馈音（2026-10-07 用户需求「松手的时候加点音效」）───
// Web Audio 合成短促上行双音（零音频资源文件），best-effort：任何环境异常
// 静默（音效是增强不是功能）。⚠️ WebView autoplay policy：AudioContext 要
// 在手势链内预热（primeVoiceAudio——touchend 的 finishVoice 有 await，等
// 尾包回来手势激活窗口可能已过），prime 后同一 ctx 复用随便播。
// ⚠️ macOS 音频会话泄漏（2026-10-14 桌面实锤）：AudioContext 只要 running，
// WKWebView 就持续持有 coreaudiod 的 audio-out 硬件流——振荡器播完完全无声
// 也挂着（pmset 断言 BuiltInSpeakerDevice + coreaudiod 375 wakeup/s 耗电、
// 阻止 idle sleep）。ctx 必须空闲即 suspend 释放（见 armSettle），下次手势
// 链内 prime/play 的 resume 照常出声。
let ctx: AudioContext | null = null;
let settleTimer: ReturnType<typeof setTimeout> | null = null;

/** 播放/预热后 5s 无新音频 → suspend。窗口宽度 > prime→尾包→play 的
 *  异步跨度（ASR 连接超时 3.5s），不误伤延迟的完成音；suspend 不需要
 *  手势（resume 才需要）。 */
const armSettle = () => {
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    settleTimer = null;
    try {
      if (ctx && ctx.state === "running") void ctx.suspend().catch(() => {});
    } catch {}
  }, 5000);
};

const getCtx = (): AudioContext | null => {
  try {
    if (!ctx) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    return ctx;
  } catch {
    return null;
  }
};

/** 手势链内预热（create + resume）——Android WebView 默认要求用户手势才能
 *  出声，先在 touchend/keyup 同步段调它，异步完成后再 playVoiceDone。 */
export function primeVoiceAudio() {
  const c = getCtx();
  if (c && c.state === "suspended") void c.resume().catch(() => {});
  armSettle(); // prime 可能不跟着 play（长按后取消）——也要挂起归零
}

/** 完成「叮」：A5 → D6 上行双 sine，总长 ~250ms，音量克制。 */
export function playVoiceDone() {
  const c = getCtx();
  if (!c) return;
  try {
    if (c.state === "suspended") void c.resume().catch(() => {});
    const t = c.currentTime;
    const note = (freq: number, at: number, dur: number) => {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + at);
      gain.gain.exponentialRampToValueAtTime(0.16, t + at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + at + dur);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(t + at);
      osc.stop(t + at + dur + 0.03);
    };
    note(880, 0, 0.1); // A5
    note(1174.66, 0.08, 0.17); // D6
    armSettle(); // 双音 ~280ms 后空闲即 suspend（音效路径必经，防泄漏）
  } catch {
    // best-effort
  }
}

// ─── 条目保存提示音（2026-10-07 用户需求「创建条目时允许播放铃声，设置
//     可开启；且要早——语音保存的叮音原先在 transact 后才响，被感知为
//     延迟」）：新建保存成功即响，且**先响后写**（transact 入队本地必成，
//     先响把确认感提前到点击瞬间）。开关 `saveSound`（useSetting 云端，
//     默认开）——镜像读 + 布尔防御。───
export const SAVE_SOUND_DEFAULT = true;
export function saveSoundEnabled(): boolean {
  try {
    const raw = localStorage.getItem("collector:setting:saveSound");
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return typeof v === "boolean" ? v : SAVE_SOUND_DEFAULT;
  } catch {
    return SAVE_SOUND_DEFAULT;
  }
}

/** 保存成功提示音入口（gate 开关 + prime 兜底 resume）。 */
export function playSavedChime() {
  if (!saveSoundEnabled()) return;
  playVoiceDone();
}

/** 通知「叮叮」三连上行（2026-11-07 collector_c29dfba2「Mac 收到通知没声音」
 *  补声）：桌面 tauri 通知插件的 sound 参数仅 mobile 生效，macOS 系统通知
 *  默认无声——app 在场（WebView 活着）时 JS 补一声，比保存双音（A5→D6）
 *  更醒目（E6→A6→E7 三连）。autoplay policy 下 resume 需历史手势——通知
 *  到达通常在用户用过 app 之后（会话内有手势），best-effort 出声。 */
export function playNotifyDing() {
  const c = getCtx();
  if (!c) return;
  try {
    if (c.state === "suspended") void c.resume().catch(() => {});
    const t = c.currentTime;
    const note = (freq: number, at: number, dur: number, vol = 0.14) => {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t + at);
      gain.gain.exponentialRampToValueAtTime(vol, t + at + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + at + dur);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(t + at);
      osc.stop(t + at + dur + 0.03);
    };
    note(1318.51, 0, 0.1); // E6
    note(1760, 0.09, 0.1); // A6
    note(2637.02, 0.18, 0.16); // E7
    armSettle();
  } catch {
    // best-effort
  }
}

// ─── 长按启动长震（2026-10-08 终态 + 当日追加「逐渐衰减」）───
// 原生桥优先（MainActivity 的 window.__collectorVib）：VibrationEffect
// .createWaveform 振幅数组 255→35 渐减 = 真渐变「嗡——」收尾——WebView 的
// navigator.vibrate 无振幅 API 做不了。桥不可达（web / 桌面 / 旧包）回退
// navigator.vibrate 单段长震（无振幅设备同款体感）。取消/完成 = hapticStop
// 截断——原生发起的震动 navigator.vibrate(0) 管不到，桥与 vibrate 双停。
declare global {
  interface Window {
    __collectorVib?: { fade(ms: number): void; cancel(): void };
  }
}

/** 渐减长震（长按 FAB 启动语音的触觉反馈）。 */
export function hapticRamp(ms = 500) {
  try {
    if (window.__collectorVib) {
      window.__collectorVib.fade(ms);
      return;
    }
  } catch {}
  try {
    navigator.vibrate?.(ms);
  } catch {}
}

/** 截断当前震动（取消语音 / 完成保存时立即停）。 */
export function hapticStop() {
  try {
    window.__collectorVib?.cancel();
  } catch {}
  try {
    navigator.vibrate?.(0); // 0 = 立即停（vibrate 路径的兜底）
  } catch {}
}
