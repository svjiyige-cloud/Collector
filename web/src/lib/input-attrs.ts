/** 禁用输入法建议（2026-10-09 用户需求「quick 输入框禁用建议，其他类似的
 *  输入框也一并禁用」）：WKWebView/Chrome 里中文输入的联想补全、自动改写、
 *  拼写红线在速记场景全是噪音——所有自由文本输入框统一展开这组属性。
 *  React JSX 用本常量（camelCase）；TipTap 编辑器走 editorProps.attributes
 *  的小写 HTML 属性名（NO_IME_SUGGEST_PM）。 */
export const NO_IME_SUGGEST = {
  autoCorrect: "off",
  autoCapitalize: "off",
  spellCheck: false,
  autoComplete: "off",
} as const;

/** TipTap editorProps.attributes 版（setAttribute 小写键）。 */
export const NO_IME_SUGGEST_PM = {
  autocorrect: "off",
  autocapitalize: "off",
  spellcheck: "false",
} as const;
