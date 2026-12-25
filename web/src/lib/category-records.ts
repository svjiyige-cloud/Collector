import { useEffect, useMemo } from "react";
import { syncDescChanges, type CatDesc } from "./category-descriptions";
import { useSetting } from "@/lib/settings";
import { useRecords } from "./state-records";

export function useCatDescs() {
  const [legacy] = useSetting<Record<string, CatDesc>>("categoryDesc", {});
  const { records, save } = useRecords<CatDesc | null>("categoryDesc");
  useEffect(() => syncDescChanges(records), [records]);
  const merged = useMemo(() => {
    const all = { ...legacy };
    for (const [key, desc] of records) {
      if (desc) all[key] = desc;
      else delete all[key];
    }
    return all;
  }, [legacy, records]);
  function change(next: Record<string, CatDesc>) {
    for (const key of new Set([...Object.keys(merged), ...Object.keys(next)])) {
      if (merged[key] !== next[key]) save([key], next[key] ?? null);
    }
  }
  return [merged, change] as const;
}
