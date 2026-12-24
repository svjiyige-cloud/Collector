// ─── 设置面板：分类自动派发（2026-10-25 collector_3fc495c1）───
// 云端偏好两行：autoRunEnabled（用户确认开关，默认关）+ autoRunRoutes（路由
// 表 [{cat,cwd,device?}]，分类前缀 → 项目目录）。派发执行在主窗 watcher
// （lib/auto-run.ts），本组件只管配置。仅桌面端展示——只有桌面会真正派发。
//
// 编辑模型：本地草稿（每行带内部 _k 稳定 key）+ **blur 时提交**到云端。
// 不逐键 transact（打爆通道 + 他端推送拽光标）；不用「key 绑已存值」的
// 非受控法（blur 提交会重挂整行，正从分类框点向目录框时焦点被吞）——
// 草稿数组 + 稳定 key 两者都避开。
import { useEffect, useRef, useState } from "react";
import { ExecutionFields } from "@/components/agent-execution";
import { Plus, Trash2 } from "lucide-react";
import { useT } from "@/i18n";
import { useSetting } from "@/lib/settings";
import { Button } from "@unified-service/ui/components/button";
import { Label } from "@unified-service/ui/components/label";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import {
  autoRunRouteValid,
  type AutoRunRoute,
} from "@/lib/auto-run";
import { SettingCheck } from "./SettingCheck";

const inputCls =
  "w-full rounded-md border border-border bg-card/80 px-2 py-1.5 text-sm outline-none placeholder:text-muted-foreground/70 focus:ring-1 focus:ring-ring";

/** 草稿行（_k 只在本组件内做 React key，提交时剥掉）。 */
type DraftRow = AutoRunRoute & { _k: string };
let keySeq = 0;
const newKey = () => `r${++keySeq}`;

const cleanRoute = (r: AutoRunRoute): AutoRunRoute => {
  const cat = (r.cat ?? "").trim().replace(/^\/+|\/+$/g, "");
  const cwd = (r.cwd ?? "").trim();
  const device = (r.device ?? "").trim();
  return { cat, cwd, ...(device ? { device } : {}), ...(r.execution ? { execution: r.execution } : {}) };
};
const toDraft = (list: AutoRunRoute[]): DraftRow[] =>
  list.map((r) => ({ ...cleanRoute(r), _k: newKey() }));
const toRoutes = (draft: DraftRow[]): AutoRunRoute[] =>
  draft.map((r) =>
    cleanRoute({
      execution: r.execution,
      cat: r.cat,
      cwd: r.cwd,
      ...(r.device ? { device: r.device } : {}),
    })
  );

export function AutoRunSetting() {
  const [on, setOn] = useSetting<boolean>("autoRunEnabled", false);
  const [routes, setRoutes] = useSetting<AutoRunRoute[]>("autoRunRoutes", []);
  const { t } = useT();
  const cloud = Array.isArray(routes) ? routes : [];
  const cloudKey = JSON.stringify(cloud);
  const [draft, setDraft] = useState<DraftRow[]>(() => toDraft(cloud));
  const draftRef = useRef(draft);
  // 每次渲染同步 ref：外部（他端）重建草稿走 setDraft 直调，不走 apply——
  // 不在这里回灌的话，之后的 blur 提交会拿旧草稿把云端覆盖回去
  draftRef.current = draft;
  const apply = (next: DraftRow[]) => {
    draftRef.current = next; // 同步更新：blur 提交读到的是最新草稿
    setDraft(next);
  };
  // 云端值变化（他端改路由 / 首次拉到）→ 重建草稿；本地已有未提交改动时
  // 不覆盖（比较对象是草稿，等于等云端回推自己的提交时不重建）
  useEffect(() => {
    const draftKey = JSON.stringify(toRoutes(draftRef.current));
    if (draftKey !== cloudKey) setDraft(toDraft(cloud));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudKey]);

  const patch = (i: number, p: Partial<AutoRunRoute>) =>
    apply(draftRef.current.map((r, j) => (j === i ? { ...r, ...p } : r)));
  /** blur 提交（空行/非法行也照存——刷新后仍可见可改，派发侧过滤）。 */
  const commit = () => setRoutes(toRoutes(draftRef.current));
  const remove = (i: number) => {
    const next = draftRef.current.filter((_, j) => j !== i);
    apply(next);
    setRoutes(toRoutes(next));
  };
  const add = () => apply([...draftRef.current, { cat: "", cwd: "", _k: newKey() }]);

  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.ai.autoRun.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.ai.autoRun.desc")}
      </p>
      <SettingCheck checked={on} onChange={(v) => setOn(v)}>
        {t("settings.ai.autoRun.check")}
      </SettingCheck>
      <div className="mt-1 flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">{t("settings.ai.autoRun.routes")}</span>
        {draft.length === 0 && (
          <p className="text-xs text-muted-foreground">
            {t("settings.ai.autoRun.empty")}
          </p>
        )}
        {draft.map((r, i) => (
          <div
            key={r._k}
            className="flex flex-col gap-1.5 rounded-lg border border-border bg-card/50 p-2"
          >
            <div className="flex items-center gap-1.5">
              <input
                {...NO_IME_SUGGEST}
                value={r.cat}
                placeholder={t("settings.ai.autoRun.cat")}
                aria-label={t("settings.ai.autoRun.catAria")}
                className={inputCls}
                onChange={(e) => patch(i, { cat: e.target.value })}
                onBlur={commit}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                }}
              />
              <button
                type="button"
                aria-label={t("settings.ai.autoRun.removeAria")}
                onClick={() => remove(i)}
                className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
              >
                <Trash2 className="size-4" />
              </button>
            </div>
            <input
              {...NO_IME_SUGGEST}
              value={r.cwd}
              placeholder="/home/ubuntu/projects/xxx"
              aria-label={t("settings.ai.autoRun.cwdAria")}
              className={inputCls}
              onChange={(e) => patch(i, { cwd: e.target.value })}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
            />
            <input
              {...NO_IME_SUGGEST}
              value={r.device ?? ""}
              placeholder={t("settings.ai.autoRun.device")}
              aria-label={t("settings.ai.autoRun.deviceAria")}
              className={inputCls}
              onChange={(e) => patch(i, { device: e.target.value })}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
            />
            <div onBlur={commit}>
              <ExecutionFields value={r.execution} onChange={execution => { patch(i, { execution }); commit(); }} />
            </div>
            {!autoRunRouteValid(r) && (
              <p className="text-xs text-destructive">
                {t("settings.ai.autoRun.invalid", { hint: t("ui.remotePath") })}
              </p>
            )}
          </div>
        ))}
        <Button variant="outline" size="sm" className="mt-1 w-fit" onClick={add}>
          <Plus className="size-4" /> {t("settings.ai.autoRun.add")}
        </Button>
        <p className="text-xs leading-snug text-muted-foreground">
          {t("settings.ai.autoRun.footer", { hint: t("ui.remotePath") })}
        </p>
      </div>
    </div>
  );
}
