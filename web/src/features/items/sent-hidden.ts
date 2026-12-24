import { useCallback } from "react";
import { toast } from "sonner";
import { useFlags } from "@/lib/state-records";
import { useT } from "@/i18n";

export function useSentHidden() {
  return useFlags("sentHidden").ids;
}

function useChangeSent() {
  const {t} = useT();
  const {ids: hidden, save} = useFlags("sentHidden");
  return useCallback((ids: string[], hide: boolean, batch: boolean) => {
    const changed = [...new Set(ids)].filter(id => hidden.has(id) !== hide);
    if (!changed.length) return;
    save(changed, hide);
    toast.success(batch ? t("main.sentHiddenNToast", {n: changed.length})
      : hide ? t("main.sentHiddenToast") : t("main.sentUnhiddenToast"), {
      action: {label: t("actions.undo"), onClick: () => save(changed, !hide)},
      duration: 6000,
    });
  }, [hidden, save, t]);
}
export function useHideSent() {
  const change = useChangeSent();
  return useCallback((id: string) => change([id], true, false), [change]);
}
export function useHideSentMany() {
  const change = useChangeSent();
  return useCallback((ids: string[]) => change(ids, true, true), [change]);
}
export function useUnhideSent() {
  const change = useChangeSent();
  return useCallback((id: string) => change([id], false, false), [change]);
}
