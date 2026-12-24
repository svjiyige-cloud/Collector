// 分享落地页分片（2026-10-26 collector_6d23f242）：#/download 公开下载页 +
// 设置页脚「分享 Collector」入口文案（2026-10-26 collector_dcac8592 从 logo
// 菜单挪出）。en/landing.ts 用 satisfies 对齐本文件 key——漏译编译报错。
import type { Dict } from "../../types";

const landing: Dict = {
  // ── 分享入口（设置页脚行 + toast）──
  "landing.share.menu": "分享 Collector",
  "landing.share.toast": "链接已复制——发给朋友试试吧",
  "landing.share.fail": "复制失败，请手动复制链接",

  // ── 落地页主体 ──
  "landing.tagline": "随手记，随身带 —— agent-first 的个人收集库与待办",
  // iOS 不部署分发（2026-10-27 用户定案：win/Mac/Android/web 四端）——
  // iPhone/iPad 主卡给网页版入口，不再预告安装包
  "landing.web.title": "在浏览器中使用",
  "landing.web.desc": "iPhone / iPad 不提供安装包 —— 直接用 Safari 打开网页版，数据实时同步",
  "landing.web.open": "打开网页版",
  "landing.dl.android": "下载 Android 版",
  "landing.dl.androidSub": "APK 安装包",
  "landing.dl.macos": "下载 macOS 版",
  "landing.dl.windows": "下载 Windows 版",
  "landing.dl.windowsSub": "Windows 10/11 · 安装包",
  // 其他平台行的短按钮（行内左侧已有平台名，按钮不重复——太长会挤没左侧
  // 文本，2026-10-26 collector_ae245c50）
  "landing.dl.get": "下载",
  // 主按钮点击后的下载态文案（浏览器静默下载无页面变化，给视觉反馈
  // 2026-10-26 collector_27aa48ff「点击的时候应该变成下载态」）
  "landing.dl.downloading": "正在下载…",
  "landing.dl.macosSub": "Apple Silicon · DMG 镜像",
  "landing.dl.macosAlt": "或下载 .app 压缩包（tar.gz）",
  "landing.other": "全部下载",
  "landing.platform.android": "Android",
  "landing.platform.macos": "macOS",
  "landing.platform.windows": "Windows",
  "landing.source": "下载源",
  "landing.source.cn": "国内源",
  "landing.source.global": "国际源",
  "landing.source.hint": "下载慢？切换下载源试试",
  "landing.version": "最新版本 v{v}",
  "landing.notesTitle": "更新内容",

  // ── 特性块（6 条，取产品真实能力；自动归类随 JEV 归档已下线，勿再写）──
  "landing.f.quick.t": "快速记录",
  "landing.f.quick.d": "全局快捷键、悬浮球，一句话就存下",
  "landing.f.sync.t": "多端实时同步",
  "landing.f.sync.d": "手机、电脑、网页，随时随地同一份数据",
  "landing.f.voice.t": "语音输入",
  "landing.f.voice.d": "说话自动转文字，专有名词不丢",
  "landing.f.team.t": "团队协作",
  "landing.f.team.d": "成员共享、@发送给团队成员，收集箱一起用",
  "landing.f.agent.t": "Agent 协作",
  "landing.f.agent.d": "@提及直接把条目派给 Agent，处理完自动回写",
  "landing.f.ai.t": "AI 问答",
  "landing.f.ai.d": "疑问交给 AI 即问即答（支持联网），探索类交给 Agent 深挖并把成果写回条目",
};

export default landing;
