import { useVoiceLog } from "@/lib/voice-log";
// ─── 数据后处理挂载（自治副作用，Main 组装）───
// ① COS 存量迁移（lib/cos-migrate.ts）：开关开即后台跑；断网续传 = online /
//    WS 重连事件重触发。全量条目持续喂给迁移器——R2 引用可能在已解决/归档
//    条目里，且回填竞态防御依赖最新 body。
// ② 智能排版存量数据源（lib/auto-spacing.ts）：设置里开 autoSpacing 时对
//    现有条目全量格式化——Main 喂 itemsRef，设置组件触发时读最新数据。
// useSetting 哑订阅：cosImageEnabled/autoSpacingEnabled 直读 localStorage
// 镜像——新设备/新浏览器无镜像时，云端已开的开关要等用户打开一次设置面板
// 才生效（镜像此前只由设置组件写）。挂一次 useSetting：live 拉到云端值即
// 自动双写镜像，Main 挂载路径自己把镜像焐热（2026-10-05 dev 实测暴露）。
import { useEffect, useMemo, useRef } from "react";
import type { Item } from "@/lib/realtime";
import { db } from "@/lib/realtime";
import { cosImageEnabled } from "@/lib/cos";
import { attachCosMigrateItems, ensureCosMigration } from "@/lib/cos-migrate";
import { attachSpacingItems } from "@/lib/auto-spacing";
import { useSetting } from "@/lib/settings";
import { fetchMembers } from "@/features/items/share";
import { fetchTeams } from "@/lib/platform-teams";
import { REMIND_CAT, remindAutoCatEnabled } from "@/lib/cats";
import { dueOf } from "@/lib/when-parse";
// 账户数据域裁剪（2026-10-27 collector_92a8c438）：后台回填（COS 迁移/排版）
// 不得触碰别账户的条目——admin 的全量查询会拉到成员行
import { scopeItems } from "@/lib/item-scope";
// 只读分享身份（2026-11-20）：后台回填是云端写/上传——只读态一律不跑
import { isReadonlyAuth } from "@/lib/readonly-core";

export function useDataBackfills(
  items: Item[],
  resolved: Item[],
  archived: Item[]
): void {
  useSetting<boolean>("cosImage", false);
  useSetting<boolean>("autoSpacing", false);
  // 「识别时间自动归提醒」镜像焐热（2026-11-14 起云端偏好 remindAutoCat、
  // 默认关）：保存路径纯函数直读镜像——不开设置面板的端也要跟随云端值
  useSetting<boolean>("remindAutoCat", false);
  // 成员名单焐热（2026-10-25 collector_84c68653）：@提及校验（quick-mention）
  // 读 localStorage 镜像判定 @token 是否已知成员/Agent——fetchMembers 成功
  // 即写镜像，主窗挂载拉一次（5min 缓存内幂等，失败静默——离线回落旧镜像）
  useEffect(() => {
    void fetchMembers().catch(() => {});
  }, []);
  // 团队列表焐热（2026-10-29 collector_2cafd643「团队头像不生效」）：已发送
  // 视图组头/发件预览读 teams-cache 渲染团队 logo（currentTeamProfile）——
  // 缓存此前只在设置-团队面板打开时拉取，不开设置的端恒空。挂载拉一次
  // （成功即写缓存；失败静默——离线回落旧快照，fetchMembers 同款）
  useEffect(() => {
    void fetchTeams().catch(() => {});
  }, []);
  // voiceLog 镜像焐热（2026-10-08）：卡片「AI 整理」徽标的 diff 弹窗读
  // localStorage 镜像（卡片列表多实例不宜挂 live query）——镜像此前只在
  // 本端写入/设置弹窗打开时更新，跨端记录靠这里焐热跟随云端
  useVoiceLog();
  // 语音热词白名单镜像焐热（2026-10-13）：ASR（corpus）与 AI 整理
  // （提示词纠错）都读镜像——别端维护的白名单本端即时生效
  useSetting<unknown[]>("voiceHotwords", []);
  // 团队共享 Agent 开关镜像焐热（2026-11-03 collector_9ba8eb90）：@ 名单/
  // 高亮/建议（mention-targets 读 localStorage 镜像）要按它显隐——owner 在
  // 别端开关，本端 @team-agent 即时跟随（共用行，成员端同样焐热）
  useSetting<boolean>("teamAgent", false);
  const all = useMemo(
    () => [...items, ...resolved, ...archived],
    [items, resolved, archived]
  );
  // 后台任务要**全量**（R2 引用/img-pending 可能在已解决条目里——2026-09-29
  // 实锤 40 轮空转）。2026-10-14 订阅分工后已处理是「展开才拉」的订阅，渲染
  // 集不再天然全量——attach 前 queryOnce 补拉已解决全集（一次性查询不占
  // 常驻订阅；10s 节流防渲染集高频变化打爆；离线/失败退回渲染集——离线时
  // 迁移/排版本来也动不了）
  const lastPullRef = useRef(0);
  const fullRef = useRef<Item[]>([]);
  // 存量补归「提醒」只跑一轮（开关开时的首轮全量后；后续渲染集变化不再
  // 重扫——新建路径已带自动归类，此 backfill 只管存量）。开关关闭期间不
  // 烧毁标记（2026-11-14 开关化）——中途打开开关后的下一轮 attach 补跑
  const remindBackfilled = useRef(false);
  useEffect(() => {
    if (isReadonlyAuth()) return;
    let alive = true;
    (async () => {
      const now = Date.now();
      if (now - lastPullRef.current > 10_000) {
        lastPullRef.current = now;
        try {
          const { data } = await db.queryOnce({
            items: { $: { where: { resolved: true } } },
          } as const);
          fullRef.current = scopeItems(
            ((data as Record<string, Item[]>)?.items ?? []).filter(
              (i) => typeof i.body === "string"
            )
          );
        } catch {
          /* 离线：退回渲染集 */
        }
      }
      if (!alive) return;
      const byId = new Map<string, Item>();
      for (const i of all) byId.set(i.id, i);
      for (const i of fullRef.current) if (!byId.has(i.id)) byId.set(i.id, i);
      const full = [...byId.values()];
      attachCosMigrateItems(full);
      attachSpacingItems(full);
      // ③ 存量补归「提醒」（2026-10-14 系统分类上线；**2026-11-14 起受
      // remindAutoCat 开关控制、默认关**——关 = 不补归，带 dueAt 未分类条目
      // 照旧躺收集箱）：开关开时带 dueAt 且未分类的未归档条目补 category
      //——幂等（已归的不命中）。已发送/派活条目不补归（2026-10-30
      // collector_9b609c7e：发出去的不是我的提醒——存量 shareToUid 行带
      // dueAt 也别捞进提醒分类）
      if (!remindBackfilled.current && remindAutoCatEnabled()) {
        remindBackfilled.current = true;
        const todo = full.filter(
          (i) =>
            !i.archived &&
            !i.category &&
            !i.shareToUid &&
            dueOf(i.metadata)?.dueAt != null
        );
        if (todo.length > 0)
          db.transact(
            todo.map((i) => db.tx.items[i.id].update({ category: REMIND_CAT }))
          );
      }
    })();
    return () => {
      alive = false;
    };
  }, [all]);
  // 挂载续跑（上次会话迁移被打断）+ 网络恢复续传。开关实时读镜像（用户
  // 中途关掉即不再被事件叫醒）。cosOn 进依赖：镜像由云端值焐热后重跑
  const cosOn = cosImageEnabled();
  useEffect(() => {
    if (!cosOn || isReadonlyAuth()) return;
    ensureCosMigration();
    const retry = () => {
      if (cosImageEnabled()) ensureCosMigration();
    };
    window.addEventListener("online", retry);
    const un = db.onStatus((s) => {
      if (s === "open") retry();
    });
    return () => {
      window.removeEventListener("online", retry);
      un();
    };
  }, [cosOn]);
}
