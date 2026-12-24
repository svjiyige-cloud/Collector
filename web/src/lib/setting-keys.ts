// ─── settings 订阅白名单（2026-12-05 collector_69cca5ac「通知已读状态多端
//     同步慢」根治）───
// 背景：settings 表是全端热订阅表（useSetting 的 {settings:{}}），但它同时
// 收纳了四类**大 value 行**——MCP 审计 auditLog（实测 225KB）、AI 总结
// digest:<scope>（300KB+）、设备遥测 deviceLog:<id>:<win>（350KB+）、
// 分类学习 learnLog（30KB）、语音日志 voiceLog。全表 268 行 1.14MB，经中转
// （~100KB/s）仅 init 就 11s+，且任何毒瘤行更新（设备 2 分钟心跳、MCP 每
// 次审计写）都挤占增量帧带宽——noticeSeen/noticeReadBefore 这类**几 KB 的
// 已读水位小帧排在 225KB 帧后面**，Android 主窗「Mac 已读、手机一分钟才
// 同步」即此（open 后订阅数据分钟级才到，deviceLog 实锤 opt-nokey sub=0）。
// 根治：偏好订阅只订偏好行（$in 白名单，行集几 KB、增量 delta 直达）；
// 日志/报告类行各自走独立小订阅面（打开时定点订 / 前缀范围订），不再进
// 常驻管道。服务端能力已验证：where 订阅 delta-eligible（put/removed 按
// where 现值重评估，unified-service broadcast.ts isDeltaEligibleQuery），
// Android 门铃 RtPushDoorbell 已在用同款 $in + fields 投影（collector_3424efcc）。
//
// ⚠️ 新增 useSetting key 不需要登记（挂载时动态入集自动重订，见 settings.ts
// 的 ensureRowSubscribed），但**登记进 SETTING_KEYS 更优**：模块初始化即订
// 齐，免去首渲染的一轮往返。毒瘤键/前缀行**禁止**进 SETTING_KEYS——它们
// 的消费面必须走定点/范围订阅（useTelemetrySetting / 前缀订阅），否则退回
// 全端毒化。

/** 日志/报告类固定键（大 value，定点消费：设置页诊断面板按需订阅）。 */
export const TELEMETRY_SETTING_KEYS: readonly string[] = [
  "auditLog", // MCP 工具意图审计（实测 226KB）
  "learnLog", // 分类描述自学习样本日志（30KB）
]

/** voiceLog（12KB）与词表同量级，不按毒瘤处理——留白名单常驻焐热
 * （use-data-backfills 的跨端镜像跟随语义原样保留）。 */;

/** 日志/报告类前缀行（行 id 动态，前缀范围订阅：digest:/routerDaily: 宿主
 * 常驻小订阅；deviceLog: 前端只写不读，无订阅面）。 */
export const TELEMETRY_SETTING_PREFIXES: readonly string[] = [
  "digest:", // digest:daily:2026-10-27 / weekly / monthly（单行 40-77KB）
  "deviceLog:", // deviceLog:<设备id>:<窗口>（3h 遥测环，单行可达 50KB+）
  "routerDaily:", // routerDaily:<date> 路由日报
];

/** 全部已知偏好 key（小 value：水位/词表/开关/键位）。成员身份的
 * u:<uid>: 命名空间换算与共用行（release/releaseMcp/routerStatus/teamAgent）
 * 归并由 settings.ts 的行集换算统一做（settingRowId）。 */
export const SETTING_KEYS: readonly string[] = [
  "agentChatIndicator",
  "agentTargets",
  "askAuto",
  "askSeenAt",
  "autoCat",
  "autoCatThreshold",
  "autoRunEnabled",
  "autoRunRoutes",
  "autoSpacing",
  "catTriggers",
  "categories",
  "categoryDesc",
  "chainRecord",
  "cnRelay",
  "cosImage",
  "digestAuto",
  "floatingBall",
  "importRelocate",
  "importSeparator",
  "learnCheckConf",
  "learnCheckN",
  "learnGap",
  "learnMin",
  "learnModel",
  "learnOnFix",
  "learnPrompt",
  "learnSamples",
  "linkClick",
  "memberAliases",
  "newShortcut",
  "noticeIsland",
  "noticeNotify",
  "noticePopup",
  "noticeReadBefore",
  "noticeSound",
  "noticeVibrate",
  "onboarded",
  "quickDim",
  "quickKeepMods",
  "quickKeys",
  "quickPerf",
  "quickVoiceKey",
  "release",
  "releaseMcp",
  "remindAutoCat",
  "remindLead",
  "routeProjects",
  "routerAutoSort",
  "routerStatus",
  "saveSound",
  "shareNotify",
  "shareSeenAt",
  "skipDeleteConfirm",
  "teamAgent",
  "todoGroups",
  "voiceFix",
  "voiceFixModel",
  "voiceHotwords",
  "whenDayAt",
  "whenMorningAt",
];

/** key 是否毒瘤（定点/前缀消费面专用，禁止进偏好白名单订阅）。 */
export function isTelemetrySettingKey(key: string): boolean {
  return (
    (TELEMETRY_SETTING_KEYS as readonly string[]).includes(key) ||
    TELEMETRY_SETTING_PREFIXES.some((p) => key.startsWith(p))
  );
}

/** 前缀行范围订阅查询（digest:/routerDaily: 宿主用）：id 字典序圈住全部
 *  `<prefix>xxx` 行——`:`(0x3A) 的严格后继 `;`(0x3B) 作上界（"digest;" 大于
 *  任何 "digest:..." 且小于 "digest<其他>"）。服务端 where 订阅 delta-eligible
 *  （无 join/order/limit 即可，$gte/$lt 走同一 splitPutByWhere 评估），
 *  新行写入/旧行删除都在窗口内增量推送。prefix 必须以 ':' 结尾。 */
export function telemetryPrefixRangeQuery(prefix: string): {
  settings: { $: { where: { id: { $gte: string; $lt: string } } } };
} {
  if (!prefix.endsWith(":")) throw new Error(`telemetryPrefixRangeQuery: prefix 必须以 ':' 结尾（${prefix}）`);
  return {
    settings: { $: { where: { id: { $gte: prefix, $lt: prefix.slice(0, -1) + ";" } } } },
  };
}
