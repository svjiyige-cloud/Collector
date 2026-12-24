// ─── 提示行开关的本地即时态（2026-11-04 collector_1f0791eb 移动端卡顿）───
// 「点联网按钮半天不换选中态」根因：AskSearchRow/ExploreNowRow 这类开关行
// 是保存面板（quick-sheet 1779 行 / Editor）**顶层 state** 的受控件——拨一
// 下整个面板（tiptap 编辑器 + 工具栏 + 全部提示行）重渲，慢 CPU WebView
// 上点击后的视觉更新被主线程挤住（桌面 11ms / CPU 4x 节流实测重渲
// 397ms+238ms）。本地镜像先行：点击**同帧**换视觉，onChange 照常上报父
// （保存语义不变）；父侧真实值变化（token 参数词联动改写等）经 effect
// 对齐本地。ref 存权威值保证连点不丢切换（闭包旧值问题）。
import { useEffect, useRef, useState } from "react";

export function useInstantToggle(
  value: boolean,
  onChange: (v: boolean) => void
): { local: boolean; toggle: () => void } {
  const [local, setLocal] = useState(value);
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
    setLocal(value);
  }, [value]);
  return {
    local,
    toggle: () => {
      ref.current = !ref.current;
      setLocal(ref.current);
      onChange(ref.current);
    },
  };
}
