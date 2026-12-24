// ─── i18n 业务壳（通用基建在包 @unified-service/i18n，2026-10-25 抽出）───
// 字典注入 / 检测链 / 跨窗广播 / React 绑定全在包里（源码 packages/i18n，
// 发 npm 私服）。本文件只留业务胶水，调用点一律仍从 "@/i18n" 走：
//   ① 字典 glob 聚合（vite 专属；文案与字典文件留在业务仓库）
//   ② 服务端错误码 → 文案（依赖 lib/api-error 的 code 契约）
//   ③ 账号语言来源（useAuthState → Provider 的 accountLang）
// 语言检测链：账号 lang（显式偏好，云端跨端）> localStorage `collector:lang`
//（本机总线，storage 事件跨窗广播——同主题协议，quick/overlay 即时跟随）
//> navigator.language（系统语言）> zh。
import { useEffect, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import {
  configureI18n,
  mergeDictModules,
  translate,
  tryTranslate,
  type Dict,
} from "@unified-service/i18n";
import { I18nProvider as BaseI18nProvider, useLocale, useT } from "@unified-service/i18n/react";
import { errorCodeOf, isNetworkError, rawErrorMessage } from "@/lib/api-error";
import { nativeAuth, useAuthState } from "@/lib/platform-auth";
import type { Locale } from "./types";

// 字典按域分文件（locales/{zh,en}/<domain>.ts）经 glob 自动聚合——分片并行灌
// 文案只新增文件，零改本文件防编辑冲突；key 扁平点分（auth.sendCode），值支持
// {n} 插值与函数值（复数/语序，zh/en 各写）。eager——离线可用，字典随包。
const zhModules = import.meta.glob<{ default: Dict }>("./locales/zh/*.ts", { eager: true });
const enModules = import.meta.glob<{ default: Dict }>("./locales/en/*.ts", { eager: true });

/** localStorage `collector:lang`：运行期跨窗总线（写它 + storage 事件 = 全窗口跟随）。 */
export const LANG_LS_KEY = "collector:lang";

configureI18n({
  dicts: { zh: mergeDictModules(zhModules), en: mergeDictModules(enModules) },
  fallbackLocale: "zh",
  storageKey: LANG_LS_KEY,
  // dev 下漏译打日志暴露（生产静默）
  onMissing: import.meta.env.DEV
    ? (locale, key) => console.warn(`[i18n] ${locale}: missing ${key}`)
    : undefined,
});

// 包 API 原样透传（保持既有调用点零改动）
export {
  currentLocale,
  resolveLocale,
  setUILang,
  subscribeLocale,
  systemLocale,
  tCurrent,
} from "@unified-service/i18n";
export { useLocale } from "@unified-service/i18n/react";
export { translate, tryTranslate, useT };
export type { Dict, Locale } from "./types";

/**
 * 服务端错误 → 本地化文案（2026-10-25 i18n 分片 E collector_a9bec836）。
 * 优先级：`err.<CODE>` 字典命中 > 网络类统一文案 > 服务端 message 原文
 *（兼容窗口：旧服务端/未知 code 不空白）。纯函数，供组件与非组件共用。
 */
export function apiErrorText(locale: Locale, e: unknown): string {
  const code = errorCodeOf(e);
  if (code) {
    const s = tryTranslate(locale, `err.${code}`);
    if (s) return s;
  }
  if (!code && isNetworkError(e)) return translate(locale, "err.NETWORK");
  return rawErrorMessage(e) || translate(locale, "err.UNKNOWN");
}

/** 组件内取「服务端错误 → 文案」函数（当前语言，语言切换自动跟随）。 */
export function useApiErrorText(): (e: unknown) => string {
  const { locale } = useT();
  return (e: unknown) => apiErrorText(locale, e);
}

/**
 * 挂 App 壳根部（三入口形态——主窗/quick/overlay 同一 root 渲染树）。
 * 账号 lang 经 useAuthState 订阅（登录/资料保存/登出即时生效）；本机总线
 * 经 storage 事件跨窗跟随。未登录（登录门）也吃系统语言。
 */
function overlayLanguage() {
  if (!location.hash.startsWith("#/overlay")) return null;
  const bridge = (window as unknown as { CollectorBridge?: { getUiLanguage?: () => string } }).CollectorBridge;
  return bridge?.getUiLanguage?.() || nativeAuth()?.lang || null;
}

function subscribeOverlay(notify: () => void) {
  window.addEventListener("collector:overlay-language", notify);
  return () => window.removeEventListener("collector:overlay-language", notify);
}

function DocumentLanguage() {
  const locale = useLocale();
  useLayoutEffect(() => {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : locale;
  }, [locale]);
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let active = true;
    void import("@tauri-apps/api/core").then(({ invoke }) => {
      if (!active) return;
      if (/android/i.test(navigator.userAgent))
        return invoke("write_cache_flag", { name: "ui-language.txt", content: locale });
      if (!/iphone|ipad|ipod/i.test(navigator.userAgent)) return invoke("set_ui_language", { locale });
    }).catch(() => { /* Older shells still support the translated WebView. */ });
    return () => { active = false; };
  }, [locale]);
  return null;
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const auth = useAuthState();
  const overlay = useSyncExternalStore(subscribeOverlay, overlayLanguage);
  // The public download page has its own switch. Overlay auth arrives via the
  // Android bridge before the app seeds local storage.
  const accountLang = location.hash.startsWith("#/download") ? null
    : location.hash.startsWith("#/overlay") ? overlay : auth?.lang;
  return (
    <BaseI18nProvider accountLang={accountLang}>
      <DocumentLanguage />
      {children}
    </BaseI18nProvider>
  );
}
