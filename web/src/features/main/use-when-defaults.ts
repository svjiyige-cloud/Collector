// ─── 时间识别缺省时刻的云端偏好同步（2026-11-25 collector_4d1847de 续做：
//     用户定案「默认 9:30，对应的值在设置中可调，类似的都能调」）───
// settings 行 whenMorningAt（明早/明晨裸词缺省，默认 "09:30"）与
// whenDayAt（纯日期缺省，默认 "09:00"）→ when-parse 模块态（设置面板
// 的时间输入写，本 hook 在 Main 常驻把云端值热推进解析层——quick 装饰
// 与保存路径签名不变）。useSetting 首帧是缺省值、云端行到达即重推，
// 快速编辑器在首帧识别也拿内置缺省（同值不漂移）。
import { useEffect } from "react";
import { useSetting } from "@/lib/settings";
import { setWhenTimeDefaults } from "@/lib/when-parse";

export function useWhenDefaultsSync() {
  const [morning] = useSetting<string>("whenMorningAt", "09:30");
  const [day] = useSetting<string>("whenDayAt", "09:00");
  useEffect(() => {
    setWhenTimeDefaults({ morning, day });
  }, [morning, day]);
}
