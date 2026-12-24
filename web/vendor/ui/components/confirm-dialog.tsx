"use client";

import { useT } from "@unified-service/i18n/react";

import { Button } from "@unified-service/ui/components/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@unified-service/ui/components/dialog";
import { type ReactNode, useEffect, useState } from "react";

/** confirmDialog / alertDialog 的参数；简写传字符串时作为标题 */
export interface ConfirmDialogOptions {
	/** 取消按钮文案，默认「取消」（alertDialog 无取消按钮） */
	cancelText?: string;
	/** 确认按钮文案，默认「确定 / 知道了」 */
	confirmText?: string;
	/** 补充说明（可选） */
	description?: ReactNode;
	/** 危险操作：确认按钮红色 */
	destructive?: boolean;
	title: ReactNode;
}

interface PendingRequest extends ConfirmDialogOptions {
	id: number;
	mode: "alert" | "confirm";
	resolve: (ok: boolean) => void;
}

const CLOSE_ANIMATION_MS = 250;

let nextId = 1;
let openRequest: ((request: PendingRequest) => void) | null = null;

function requestDialog(
	mode: PendingRequest["mode"],
	opts: ConfirmDialogOptions | string
): Promise<boolean> {
	const options: ConfirmDialogOptions =
		typeof opts === "string" ? { title: opts } : opts;
	return new Promise((resolve) => {
		if (!openRequest) {
			// Host 未挂载时回退原生弹窗，避免确认流程静默失效
			window.alert(String(options.title));
			resolve(mode === "alert");
			return;
		}
		openRequest({ ...options, id: nextId++, mode, resolve });
	});
}

/** Promise 化确认弹窗（替代原生 confirm），resolve true = 用户确认 */
export function confirmDialog(opts: ConfirmDialogOptions | string) {
	return requestDialog("confirm", opts);
}

/** Promise 化消息弹窗（替代原生 alert），只有确认按钮 */
export function alertDialog(opts: ConfirmDialogOptions | string) {
	return requestDialog("alert", opts).then(() => undefined);
}

/**
 * 挂在各应用根布局，为 confirmDialog / alertDialog 提供渲染宿主；
 * 未挂载时两者回退原生弹窗。
 */
export function ConfirmDialogHost() {
	const { t } = useT();
	const [pending, setPending] = useState<PendingRequest | null>(null);
	const [open, setOpen] = useState(false);

	useEffect(() => {
		openRequest = (request) => {
			setPending(request);
			setOpen(true);
		};
		return () => {
			openRequest = null;
		};
	}, []);

	const settle = (ok: boolean) => {
		setOpen(false);
		pending?.resolve(ok);
		// 收尾动画结束后清内容；期间若来了新请求则保留新的
		const settledId = pending?.id;
		window.setTimeout(() => {
			setPending((prev) => (prev?.id === settledId ? null : prev));
		}, CLOSE_ANIMATION_MS);
	};

	const isAlert = pending?.mode === "alert";

	return (
		<Dialog
			onOpenChange={(nextOpen) => {
				if (!nextOpen) settle(false);
			}}
			open={open}
		>
			<DialogContent showCloseButton={false}>
				<DialogHeader>
					<DialogTitle>{pending?.title}</DialogTitle>
					{pending?.description ? (
						<DialogDescription>{pending.description}</DialogDescription>
					) : null}
				</DialogHeader>
				<DialogFooter>
					{isAlert ? null : (
						<Button onClick={() => settle(false)} variant="secondary">
							{pending?.cancelText ?? t("common.cancel")}
						</Button>
					)}
					<Button
						onClick={() => settle(true)}
						variant={pending?.destructive ? "destructive" : "default"}
					>
						{pending?.confirmText ?? (isAlert ? t("remind.gotIt") : t("common.confirm"))}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
