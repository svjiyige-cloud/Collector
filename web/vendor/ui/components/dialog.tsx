"use client";

import { useT } from "@unified-service/i18n/react";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Button } from "@unified-service/ui/components/button";
import { cn } from "@unified-service/ui/lib/utils";
import { XIcon } from "lucide-react";
import type * as React from "react";

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
	return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
	return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
	return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
	return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogOverlay({
	className,
	...props
}: DialogPrimitive.Backdrop.Props) {
	return (
		<DialogPrimitive.Backdrop
			className={cn(
				"fixed inset-0 z-50 bg-black/30 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0 supports-backdrop-filter:backdrop-blur-sm dark:supports-backdrop-filter:backdrop-brightness-[0.55]",
				className
			)}
			data-slot="dialog-overlay"
			{...props}
			// 蒙层点击不沿 React 树上冒（2026-10-24 collector_3e03a806 用户
			// 定调「防止点击穿透就好」——portal 事件沿组件树冒泡，蒙层是
			// Dialog 树的子、卡片是 Dialog 树的父链，不拦则「点蒙层关弹窗」
			// 的同一 click 会到达卡片/按钮 = 幽灵点击。DOM 冒泡蒙层本就到
			// body 为止（卡片在 #root），React 合成树是唯一穿透路径，源头
			// 杀。Base UI 的 outside 关闭判定在 document 原生层先于此跑，
			// stopPropagation 不影响关闭。
			onClick={(e) => e.stopPropagation()}
		/>
	);
}

function DialogContent({
	className,
	children,
	showCloseButton = true,
	...props
}: DialogPrimitive.Popup.Props & { showCloseButton?: boolean }) {
	const { t } = useT();
	return (
		<DialogPortal>
			<DialogOverlay />
			<DialogPrimitive.Popup
				className={cn(
					// max-h 与宽度 w-[calc(100vw-2rem)] 对称（dvh 适配移动端动态视口）；
					// 内容超高时自身可滚（兜底——长内容弹窗应改用 ScrollableDialogContent
					// 的内层滚动，关闭按钮不随滚、滚动条沿圆弧）。细滚动条样式缓解
					// 滚动条穿透 rounded 圆角的观感（同 DialogScrollArea 那套）。
					// 🚨 2026-10-31 事故回补：这串兜底一度被删，pay-dialog 等「直接用
					// DialogContent 靠自身滚动」的消费方立即失去滚动（弹窗内容被裁死、
					// 底部按钮点不到）——ui 是共享包，admin/dash 两端同时中招。删兜底
					// 前 必须先迁移完全部直用消费方，恢复于此。
					"fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto overscroll-contain rounded-4xl border bg-popover bg-clip-padding p-6 text-popover-foreground text-sm shadow-xl outline-hidden transition duration-200 ease-in-out [scrollbar-color:var(--color-border)_transparent] [scrollbar-width:thin] data-ending-style:opacity-0 data-starting-style:opacity-0 sm:w-full",
					className
				)}
				data-slot="dialog-content"
				{...props}
			>
				{children}
				{showCloseButton && (
					<DialogPrimitive.Close
						data-slot="dialog-close"
						render={
							<Button
								// z-30（2026-11-23 反馈墙实锤）：sticky header（z-10 + 半透明底）
								// 会盖住无 z 的关闭按钮——「弹窗没有关闭按钮」实为层级被压。
								// 关闭按钮恒在弹窗内容之上。
								className="absolute top-4 right-4 z-30 bg-secondary"
								size="icon-sm"
								variant="ghost"
							/>
						}
					>
						<XIcon />
						<span className="sr-only">{t("common.close")}</span>
					</DialogPrimitive.Close>
				)}
			</DialogPrimitive.Popup>
		</DialogPortal>
	);
}

/**
 * 弹窗内层滚动区（细滚动条样式内聚，flex-1 撑满）。
 * 圆角弹窗里滚动必须放这一层，不能直接挂在 DialogContent 上——
 * 同层时滚动条矩形会穿透 rounded 圆角（底端外溢数 px），视觉上「超出弹窗」。
 */
function DialogScrollArea({
	className,
	...props
}: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"min-w-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-color:var(--color-border)_transparent] [scrollbar-width:thin] [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-border [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar]:w-1.5",
				className
			)}
			data-slot="dialog-scroll-area"
			{...props}
		/>
	);
}

/**
 * 长内容弹窗：DialogContent 只负责圆角裁剪（overflow-hidden），
 * 滚动下放内层 DialogScrollArea，滚动条沿圆弧收尾不穿透。
 * 默认 max-h-[90vh]，className 可覆盖；contentClassName 传给滚动层。
 */
function ScrollableDialogContent({
	className,
	contentClassName,
	children,
	...props
}: DialogPrimitive.Popup.Props & {
	showCloseButton?: boolean;
	contentClassName?: string;
}) {
	return (
		<DialogContent
			className={cn("max-h-[90vh] overflow-hidden", className)}
			{...props}
		>
			<DialogScrollArea className={contentClassName}>
				{children}
			</DialogScrollArea>
		</DialogContent>
	);
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn("flex flex-col gap-1.5 pb-4", className)}
			data-slot="dialog-header"
			{...props}
		/>
	);
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
	return (
		<div
			className={cn(
				"mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end",
				className
			)}
			data-slot="dialog-footer"
			{...props}
		/>
	);
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
	return (
		<DialogPrimitive.Title
			className={cn("font-medium text-foreground text-lg", className)}
			data-slot="dialog-title"
			{...props}
		/>
	);
}

function DialogDescription({
	className,
	...props
}: DialogPrimitive.Description.Props) {
	return (
		<DialogPrimitive.Description
			className={cn("text-muted-foreground text-sm", className)}
			data-slot="dialog-description"
			{...props}
		/>
	);
}

export {
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogPortal,
	DialogScrollArea,
	DialogTitle,
	DialogTrigger,
	ScrollableDialogContent,
};
