import { tCurrent } from "@unified-service/i18n";
// ─── 豆包流式语音识别客户端（2026-10-07 用户拍板「先接豆包 streaming，
//    先不要 LLM 整理」——转写原文直接进快录，无 LLM 后处理）───
// 豆包 SAUC bigmodel 二进制协议（WebSocket frame payload，整数大端）：
//   [4B header][4B size][payload]
//   header = version(1)<<4|hdrSize(1), type<<4|flags, serial<<4|compress, 0
//   请求不压缩，响应按头部标志解压。
// 隧道（2026-10-07 用户定调「国内模型走阿里 ECS 直连，CF worker 只连海外
// 模型」——豆包在国内，绕 CF 一圈流式延迟劣化）：生产 = ECS nginx 8443
// /api/asr 反代豆包（凭据注入 + 子协议口令防白嫖，见 scripts/gw-relay/
// deploy.sh 尾部 nginx 片段）；dev = vite proxy → gw-server.mjs 本机
// 直连豆包（凭据在本机 .env）。访问密码走 Sec-WebSocket-Protocol 子协议
// （浏览器 WS 不能带自定义 header）。
// 音频：getUserMedia + AudioWorklet 采 PCM，AudioContext 定 16k 采样率由
// 浏览器重采样，攒 200ms 一包（文档：双向流式 200ms 性能最优）。

/** ASR WS 端点：生产恒走 ECS（挂梯对 CN IP DIRECT、免梯直连都快）；dev 走
 *  vite proxy 到本机 gw-server（asr 隧道直连豆包）。 */
import { logDiag } from "@/lib/diag";
import { readVoiceHotwords } from "@/lib/voice-fix";
import { gwFreshToken } from "@/lib/platform-auth";

const ASR_WS_URL = import.meta.env.DEV
  ? `${location.origin.replace(/^http/, "ws")}/api/asr`
  : "wss://47.103.138.66:8443/api/asr";

const PROTO_VER = 0x11; // version 1 | header size 1（4B 头）
// message type（高 4 位）与 flags（低 4 位）
const FULL_CLIENT_REQUEST = 0x10; // flags 0b0000 无 sequence
const AUDIO_ONLY = 0x20; // flags 0b0000（正包）
const AUDIO_ONLY_LAST = 0x22; // flags 0b0010（最后一包/负包）
const SERVER_RESPONSE = 0x90; // 高 4 位 0b1001（flags 在低 4 位：0/1 常规，3 尾包结果）
const SERVER_ERROR = 0xf0; // 高 4 位 0b1111
const JSON_NO_GZIP = 0x10; // serialization JSON(1) | compression none(0)
const RAW_NONE = 0x00;

/** 帧编码（大端 size + payload）。 */
function frame(typeFlags: number, serialCompress: number, payload: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(8 + payload.length);
  out[0] = PROTO_VER;
  out[1] = typeFlags;
  out[2] = serialCompress;
  out[3] = 0;
  new DataView(out.buffer).setUint32(4, payload.length);
  out.set(payload, 8);
  return out;
}

/** Float32 → Int16（pcm_s16le）。 */
function toInt16(f: Float32Array): Uint8Array {
  const out = new Uint8Array(f.length * 2);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < f.length; i++) {
    const s = Math.max(-1, Math.min(1, f[i]));
    dv.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return out;
}

const WORKLET_SRC = `class PcmTap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(new Float32Array(ch));
    return true;
  }
}
registerProcessor("pcm-tap", PcmTap);`;

export interface AsrHandle {
  /** 结束：停麦 + 发尾包，收最终全量文本后 resolve。 */
  finish(): Promise<string>;
  /** 放弃：停麦关连接（不等待结果）。 */
  abort(): void;
}

/** 通道预热（2026-10-08 真机诊断「重启后第一次长按不上屏」：首连卡的是
 *  手机→ECS 8443 的 TCP/TLS 冷握手，第二连 TLS session ticket 复用即好）：
 *  主窗就绪后后台连一条 ASR WS、握手完成即关——把 TLS ticket 与网络路径
 *  焐热，用户第一次长按就是「第二连」。不发 full client request，豆包侧
 *  零资源消耗（SAUC 是连接级会话，不发请求不分配）。 */
export async function warmAsr() {
  try {
    const pw = await gwFreshToken();
    const ws = new WebSocket(ASR_WS_URL, [encodeURIComponent(pw)]);
    const kill = () => {
      try {
        ws.close();
      } catch {}
    };
    ws.onopen = () => {
      logDiag("asr", "通道预热完成");
      setTimeout(kill, 300);
    };
    ws.onerror = () => kill();
    setTimeout(kill, 8000); // 挂死兜底
  } catch {}
}

function requestFrame() {
  const words = readVoiceHotwords().slice(0, 50);
  const req = {
    user: { uid: "collector" },
    audio: { format: "pcm", rate: 16000, bits: 16, channel: 1 },
    request: { model_name: "bigmodel", enable_punc: true, enable_itn: true },
    // 豆包 2.0 热词表必须是顶层 corpus.context 中的 JSON 字符串。
    ...(words.length && { corpus: { context: JSON.stringify({ hotwords: words.map(word => ({ word })) }) } }),
  };
  return frame(FULL_CLIENT_REQUEST, JSON_NO_GZIP, new TextEncoder().encode(JSON.stringify(req)));
}

// 响应比请求多 4 字节 sequence（错误帧为 code），2.0 的正文可能是 gzip。
async function readResponse(data: ArrayBuffer) {
  if (data.byteLength < 12) return;
  const dv = new DataView(data);
  const type = dv.getUint8(1);
  const size = dv.getUint32(8);
  if ((type & 0xf0) === SERVER_ERROR) throw new Error(`ASR ${dv.getUint32(4)}`);
  if ((type & 0xf0) !== SERVER_RESPONSE || size > data.byteLength - 12) return;
  const last = (type & 0x0f) === 3;
  if (!size) return { last, text: "" };
  let payload = new Uint8Array(data, 12, size);
  if ((dv.getUint8(2) & 0x0f) === 1) {
    const stream = new Blob([payload]).stream().pipeThrough(new DecompressionStream("gzip"));
    payload = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const text = JSON.parse(new TextDecoder().decode(payload))?.result?.text;
  return { last, text: typeof text === "string" ? text : "" };
}

/** 立即返回可停止的句柄。采音与握手并行，首连期间的 PCM 暂存在本次会话内。
 *  松手同步释放麦克风，只让已录音频等待连接和尾包。 */
export function startAsr(options: {
  onText: (text: string) => void;
  onReady?: () => void;
  onLevel?: (level: number) => void;
  onError: (error: Error) => void;
}): AsrHandle {
  const t0 = Date.now();
  const bridge = (window as unknown as {
    __collectorAudio?: { duck?: () => void; unduck?: () => void };
  }).__collectorAudio;
  let ctx: AudioContext | undefined;
  let stream: MediaStream | undefined;
  let tap: AudioWorkletNode | undefined;
  let socket: WebSocket | undefined;
  let connected = false;
  let stopped = false;
  let closed = false;
  let fullText = "";
  let pending: number[] = [];
  let resolveResult: (text: string) => void;
  const result = new Promise<string>(resolve => { resolveResult = resolve; });
  let micTimer: ReturnType<typeof setTimeout>;
  let networkTimer: ReturnType<typeof setTimeout>;
  let tailTimer: ReturnType<typeof setTimeout>;
  const stopMic = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(micTimer);
    tap?.port.close();
    tap?.disconnect();
    stream?.getTracks().forEach(track => track.stop());
    if (stream) bridge?.unduck?.();
    if (ctx && ctx.state !== "closed") void ctx.close().catch(() => {});
  };
  const close = (error?: Error) => {
    if (closed) return;
    closed = true;
    stopMic();
    clearTimeout(networkTimer);
    clearTimeout(tailTimer);
    socket?.close();
    pending = [];
    resolveResult(fullText);
    if (error) options.onError(error);
  };
  const flush = () => {
    if (!connected || closed || socket?.readyState !== WebSocket.OPEN) return;
    // 一包 200ms，握手积压的首段也按相同大小发出。
    while (pending.length >= 6400) {
      socket.send(frame(AUDIO_ONLY, RAW_NONE, new Uint8Array(pending.splice(0, 6400))));
    }
    if (stopped) {
      socket.send(frame(AUDIO_ONLY_LAST, RAW_NONE, new Uint8Array(pending)));
      pending = [];
      tailTimer = setTimeout(() => close(), 3000);
    }
  };
  const capture = async () => {
    micTimer = setTimeout(() => close(new Error(tCurrent("ui.micTimeout"))), 4000);
    const audio = ctx = new AudioContext({ sampleRate: 16000 });
    const mic = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    // 权限弹窗可能在松手、切后台或超时之后才返回。
    if (stopped) {
      mic.getTracks().forEach(track => track.stop());
      return;
    }
    stream = mic;
    bridge?.duck?.();
    const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: "text/javascript" }));
    try {
      await audio.audioWorklet.addModule(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    if (stopped) return;
    if (audio.state === "suspended") await audio.resume();
    if (stopped) return;
    if (audio.state !== "running") throw new Error(tCurrent("ui.audioPaused"));
    tap = new AudioWorkletNode(audio, "pcm-tap");
    let energy = 0, samples = 0;
    tap.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (stopped) return;
      // 16 kHz 下每 64 ms 汇总一次音量，不在 React 树中派发音频帧。
      if (options.onLevel) {
        for (const value of event.data) energy += value * value;
        samples += event.data.length;
        if (samples >= 1024) {
          options.onLevel(Math.min(1, Math.sqrt(energy / samples) * 7));
          energy = samples = 0;
        }
      }
      const bytes = toInt16(event.data);
      for (const b of bytes) pending.push(b);
      if (pending.length >= 6400) flush();
    };
    audio.createMediaStreamSource(mic).connect(tap);
    mic.getAudioTracks()[0]?.addEventListener("ended", () => {
      if (!stopped) close(new Error(tCurrent("ui.micLost")));
    });
    clearTimeout(micTimer);
    logDiag("asr", `音频链路就绪 ${Date.now() - t0}ms`);
    options.onReady?.();
  };
  let decoding = Promise.resolve();
  const connect = (pw: string, retry: boolean) => {
    const ws = socket = new WebSocket(ASR_WS_URL, [encodeURIComponent(pw)]);
    ws.binaryType = "arraybuffer";
    const failed = () => {
      if (closed || socket !== ws) return;
      clearTimeout(networkTimer);
      if (!connected && retry) {
        ws.close();
        connect(pw, false);
      } else {
        // 最后一帧可能还在解压，先交付它再判断是否异常断开。
        void decoding.then(() => close(new Error(tCurrent("ui.asrLost"))));
      }
    };
    networkTimer = setTimeout(failed, 2000);
    ws.onerror = ws.onclose = failed;
    ws.onopen = () => {
      if (closed || socket !== ws) return;
      clearTimeout(networkTimer);
      ws.send(requestFrame());
      connected = true;
      logDiag("asr", `ASR 通道就绪 ${Date.now() - t0}ms`);
      flush();
    };
    ws.onmessage = ({ data }) => {
      if (socket !== ws || !(data instanceof ArrayBuffer)) return;
      decoding = decoding.then(async () => {
        if (closed) return;
        const response = await readResponse(data);
        if (closed || !response) return;
        if (response.text) {
          if (!fullText) logDiag("asr", `首文本上屏 ${Date.now() - t0}ms`);
          fullText = response.text;
          options.onText(fullText);
        }
        if (response.last) close(stopped ? undefined : new Error(tCurrent("ui.asrStopped")));
      }).catch(error => close(error));
    };
  };

  void capture().catch(error => {
    if (!stopped) close(error);
  });
  networkTimer = setTimeout(() => close(new Error(tCurrent("ui.asrTimeout"))), 5000);
  void gwFreshToken().then(pw => {
    if (closed) return;
    clearTimeout(networkTimer);
    connect(pw, true);
  }).catch(error => close(error));

  return {
    finish: () => {
      if (!stopped) {
        stopMic();
        if (!tap) close();
        else flush();
      }
      return result;
    },
    abort: () => close(),
  };
}
