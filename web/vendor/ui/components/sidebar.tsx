// 拆分自原 sidebar.tsx（725 行，2026-09-23 超 550 行上限拆分）：Provider/上下文/Sidebar 本体 → sidebar-provider.tsx；
// Trigger/Rail/Inset/Input/Header/Footer/Separator/Content → sidebar-primitives.tsx；Group 族 → sidebar-group.tsx；
// Menu 族 → sidebar-menu.tsx。本文件保持原路径与全部导出（re-export 聚合），对外接口不变。

export {
	SidebarGroup,
	SidebarGroupAction,
	SidebarGroupContent,
	SidebarGroupLabel,
} from "./sidebar-group";
export {
	SidebarMenu,
	SidebarMenuAction,
	SidebarMenuBadge,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuSkeleton,
	SidebarMenuSub,
	SidebarMenuSubButton,
	SidebarMenuSubItem,
} from "./sidebar-menu";
export {
	SidebarContent,
	SidebarFooter,
	SidebarHeader,
	SidebarInput,
	SidebarInset,
	SidebarRail,
	SidebarSeparator,
	SidebarTrigger,
} from "./sidebar-primitives";
export { Sidebar, SidebarProvider, useSidebar } from "./sidebar-provider";
