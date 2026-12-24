// 分类描述横幅 + AI 学习设置（cat-desc-banner，i18n 分片 2026-10-25
// collector_4c928afe——文件内硬编码中文收口）。
import type { Dict } from "../../types";

const catdesc: Dict = {
  // 横幅（分类视图顶部）
  "catdesc.savedManual": "描述已保存（AI 不再自动覆盖）",
  "catdesc.placeholder": "这个分类收什么、内容特征——留空由 AI 从样本学习",
  "catdesc.manual": "手动维护",
  "catdesc.aiLearned": "AI 学习 · {n} 条样本",
  "catdesc.lastLearned": " · 上次 {t}",
  "catdesc.editAria": "编辑描述",
  "catdesc.viewLogAria": "查看学习记录",
  "catdesc.viewLogTitle": "当前描述的生成过程（学习记录）",
  "catdesc.relearnAria": "AI 重新学习",
  "catdesc.relearnTitle": "AI 重新学习（模型 / 样本数 / 提示词可调）",
  "catdesc.addHint": "+ 添加分类描述（供 AI 归类理解，也可由 AI 从样本学习）",

  // 学习记录弹窗
  "catdesc.logTitle": "「{cat}」的学习记录",
  "catdesc.logDesc": "该分类描述的生成过程——输入样本、模型原始输出与耗时",

  // AI 重新学习
  "catdesc.relearnOk": "AI 已重新学习",
  "catdesc.relearnFail": "学习失败（样本不足或网络）",

  // AI 学习设置弹窗
  "catdesc.settingsTitle": "AI 学习设置",
  "catdesc.settingsDesc":
    "「{cat}」的描述由模型从手工样本归纳——模型、样本条数与提示词都可调，改动云端同步（也作用于自动学习）",
  "catdesc.model": "模型",
  "catdesc.sampleLimit": "首次学习样本上限",
  "catdesc.nItems": "{n} 条",
  "catdesc.threshold": "阈值",
  "catdesc.paramMin": "最小样本数",
  "catdesc.paramMinHint": "低于它不触发学习",
  "catdesc.paramGap": "增量触发新增数",
  "catdesc.paramGapHint": "新手工样本凑够才重学",
  "catdesc.paramCheckN": "交叉验证条数",
  "catdesc.paramCheckNHint": "每次验证的存量条目上限",
  "catdesc.paramConf": "验证置信度 %",
  "catdesc.paramConfHint": "判断不一致的记录门槛",
  "catdesc.prompt": "系统提示词",
  "catdesc.resetPrompt": "恢复默认",

  // 交叉验证
  "catdesc.checkDone": "交叉验证完成——结果在学习记录里",
  "catdesc.checkFail": "交叉验证失败（无描述/样本或网络）",
  "catdesc.checking": "验证中…",
  "catdesc.checkBtn": "交叉验证（只测不改）",
  "catdesc.learning": "学习中…",
  "catdesc.learnBtn": "开始学习",
};

export default catdesc;
