// English dictionary — key set must mirror zh/catdesc.ts (satisfies → 漏译编译报错).
import type { Dict } from "../../types";
import zh from "../zh/catdesc";

const en = {
  "catdesc.savedManual": "Description saved (AI won't overwrite it)",
  "catdesc.placeholder": "What this category collects, its content traits — leave empty for AI to learn from samples",
  "catdesc.manual": "Manually maintained",
  "catdesc.aiLearned": "AI-learned · {n} samples",
  "catdesc.lastLearned": " · last {t}",
  "catdesc.editAria": "Edit description",
  "catdesc.viewLogAria": "View learning log",
  "catdesc.viewLogTitle": "How this description was generated",
  "catdesc.relearnAria": "Re-learn with AI",
  "catdesc.relearnTitle": "Re-learn with AI (model / samples / prompt adjustable)",
  "catdesc.addHint": "+ Add category description (guides AI sorting, or let AI learn from samples)",

  "catdesc.logTitle": "Learning log — {cat}",
  "catdesc.logDesc": "How this description was generated — input samples, raw model output and timing",

  "catdesc.relearnOk": "AI re-learned",
  "catdesc.relearnFail": "Learning failed (not enough samples or network)",

  "catdesc.settingsTitle": "AI learning settings",
  "catdesc.settingsDesc":
    "The description of \"{cat}\" is summarized by a model from manual samples — model, sample count and prompt are all adjustable; changes sync to the cloud (and apply to auto learning)",
  "catdesc.model": "Model",
  "catdesc.sampleLimit": "Initial sample limit",
  "catdesc.nItems": "{n}",
  "catdesc.threshold": "Thresholds",
  "catdesc.paramMin": "Min samples",
  "catdesc.paramMinHint": "no learning below this",
  "catdesc.paramGap": "Incremental trigger",
  "catdesc.paramGapHint": "re-learn after this many new samples",
  "catdesc.paramCheckN": "Cross-check items",
  "catdesc.paramCheckNHint": "max existing items per check",
  "catdesc.paramConf": "Check confidence %",
  "catdesc.paramConfHint": "mismatch logging threshold",
  "catdesc.prompt": "System prompt",
  "catdesc.resetPrompt": "Reset",

  "catdesc.checkDone": "Cross-check done — results in the learning log",
  "catdesc.checkFail": "Cross-check failed (no description/samples or network)",
  "catdesc.checking": "Checking…",
  "catdesc.checkBtn": "Cross-check (test only)",
  "catdesc.learning": "Learning…",
  "catdesc.learnBtn": "Start learning",
} satisfies Record<keyof typeof zh, string> as Dict;

export default en;
