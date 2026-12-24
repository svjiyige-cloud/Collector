/// <reference types="vite/client" />

/** 构建版本号（vite define 注入，见 vite.config.ts）。 */
declare const __BUILD_VER__: string;

/** 应用语义版本（vite define 注入，源自 tauri.conf.json）。 */
declare const __APP_VERSION__: string;
