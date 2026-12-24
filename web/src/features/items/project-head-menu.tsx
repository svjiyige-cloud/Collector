// ─── 公共收集箱组头·触屏三点菜单（2026-11-21 collector_9d259e10「这些
//     按钮在移动端要收起来啊，收成那种三点菜单嘛，不要全部横排在一起，
//     只有一些常用的可以放上来」）───
// 窄屏横排管理图标把频道名挤成一条缝——触屏组头只留「添加」常驻 +
// chevron，改名/成员管理/改绑仓库/路由视野/停用五项收进本菜单（icon +
// 文字标签）。显示条件与桌面横排同判定（创建者/team 主，调用方在
// g.project && mine && me 时才挂载——条件全不满足菜单整体不出现）。
// Base UI Menu 内建进出场动画（fade+zoom，data-closed 播完才卸载）——
// 满足 UI 动画化纪律无需 useExitKeep；触屏首项 :focus 高亮已被
// index.css 全局压掉、弹层出现即清 toast 的白名单也已含 dropdown-menu
// （docs/claude/web-ui.md），零额外配置。
import { Archive, FolderPen, MoreHorizontal, RadioTower, SquarePen, UserCog } from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@unified-service/ui/components/dropdown-menu";
import { cn } from "@unified-service/ui/lib/utils";
import { setProjectRouterVisible, type Project } from "./projects";

export function ProjectHeadMenu({
	project,
	count,
	onMembersEdit,
	onRename,
	onRepoEdit,
	onArchive,
}: {
	project: Project;
	/** 组内条目数（停用确认文案用，与桌面停用钮同参）。 */
	count: number;
	/** 成员管理：ProjectsGroups 侧开 MembersEditDialog（弹窗单显互斥在调用方）。 */
	onMembersEdit: (p: Project) => void;
	/** 改收集箱名（2026-12-11 collector_5b0de7e0）：ProjectsGroups 侧开
	 *  RenameProjectDialog。 */
	onRename: (p: Project) => void;
	/** 补绑/改绑仓库：ProjectsGroups 侧开改绑弹窗。 */
	onRepoEdit: (p: Project) => void;
	/** 停用收集箱（破坏性，确认在 Main 侧）；未传则停用项不渲染。 */
	onArchive?: (p: Project, count: number) => void;
}) {
	const { t } = useT();
	// 云端路由视野点亮态（与桌面 RadioTower 钮同口径：开 = primary 色，
	// aria-pressed 语义保留；轻开关直接切换 + toast，不走弹窗）
	const visionOn = project.routerVisible === true;
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<button
						type="button"
						aria-label={t("projects.moreBtn")}
						title={t("projects.moreBtn")}
						// 触屏恒显 opacity-60（同「添加」钮的常驻形态）
						className="shrink-0 rounded-lg p-1.5 text-muted-foreground/70 opacity-60 transition-all hover:bg-muted hover:text-foreground"
					/>
				}
			>
				<MoreHorizontal className="size-3.5" />
			</DropdownMenuTrigger>
			{/* align=end 靠右缘弹出：菜单在组头最右段，向左展开不溢出屏 */}
			<DropdownMenuContent align="end">
				<DropdownMenuItem onClick={() => onRename(project)}>
					<FolderPen className="size-4" />
					{t("projects.renameBtn")}
				</DropdownMenuItem>
				<DropdownMenuItem onClick={() => onMembersEdit(project)}>
					<UserCog className="size-4" />
					{t("projects.membersEditBtn")}
				</DropdownMenuItem>
				<DropdownMenuItem onClick={() => onRepoEdit(project)}>
					<SquarePen className="size-4" />
					{project.repo ? t("projects.repoEditBtn") : t("projects.repoBindBtn")}
				</DropdownMenuItem>
				<DropdownMenuItem
					aria-pressed={visionOn}
					onClick={() => {
						setProjectRouterVisible(project, !visionOn);
						toast.success(
							visionOn
								? t("projects.routeVisionOff", { name: project.name })
								: t("projects.routeVisionOn", { name: project.name })
						);
					}}
				>
					<RadioTower className={cn("size-4", visionOn && "text-primary")} />
					{t("projects.routeVisionBtn")}
					{/* 开启态尾点标记（触屏无 hover title，点亮不只靠图标变色） */}
					{visionOn && (
						<span className="ml-auto size-1.5 shrink-0 rounded-full bg-primary" />
					)}
				</DropdownMenuItem>
				{onArchive && (
					<DropdownMenuItem
						variant="destructive"
						onClick={() => onArchive(project, count)}
					>
						<Archive className="size-4" />
						{t("projects.archiveBtn")}
					</DropdownMenuItem>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
