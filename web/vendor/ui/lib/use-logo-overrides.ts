"use client";

import type { LogoOverride } from "@unified-service/config/logo-overrides";
import { useEffect } from "react";
import { setRuntimeLogoOverrides } from "./favicon";

/**
 * 站点 logo 运行时覆盖订阅（favicon.ts runtime 层的注入端）。
 * 在 app 常驻层（admin AdminLayout / user-dashboard Providers）挂一次，
 * InstantDB logoOverrides 表变化 → setRuntimeLogoOverrides → favicon 链
 * （buildFaviconUrl / faviconSources / faviconFilterClass）实时生效，消费点零改动。
 */
export function useLogoOverrideSync(db: LogoOverrideDbLike): void {
	const { data } = db.useQuery({ logoOverrides: {} });
	useEffect(() => {
		// data.<entity> 形状双兼容：官方 SDK = id-map（Record），unified-realtime 门面 = 行数组；
		// Object.values 对两者都得到行列表
		const rows = Object.values(
			(
				data as
					| {
							logoOverrides?:
								| Record<string, LogoOverrideRow>
								| LogoOverrideRow[];
					  }
					| null
					| undefined
			)?.logoOverrides ?? {}
		);
		const map: Record<string, LogoOverride | null> = {};
		for (const r of rows) {
			if (!r.domain) continue;
			// url 非空 = 覆盖（整体替换内置，filterClass 不继承）；空串 = 禁用该域覆盖（含内置）
			map[r.domain] = r.url
				? {
						url: r.url,
						...(r.filterClass ? { filterClass: r.filterClass } : {}),
					}
				: null;
		}
		setRuntimeLogoOverrides(map);
	}, [data]);
}

/** InstantDB logoOverrides 行（字段均可选防御未 push schema 的窗口期） */
interface LogoOverrideRow {
	domain?: string;
	filterClass?: string;
	url?: string;
}

/** InstantDB React client 最小面（官方 SDK data 为 Record、unified-realtime 门面 data 可为 null，均满足） */
interface LogoOverrideDbLike {
	useQuery(query: unknown): {
		data?: Record<string, unknown> | Record<string, unknown[]> | null;
	};
}
