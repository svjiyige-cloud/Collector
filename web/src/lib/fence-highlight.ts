/**
 * 卡片代码块轻量高亮——2026-10-30 起实现上移 @unified-service/ui 的
 * lib/md-highlight.ts（collector_dc4c71be：vendor Markdown 组件的 fence
 * 高亮同链路，语言集/别名单点维护），本模块是它的 re-export：卡片
 * FenceBlock / ask-panel 的动态 import（lazy chunk，prism 不进主包）
 * 链路不变，改语言子集/别名去正源改，别在这里另写一份。
 * token 配色在 index.css 手写（亮暗两套，~10 行 class）——不引 prism 主题
 * css（多为单态浅色，与黑白双态体系不合，且引整个主题文件太粗）。
 */
export { highlight } from "@unified-service/ui/lib/md-highlight";
