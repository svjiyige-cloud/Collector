// English dictionary — key set must mirror zh/landing.ts (satisfies → 漏译编译报错).
import type { Dict } from "../../types";
import zh from "../zh/landing";

const en = {
  // ── Share entry (settings footer row + toast) ──
  "landing.share.menu": "Share Collector",
  "landing.share.toast": "Link copied — send it to a friend",
  "landing.share.fail": "Copy failed — please copy the link manually",

  // ── Landing page ──
  "landing.tagline": "Capture anything, anywhere — an agent-first personal collection & to-do",
  // iOS is not distributed (2026-10-27 decision: win/macOS/Android/web only) —
  // iPhone/iPad main card points at the web app instead of an installer.
  "landing.web.title": "Use it in your browser",
  "landing.web.desc": "No iPhone / iPad installer — open the web version in Safari; everything syncs live",
  "landing.web.open": "Open web app",
  "landing.dl.android": "Download for Android",
  "landing.dl.androidSub": "APK installer",
  "landing.dl.macos": "Download for macOS",
  "landing.dl.windows": "Download for Windows",
  "landing.dl.windowsSub": "Windows 10/11 · installer",
  // Short label for the other-platforms rows (platform name is on the left;
  // full "Download for X" squeezed the row text out — 2026-10-26)
  "landing.dl.get": "Download",
  "landing.dl.downloading": "Downloading…",
  "landing.dl.macosSub": "Apple Silicon · DMG image",
  "landing.dl.macosAlt": "or grab the .app archive (tar.gz)",
  "landing.other": "All downloads",
  "landing.platform.android": "Android",
  "landing.platform.macos": "macOS",
  "landing.platform.windows": "Windows",
  "landing.source": "Download source",
  "landing.source.cn": "CN mirror",
  "landing.source.global": "Global",
  "landing.source.hint": "Slow download? Try switching the source",
  "landing.version": "Latest version v{v}",
  "landing.notesTitle": "What's new",

  // ── Features ──
  "landing.f.quick.t": "Quick capture",
  "landing.f.quick.d": "Global hotkey or floating ball — one line and it's saved",
  "landing.f.sync.t": "Realtime sync",
  "landing.f.sync.d": "Phone, desktop and web — one dataset everywhere",
  "landing.f.voice.t": "Voice input",
  "landing.f.voice.d": "Speech-to-text that keeps your proper nouns",
  "landing.f.team.t": "Team collaboration",
  "landing.f.team.d": "Share items with members, @-send to teammates, one shared collection",
  "landing.f.agent.t": "Agent collaboration",
  "landing.f.agent.d": "@-mention to dispatch an item to an agent — results written back",
  "landing.f.ai.t": "AI answers",
  "landing.f.ai.d": "Questions go to AI instantly (web search included); exploration items go to an Agent that digs in and writes findings back",
} satisfies Record<keyof typeof zh, string> as Dict;

export default en;
