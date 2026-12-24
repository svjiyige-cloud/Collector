import type { Dict } from "../../types";

export default {
  // 附件与 md 链接的文案（2026-12-24 collector_7dbeeac2 从 main.ts 搬来：那边
  // 顶到行数守卫，附件一族整体归位到这里，键名不变）
  // 附件/媒体链接分流（2026-11-14 collector_5d8e5f4d「点附件报错」）：非图片
  // 附件按形态给可读提示/独立渲染，坏链接不崩
  "main.attach.pendingTag": "待同步",
  "main.attach.uploading": "上传中 {p}%",
  "main.attach.retryTag": "失败·稍后重试",
  "main.attach.lostTag": "本地文件已丢失",
  "main.attach.tooLargeTag": "文件过大",
  "main.attach.pendingHint": "附件还在发送方设备上传队列，同步完成后自动恢复",
  "main.attach.lostHint": "本地文件数据已丢失，请重新拖入该文件",
  "main.attach.deadTag": "已失效",
  "main.attach.deadHint": "本地临时链接已失效，无法打开",
  "main.attach.deadImg": "本地图片已失效",
  "main.attach.fullscreen": "全屏",
  "main.attach.videoFail": "视频加载失败（网络或格式不支持）",
  // 反馈墙附件 + 打不开的链接（2026-12-24 collector_7dbeeac2「附件我都预览不了！
  // 点击后还报错了！」）：反馈流水线通知带进来的 wall-file 结构引用 → 附件标记
  // 点击开反馈页；相对路径 / hash 路由不再交给系统 opener 报错
  "main.attach.wallHint": "在反馈页查看",
  "main.attach.wallNoneHint": "请到反馈页查看",
  "main.attach.wallNoTarget": "这是反馈墙的附件，请到反馈页查看（这条内容没带反馈入口）",
  "main.attach.unopenableTag": "无法打开",
  "main.attach.unopenableHint": "这个链接不是完整的网址，应用里打不开",
  // 通知正文外文块的机器译文（features/notice/notice-translate.ts）
  "main.noticeTr.label": "机器翻译",
} satisfies Dict;
