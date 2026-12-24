import { useCallback } from "react";
import { toast } from "sonner";
import { useFlags } from "@/lib/state-records";
import { useT } from "@/i18n";

export function useSharedHidden() {
  return useFlags("shareHidden").ids;
}

function useChangeShared() {
  const {t} = useT();
  const {ids: hidden, save} = useFlags("shareHidden");
  return useCallback((ids: string[], hide: boolean, batch: boolean) => {
    const changed = [...new Set(ids)].filter(id => hidden.has(id) !== hide);
    if (!changed.length) return;
    save(changed, hide);
    toast.success(batch ? t("main.sharedHiddenNToast", {n: changed.length})
      : hide ? t("main.sharedHiddenToast") : t("main.sharedUnhiddenToast"), {
      action: {label: t("actions.undo"), onClick: () => save(changed, !hide)},
      duration: 6000,
    });
  }, [hidden, save, t]);
}
export function useHideShared() {
  const change = useChangeShared();
  return useCallback((id: string) => change([id], true, false), [change]);
}
export function useHideSharedMany() {
  const change = useChangeShared();
  return useCallback((ids: string[]) => change(ids, true, true), [change]);
}
export function useUnhideShared() {
  const change = useChangeShared();
  return useCallback((id: string) => change([id], false, false), [change]);
}

// 只移除本人收件视图，保留发送者原件。
export function useSharedRemoved() {
  return useFlags("shareRemoved").ids;
}
export function useRemoveShared() {
  const {t} = useT();
  const {save} = useFlags("shareRemoved");
  return useCallback((id: string) => {
    save([id], true);
    toast.info(t("main.sharedRemovedToast"));
  }, [save, t]);
}
