// ─── 频道成员多选 chips（2026-11-20 collector_80ea40d8「公共收集箱可以选择
//     加入成员」）───
// 新建收集箱与组头成员管理两弹窗共用的成员选择器。名单 = 平台成员表
// （本地快照秒开 + 挂载后台刷新——members-view 同款链路），排除自己
// （创建者/管理入口者恒有权限，无需入列）；点击 chip 切换选中。空选集
// = 全员开放频道（调用方 hint 说明），选中集落 projects.members 数组。
import { useEffect, useState } from "react";
import { useT } from "@/i18n";
import { myUid } from "@/lib/platform-auth";
import { cn } from "@unified-service/ui/lib/utils";
import { MemberAvatar } from "@/components/member-avatar";
import { fetchMembersData, memberDisplayName, readMembersCache, type MemberRow } from "./share";

export function MemberChips({
  selected,
  onToggle,
}: {
  selected: Set<string>;
  onToggle: (uid: string) => void;
}) {
  const { t } = useT();
  const me = myUid();
  const [rows, setRows] = useState<MemberRow[]>(() => readMembersCache()?.members ?? []);
  useEffect(() => {
    let alive = true;
    void fetchMembersData()
      .then((d) => alive && setRows(d.members))
      .catch(() => {}); // 离线/未登录：保持本地快照（空名单 = 提示无可加）
    return () => {
      alive = false;
    };
  }, []);
  const others = rows.filter((m) => m.account_id !== me);
  if (others.length === 0) {
    return (
      <p className="mt-2 text-xs text-muted-foreground">{t("projects.membersEmpty")}</p>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {others.map((m) => {
        const on = selected.has(m.account_id);
        return (
          <button
            key={m.account_id}
            type="button"
            onClick={() => onToggle(m.account_id)}
            className={cn(
              "pill-in flex items-center gap-1.5 rounded-full border py-1 pr-2.5 pl-1 text-xs transition-colors",
              on
                ? "border-primary/60 bg-primary/10 text-foreground"
                : "border-border bg-background text-muted-foreground hover:bg-muted"
            )}
          >
            {/* 成员头像（2026-11-20 collector_45408dd8「管理成员弹窗那边，
                要能看到成员的头像」）：MemberAvatar 首字母色块兜底（离线
                快照无头像也能认人） */}
            <MemberAvatar
              name={memberDisplayName(m)}
              avatarUrl={m.avatar_url ?? null}
              className="size-4.5"
            />
            {memberDisplayName(m)}
          </button>
        );
      })}
    </div>
  );
}
