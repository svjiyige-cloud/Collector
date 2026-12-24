// 批量导入（import-dialog）+ 导入图片转存（import-relocate，i18n 分片
// 2026-10-25 collector_4c928afe）。
import type { Dict } from "../../types";

const importing: Dict = {
  // 导入完成 toast（图片后缀按状态拼接）
  "imp.importedN": "已导入 {n} 条",
  "imp.imgSuffix": "（{n} 张图片{state}）",
  "imp.imgMoving": "后台转存中",
  "imp.imgKeep": "保留原链接",

  // 导入弹窗
  "imp.title": "批量导入",
  "imp.copySource": "复制原文",
  "imp.copiedSource": "已复制原文",
  "imp.copied": "已复制",
  "imp.copyFail": "复制失败",
  "imp.placeholder": "粘贴内容，条目之间用单独一行的 -- 隔开…\n\n# 标题行变标题、#标签 自动提取",
  "imp.separator": "分隔符",
  "imp.detected": "{n} 处",
  "imp.remove": "剔除",
  "imp.importN": "导入 {n} 条",
  "imp.importShort": "导入",
  "imp.editTitle": "编辑条目",

  // 图片转存（import-relocate）
  "reloc.offlineToast": "离线，{n} 张图片保留原链接",
  "reloc.startToast": "后台转存 {n} 张图片，不耽误使用",
  "reloc.doneToast": "图片转存完成（{n} 张）",
  "reloc.allFail": "图片转存均失败（{n} 张），已保留原链接",
  "reloc.partial": "转存完成 {n} 张，{m} 张失败已保留原链接",
};

export default importing;
