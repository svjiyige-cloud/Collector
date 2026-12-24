/**
 * 编辑器图片支持——对外门面（2026-09-25 起，2026-10-03 拆分）：
 * 实现按职责分三处（都在 lib/image/）——
 *   image-ext.ts    TipTap 扩展与节点操作（ImageExt/EDITOR_IMG_CLASS）
 *   image-insert.ts 插入/上传/物化/剪贴板（insertImages/materialize…）
 *   auto-paste.ts  唤起时自动粘贴（截图/链接，2026-11-02 拆出）
 *   image-menu.ts   右键动作菜单与 editorProps（复制图片/链接/移除）
 * 三编辑器（MdEditor/quick-capture/quick-sheet）与本文件的历史接口不变。
 */
export {
  ImageExt,
  isImageFile,
  EDITOR_IMG_CLASS,
  withImageNodes,
} from "./image/image-ext";
export {
  insertImages,
  materializeBlobImages,
  collectPendingImages,
  blobToBase64,
  readClipboardImageBlob,
  uploadAndReplace,
} from "./image/image-insert";
export { autoPasteScreenshot, autoPasteLink, autoPasteClipboard, autoPasteImageMobile, rememberAutoUrl } from "./image/auto-paste";
export {
  copyImageBody,
  showImageActionMenu,
  imageEditorProps,
} from "./image/image-menu";
