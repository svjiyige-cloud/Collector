// English dictionary — key set must mirror zh/importing.ts (satisfies → 漏译编译报错).
import type { Dict } from "../../types";
import zh from "../zh/importing";

const en = {
  "imp.importedN": "Imported {n} items",
  "imp.imgSuffix": " ({n} images {state})",
  "imp.imgMoving": "relocating in background",
  "imp.imgKeep": "links kept",

  "imp.title": "Bulk import",
  "imp.copySource": "Copy source",
  "imp.copiedSource": "Source copied",
  "imp.copied": "Copied",
  "imp.copyFail": "Copy failed",
  "imp.placeholder": "Paste content, separate items with a line containing only --…\n\n# heading becomes the title, #tags auto-extracted",
  "imp.separator": "Separator",
  "imp.detected": "{n} found",
  "imp.remove": "Exclude",
  "imp.importN": "Import {n}",
  "imp.importShort": "Import",
  "imp.editTitle": "Edit item",

  "reloc.offlineToast": "Offline — {n} images kept as links",
  "reloc.startToast": "Relocating {n} images in background",
  "reloc.doneToast": "Images relocated ({n})",
  "reloc.allFail": "All relocations failed ({n}) — original links kept",
  "reloc.partial": "{n} relocated, {m} failed (links kept)",
} satisfies Record<keyof typeof zh, string> as Dict;

export default en;
