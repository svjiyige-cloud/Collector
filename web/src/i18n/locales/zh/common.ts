// 通用文案 + 登录门（P0）。key 扁平点分；值支持 {var} 插值与函数值。
// en/common.ts 用 satisfies 对齐本文件 key——漏译编译报错。
import type { Dict } from "../../types";

const common: Dict = {
  // 登录门（AuthGate，2026-10-25 P0）
  "auth.title": "输入邮箱登录 / 注册",
  "auth.codeSent": "验证码已发至 {email}",
  "auth.emailPlaceholder": "邮箱地址",
  "auth.sendCode": "发送验证码",
  "auth.sending": "发送中…",
  "auth.codePlaceholder": "6 位验证码",
  "auth.showCode": "显示验证码",
  "auth.hideCode": "隐藏验证码",
  "auth.enter": "进入",
  "auth.verifying": "验证中…",
  "auth.changeEmail": "换个邮箱",
  "auth.resend": "重新发送",
  "auth.sendFail": "发送失败，检查网络后重试",
  "auth.notMember": "登录成功，但还不是「Collector」成员——请让管理员邀请你的邮箱后重试",
  "auth.codeWrong": "验证码错误或已过期",
  "auth.disabled": "账号已禁用",
  "auth.netError": "网络异常，检查网络后重试",
  "auth.joinedTeams": "已加入新团队（{names}）——可在 设置 → 团队 切换过去",

  // 通用动作（各分片域共用）
  "common.save": "保存",
  // 有效 @ 在正文时的保存动作文案（@ 即发送，2026-10-28）
  "common.send": "发送",
  "common.cancel": "取消",
  "common.delete": "删除",
  "common.copy": "复制",
  // 邮箱链接点击改复制（2026-11-14 collector_48f389f7「别打开本地邮件应用」）
  "common.emailCopied": "已复制邮箱 {email}",
  "common.edit": "编辑",
  "common.close": "关闭",
  "common.confirm": "确认",
  "common.back": "返回",
  "common.done": "完成",
  "common.retry": "重试",
  "common.settings": "设置",
  "common.search": "搜索",
};

export default common;
