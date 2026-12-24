// ─── 公共收集箱弹窗组（2026-11-20 拆自 ProjectsGroups——行数守卫）───
// 新建收集箱 / 频道成员管理两个自包含 Dialog（状态内聚，业务写库走
// projects.ts 域函数 + toast；视图页不是弹窗，不违反弹窗单显规矩——
// 调用方保证同一时刻只挂一个）。Esc 关闭、Enter 提交。
import { useState } from "react";
import { useT } from "@/i18n";
import { toast } from "sonner";
import { Button } from "@unified-service/ui/components/button";
import { Dialog, DialogContent, DialogTitle } from "@unified-service/ui/components/dialog";
import { MemberChips } from "./project-members-chips";
import {
	createProject,
	renameProject,
	setProjectMembers,
	notifyProjectMembersAdded,
	type Project,
} from "./projects";

/** 新建公共收集箱（2026-11-14 collector_f822e1d2「弹窗输入」；2026-11-20
 *  collector_80ea40d8 频道化）：收集箱名 + GitHub 仓库（可选）+ 成员圈
 *  （可选——不选 = 全员开放）。失败 toast 分岔（dupName/badRepo）；成功
 *  回调 onCreated 后自行关闭由父卸载。 */
export function CreateProjectDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated?: (p: Project) => void;
}) {
  const { t } = useT();
  const [name, setName] = useState("");
  const [repo, setRepo] = useState("");
  const [memberSel, setMemberSel] = useState<Set<string>>(new Set());
  const submit = () => {
    const n = name.trim();
    if (!n) return; // 按钮 disabled 已守，键盘 Enter 兜底（repo 可选不挡）
    const r = createProject(n, repo, [...memberSel]);
    if (!r.ok) {
      toast.error(
        t(
          r.reason === "dupName"
            ? "projects.dupName"
            : r.reason === "badRepo"
              ? "projects.badRepo"
              : "projects.nameRequired"
        )
      );
      return;
    }
    // 建频道即拉成员 → 给每个成员发横幅引导通知（2026-11-20 collector_
    // 9Lt9xbvm；fire-and-forget，失败静默）
    if (memberSel.size > 0) void notifyProjectMembersAdded(r.project, [...memberSel]);
    toast.success(t("projects.created", { name: r.project.name }));
    onCreated?.(r.project);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(v) => (v ? undefined : onClose())}>
      <DialogContent>
        <DialogTitle>{t("projects.new")}</DialogTitle>
        <input
          autoFocus
          value={name}
          maxLength={40}
          placeholder={t("projects.namePlaceholder")}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
            e.stopPropagation(); // 视图级 Esc（回首页）让位弹窗
          }}
          className="mt-3 h-9 w-full rounded-lg border bg-background px-2.5 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
        <input
          value={repo}
          maxLength={300}
          placeholder={t("projects.repoPlaceholder")}
          onChange={(e) => setRepo(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
            e.stopPropagation();
          }}
          className="mt-2 h-9 w-full rounded-lg border bg-background px-2.5 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
        <p className="mt-1.5 text-xs text-muted-foreground">{t("projects.repoHint")}</p>
        {/* 频道成员圈（可选）：不选 = 全员开放；chips 点选切换 */}
        <div className="mt-3">
          <p className="text-xs font-medium text-muted-foreground">{t("projects.membersLabel")}</p>
          <MemberChips
            selected={memberSel}
            onToggle={(uid) =>
              setMemberSel((prev) => {
                const next = new Set(prev);
                if (next.has(uid)) next.delete(uid);
                else next.add(uid);
                return next;
              })
            }
          />
          <p className="mt-1.5 text-xs text-muted-foreground">{t("projects.membersHint")}</p>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button size="sm" onClick={submit} disabled={!name.trim()}>
            {t("projects.create")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** 改收集箱名（2026-12-11 collector_5b0de7e0「要允许改名」）：单输入框
 *  预填当前名（聚焦全选——改名常是整体覆盖），空名/重名 toast 分岔（dupName
 *  与新建同款文案）；入口仅创建者/team 主（调用方把关，行级权限也会拒
 *  越改）。 */
export function RenameProjectDialog({
  project,
  onClose,
}: {
  project: Project;
  onClose: () => void;
}) {
  const { t } = useT();
  const [name, setName] = useState(project.name);
  const submit = () => {
    const r = renameProject(project, name);
    if (!r.ok) {
      toast.error(r.reason === "dupName" ? t("projects.dupName") : t("projects.nameRequired"));
      return;
    }
    toast.success(t("projects.renamed", { name: r.name }));
    onClose();
  };
  return (
    <Dialog open onOpenChange={(v) => (v ? undefined : onClose())}>
      <DialogContent>
        <DialogTitle>{t("projects.renameTitle", { name: project.name })}</DialogTitle>
        <input
          autoFocus
          value={name}
          maxLength={40}
          placeholder={t("projects.namePlaceholder")}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
            e.stopPropagation(); // 视图级 Esc（回首页）让位弹窗
          }}
          className="mt-3 h-9 w-full rounded-lg border bg-background px-2.5 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button size="sm" onClick={submit} disabled={!name.trim()}>
            {t("common.save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** 频道成员管理（2026-11-20 collector_80ea40d8「可以选择加入成员」）：chips
 *  预选当前成员；保存 = setProjectMembers（清空选中集 = 恢复全员开放）；
 *  入口仅创建者/team 主（调用方把关）。 */
export function MembersEditDialog({
  project,
  onClose,
}: {
  project: Project;
  onClose: () => void;
}) {
  const { t } = useT();
  const [sel, setSel] = useState<Set<string>>(new Set(project.members ?? []));
  const submit = () => {
    // 拉新成员 → 给新增者发横幅引导通知（2026-11-20 collector_311357a6：
    // diff 本次新增的 uid；fire-and-forget，失败静默不影响保存）
    const prev = new Set(project.members ?? []);
    const added = [...sel].filter((u) => !prev.has(u));
    if (added.length > 0) void notifyProjectMembersAdded(project, added);
    setProjectMembers(project, [...sel]);
    toast.success(t("projects.membersSaved", { name: project.name }));
    onClose();
  };
  return (
    <Dialog open onOpenChange={(v) => (v ? undefined : onClose())}>
      <DialogContent>
        <DialogTitle>{t("projects.membersEditTitle", { name: project.name })}</DialogTitle>
        <MemberChips
          selected={sel}
          onToggle={(uid) =>
            setSel((prev) => {
              const next = new Set(prev);
              if (next.has(uid)) next.delete(uid);
              else next.add(uid);
              return next;
            })
          }
        />
        <p className="mt-1.5 text-xs text-muted-foreground">{t("projects.membersHint")}</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button size="sm" onClick={submit}>
            {t("common.save")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
