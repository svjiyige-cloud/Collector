// 零散域收口（i18n 分片 2026-10-25 collector_4c928afe）：导出 / 摘标签 /
// 语音条目行内编辑 / 跳回浮钮 / 连接失败提示 / 更新器用户可见错误。
import type { Dict } from "../../types";

const misc: Dict = {
  // export-data（导出诊断包 toast）
  "misc.exported": "已导出 {name}（{kb}KB）",
  "misc.exportedPath": "已导出：{path}",
  "misc.exportedPathCopied": "已导出（路径已复制，adb pull 取）：{path}",
  // iOS：分享面板被拒/不可用时的剪贴板兜底（WKWebView 无 a[download]）
  "misc.exportedCopied": "已复制导出内容（{name}，{kb}KB）——可粘贴留存",
  "misc.exportFail": "导出失败：{msg}",

  // tag-actions（摘标签 toast；撤销按钮复用 actions.undo）
  "misc.tagRemoved": "已移除「{tag}」",
  "misc.tagNoHit": "没有找到带「{tag}」的条目",
  "misc.tagRemovedAll": "已移除标签「{tag}」（{n} 条）",

  // voice-inline-edit（语音条目行内编辑）
  "misc.saved": "已保存",
  "misc.saveFail": "保存失败",

  // jump-back-pill（跳回原位浮钮）
  "misc.jumpBack": "跳回原位",

  // realtime.ts 连接提示（WS 失败风暴 toast；保存失败 mutate 回滚提示）
  "net.saveFail": "保存失败：{msg}",
  "net.saveDenied": "保存失败：没有权限（这条内容不属于当前账号，或登录身份已变化）。刷新后重试，仍不行请联系管理员",
  "net.connFailRelay": "连接失败：国内中转多次重试无响应。可稍后再试，或到设置临时切换「直连（需代理）」",
  "net.connFailDirect": "连接失败：CF 直连多次重试无响应（通常需要代理）。可到设置开启「国内中转」，或检查代理后重试",
  "net.wsStuck": "连接服务无响应，自动重置多次仍未恢复——建议重启应用（数据不丢，重启后自动补发）",

  // agent-dispatch.ts 排队受理回执的「落点」文案（lib/agent-dispatch 的
  // dispatchWhereText：云端 agent 收下任务但 Mac 离线，上线后自动投递）
  "misc.dispatchQueuedWhere": "Mac 暂不在线，已排队等上线后自动派出",
  "misc.dispatchQueuedWhereMin": "Mac 暂不在线，已排队等上线后自动派出；{min} 分钟内没上线转 hong1",

  // updater.ts 用户可见错误（显示在更新弹窗 err 行）
  "upd.noUpdate": "无可用更新",
  "upd.downloadTimeout": "下载超时（60 秒无进度）",
  "upd.noAndroid": "manifest 缺 android 产物",
  // 2026-12-14 collector_7dfe2aca：Android 应用内更新权限前置 + 落装对账
  "upd.needInstallPerm": "需先允许『安装未知应用』——已为你打开授权页，允许后回来再点一次「立即更新」",
  "upd.installUnfinished": "上次的更新没有装上（安装被取消或未授权）——再点一次「立即更新」即可重试",
  // 安装前对账发现线上已有更新的版本（2026-12-24 collector_639f7cd2）
  "upd.switchedLatest": "线上已有更新的 v{version}，改为安装最新版",
};

export default misc;
