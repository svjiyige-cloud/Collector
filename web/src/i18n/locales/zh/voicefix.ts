// 语音 AI 整理（voice-fix-badge 徽章/对比弹窗/失败弹窗）+ 语音记录面板
//（voice-recorder，i18n 分片 2026-10-25 collector_4c928afe）。
import type { Dict } from "../../types";

const voicefix: Dict = {
  // 徽标点击 toast / 手动整理
  "vf.working": "AI 整理中…",
  "vf.doneToast": "AI 已整理语音条目",
  "vf.clean": "这段转写本就干净，无需整理",
  "vf.nothingToFix": "这段转写没什么可整理的",
  "vf.failToast": "整理失败：{msg}",

  // 失败详情弹窗
  "vf.errAria": "查看 AI 整理失败详情",
  "vf.errBadgeTitle": "AI 整理出错了——点击查看详情并重试",
  "vf.errTitle": "AI 整理失败",
  "vf.errDesc": "语音原文已保存，仅整理环节出错",
  "vf.unknownErr": "未知错误",
  "vf.errMeta": "发生于 {t}——可重试（网络抖动/模型偶发超时常见，重试一般能过）",
  "vf.retryBusy": "整理中…",
  "vf.retryBtn": "重试整理",

  // 手动触发（暗态徽标）
  "vf.manualAria": "手动触发 AI 整理",
  "vf.manualTitle": "AI 整理未完成——点击手动整理这段转写",

  // 对比弹窗
  "vf.diffEdited": "转写 · 已手动编辑",
  "vf.diffNoop": "AI 整理（无改动）",
  "vf.diffTitle": "AI 整理对比",
  "vf.diffDesc3": "两段对比——AI 整理改了什么、你保存后又手动改了什么（红 = 改前，绿 = 改后）",
  "vf.diffDescNoop": "模型判定这段转写已经很干净——原样保留",
  "vf.diffDescAi": "语音转写被 AI 清理过表达——红 = 原始转写删去的，绿 = 整理后的",
  "vf.pathEdit": "编辑后保存",
  "vf.pathDirect": "松手直存",
  "vf.tookMs": " · 整理耗时 {s}s",
  "vf.rawToAi": "原始识别 → AI 整理",
  "vf.noChange": "（无改动）",
  "vf.savedToNow": "保存时 → 现在内容（手动编辑）",
  "vf.editThis": "编辑这条",
  "vf.badgeAriaEdited": "查看手动修改对比",
  "vf.badgeAria": "查看 AI 整理对比",
  "vf.badgeTitleEdited": "转写保存后又手动编辑过——点击查看改了什么",
  "vf.badgeTitleNoop": "已整理——转写本就干净（无改动）",
  "vf.badgeTitle": "转写已经 AI 整理——点击查看原始与整理后的对比",
  "vf.noRecord": "没找到这条的整理记录（可能在其他设备整理、或记录已被清理）",

  // 语音记录面板（voice-recorder）
  "vo.expand": "转到快速记录",
  "vo.keep": "保留文字",
  "vo.confirmDiscard": "确认放弃",
  "vo.title": "语音记录",
  "vo.discard": "放弃录音",
  "vo.pause": "暂停并校对",
  "vo.review": "校对文字",
  "vo.transcript": "转写内容",
  "vo.type": "输入文字或继续说…",
  "vo.resume": "继续说",
  "vo.insert": "插入",
  "vo.starting": "正在开启麦克风",
  "vo.finishing": "正在完成转写",
  "vo.denied": "请允许 Collector 使用麦克风后重试",
  "vo.failed": "语音输入中断，请检查麦克风和网络后重试",
  "vo.interrupted": "语音中断，已保留识别到的文字",
  "vo.empty": "没听到内容，请在开始聆听后说话",
  "vo.saveFailed": "保存失败，请检查转写内容",
  "vo.dictate": "语音输入",
  "vo.startSpeak": "开始说话…",
  "vo.listening": "正在聆听",
};

export default voicefix;
