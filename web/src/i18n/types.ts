// i18n 类型（字典与 Provider 共用）——已抽进包 @unified-service/i18n，
// 这里保留一层转发：字典文件统一 `import type { Dict } from "../../types"`。
export type { Dict, DictValue, Locale } from "@unified-service/i18n";
