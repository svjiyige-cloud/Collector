// ─── 设置面板的独立设置块（非快捷键/主题的杂项，由 SettingsEntry 组装）───
import { useEffect, useState, useSyncExternalStore } from "react";
import { Bell, Download, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { useT } from "@/i18n";
import { applyRelay } from "@/lib/realtime";
import { useCnRelay } from "@/lib/relay";
import { useSetting } from "@/lib/settings";
import { checkUpdate, hasUpdate } from "@/lib/updater";
import { requestNotifyPermission, queryNotifyPermission } from "@/lib/notify";
import {
  ensureCosMigration,
  getCosMigrate,
  pauseCosMigration,
  subscribeCosMigrate,
} from "@/lib/cos-migrate";
import { runSpacingBackfill } from "@/lib/auto-spacing";
import { Button } from "@unified-service/ui/components/button";
import { Label } from "@unified-service/ui/components/label";
import { cn } from "@unified-service/ui/lib/utils";
import { TencentCloudLogo } from "@/components/brand-logo";
import { SettingCheck } from "./SettingCheck";

/** 设置面板：导入图片转存开关（云端偏好 importRelocate，默认关——导入的
 *  图片默认保留原链接，零开销；开启后导入完成在后台逐张转存到自己图床，
 *  不阻塞操作、回填不闪视图，见 lib/import-relocate.ts）。 */
export function ImportRelocateSetting() {
  const [relocate, setRelocate] = useSetting<boolean>("importRelocate", false);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.data.importRelocate.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.data.importRelocate.desc")}
      </p>
      <SettingCheck checked={relocate} onChange={(on) => setRelocate(on)}>
        {t("settings.data.importRelocate.check")}
      </SettingCheck>
    </div>
  );
}

/** 设置面板：国内中转开关（云端偏好 cnRelay，默认开）——开 = 三端 SDK 连
 *  阿里云反代（IP 直连绕 SNI 拦截，免梯可用），关 = CF 直连。SDK setUrl
 *  热切换即时生效（同 origin 别窗经 storage 广播跟随）；换票网络失败时
 *  自动切换端点兜底（会话内一次）。
 *  联动建议（2026-10-05 用户需求）：中转开 = 免梯场景，R2 图片走 CF 加载慢
 *  的痛点最突出——COS 图床未开时在此就地给一行建议 + 快速开启（设置分了
 *  组，跨组去「数据」开不方便）。 */
export function CnRelaySetting() {
  const [relay, setRelay] = useCnRelay();
  const [cosOn, setCosOn] = useSetting<boolean>("cosImage", false);
  const { t } = useT();
  return (
    <div className="relay-settings">
      <SettingCheck
        checked={relay}
        onChange={(on) => {
          // 顺序：先热切换（写镜像 + setUrl）再写云端——setRelay 的 transact
          // 会触发 wakeUp → 换票读 relayEnabled()，镜像已写则拿到新端点
          applyRelay(on);
          setRelay(on); // 云端 settings（含镜像双写，幂等）
          toast(on ? t("settings.conn.cnRelay.onToast") : t("settings.conn.cnRelay.offToast"), {
            duration: 2000,
          });
        }}
      >
        {t("settings.conn.cnRelay.label")}
      </SettingCheck>
      <p className="text-muted-foreground">{t("settings.conn.cnRelay.desc")}</p>
      {relay && !cosOn && (
        <div className="cos-suggestion">
          <TencentCloudLogo className="cos-mark" />
          <div className="cos-copy">
            <h4>{t("settings.conn.cnRelay.cosTitle")}</h4>
            <p className="text-muted-foreground">{t("settings.conn.cnRelay.cosHint")}</p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="cos-enable"
            aria-label={t("settings.data.cosImage.check")}
            onClick={() => {
              setCosOn(true);
              ensureCosMigration();
              toast.info(t("settings.conn.cnRelay.cosOnToast"), { duration: 2500 });
            }}
          >
            {t("settings.conn.cnRelay.enable")}
          </Button>
        </div>
      )}
    </div>
  );
}

/** 设置面板：保存时智能排版（云端偏好 autoSpacing，默认关，2026-10-05）——
 *  中英文/中文与数字之间、半角引号包内容两侧自动插空格；代码/URL/标签不
 *  动，已有空格不重复加（智能幂等）。开启时现有条目立即全量处理一遍。 */
export function AutoSpacingSetting() {
  const [on, setOn] = useSetting<boolean>("autoSpacing", false);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.rec.autoSpacing.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.rec.autoSpacing.desc")}
      </p>
      <SettingCheck
        checked={on}
        onChange={(enable) => {
          setOn(enable);
          if (enable) {
            const n = runSpacingBackfill();
            toast(
              n > 0
                ? t("settings.rec.autoSpacing.done", { n })
                : t("settings.rec.autoSpacing.already"),
              { duration: 2500 }
            );
          }
        }}
      >
        {t("settings.rec.autoSpacing.check")}
      </SettingCheck>
    </div>
  );
}

/** 设置面板：识别时间自动归「提醒」（云端偏好 remindAutoCat，**默认关**，
 *  2026-11-14 用户定案「所有的东西都往收集箱塞，除非记录的时候就指定了
 *  分类」）——开 = 记录里识别出日期时间且未显式指定分类时自动归入「提醒」
 *  分类（2026-10-14 起的旧行为；打开时存量带时间的收集箱条目由 backfill
 *  补归一轮）；关 = 一律收集箱，到期横幅不受影响（按 dueAt 判定与分类
 *  无关）。保存路径纯函数直读镜像（remindAutoCatEnabled），改完即生效、
 *  跨端跟随。 */
export function RemindAutoCatSetting() {
  const [on, setOn] = useSetting<boolean>("remindAutoCat", false);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.remind.autoCat.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.remind.autoCat.desc")}
      </p>
      <SettingCheck checked={on} onChange={setOn}>
        {t("settings.remind.autoCat.check")}
      </SettingCheck>
    </div>
  );
}

/** 设置面板：腾讯 COS 图床开关（云端偏好 cosImage，默认关，2026-10-05）——
 *  开 = 新上传直传腾讯云 COS（国内加载快）+ 存量 R2 图片后台自动迁移（实时
 *  进度、可关掉设置继续用、断网自动续传）；关 = 一切照旧走 R2。迁移幂等：
 *  已迁移的图 URL 已是 COS 域，重扫自然跳过。 */
export function CosImageSetting() {
  const [on, setOn] = useSetting<boolean>("cosImage", false);
  const { t } = useT();
  const mig = useSyncExternalStore(subscribeCosMigrate, getCosMigrate);
  const pct = mig.total > 0 ? Math.min(100, Math.round((mig.done / mig.total) * 100)) : 0;
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.data.cosImage.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.data.cosImage.desc")}
      </p>
      <SettingCheck
        checked={on}
        onChange={(enable) => {
          setOn(enable);
          if (enable) {
            ensureCosMigration(); // 数据未到位时挂起，Main 喂数据后自动开跑
            toast.info(t("settings.data.cosImage.migrateToast"), { duration: 2500 });
          } else {
            pauseCosMigration();
          }
        }}
      >
        {t("settings.data.cosImage.check")}
      </SettingCheck>
      {on && (mig.running || mig.finished || mig.total > 0) && (
        <div className="mt-2 flex flex-col gap-1.5 rounded-lg border border-border bg-card/50 p-3">
          {mig.finished ? (
            <p className="text-xs text-muted-foreground">
              {t("settings.data.cosImage.done", { n: mig.done })}
            </p>
          ) : mig.running ? (
            <>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {t("settings.data.cosImage.running", { done: mig.done, total: mig.total })}
                  {mig.failed > 0 && t("settings.data.cosImage.failed", { n: mig.failed })}
                </span>
                <span className="font-mono">{pct}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-300"
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-[11px] leading-snug text-muted-foreground/80">
                {t("settings.data.cosImage.note")}
              </p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t("settings.data.cosImage.partial", { n: mig.done })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** 设置面板：导出本地诊断数据（快照/离线队列/墓碑，2026-10-03 跨端字段
 *  回滚事故的取证与恢复工具）——断网导出 = 本地最后状态（可能保留其他端
 *  覆盖前的字段值）。Android 落 cacheDir 提示 adb pull，桌面 reveal，web 下载。 */
export function ExportSetting() {
  const [busy, setBusy] = useState(false);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.data.export.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.data.export.desc")}
      </p>
      <Button
        variant="outline"
        size="sm"
        className="mt-1 w-fit"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          import("@/lib/export-data")
            .then(({ exportDiagnosticData }) => exportDiagnosticData())
            .catch((e) =>
              toast.error(
                t("settings.data.export.fail", {
                  msg: e instanceof Error ? e.message : String(e),
                })
              )
            )
            .finally(() => setBusy(false));
        }}
      >
        <Download className="h-4 w-4" /> {t("settings.data.export.btn")}
      </Button>
    </div>
  );
}

// AI 能力域设置块（AutoCategorySetting/AskAutoSetting）已拆至 ./ai-settings.tsx
//（2026-11-04 行数守卫，同 voice-settings/agent-chat-setting 拆分先例）

/** 设置面板：连续记录（云端偏好 chainRecord，默认关，2026-10-06 用户需求
 *  ffffe785）——开 = 快录面板保存后不关，接着记下一条（原行为）；关 = 保存
 *  即收起。关着时长按「保存」按钮可临时连记一次（不用进设置）。 */
export function ChainRecordSetting() {
  const [on, setOn] = useSetting<boolean>("chainRecord", false);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.rec.chainRecord.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.rec.chainRecord.desc")}
      </p>
      <SettingCheck checked={on} onChange={(v) => setOn(v)}>
        {t("settings.rec.chainRecord.check")}
      </SettingCheck>
    </div>
  );
}

/** 到期提醒提前量选项（remindLead，分钟；-1 = 不提醒）。value 存 i18n key。 */
const REMIND_LEADS: Array<[number, string]> = [
  [-1, "settings.remind.leadOff"],
  [0, "settings.remind.leadNow"],
  [5, "settings.remind.leadMin"],
  [15, "settings.remind.leadMin"],
  [30, "settings.remind.leadMin"],
  [60, "settings.remind.leadHour"],
];

/** 设置面板：到期提醒（云端偏好 remindLead，默认提前 15 分钟）——保留的
 *  日期时间 badge 在到期前系统通知（app 在运行才有提醒，桌面托盘常驻即
 *  覆盖全天；已解决/归档条目不提醒）。桌面/Android 走原生通知插件，
 *  web 版浏览器通知需用户手势授权——default 态给开启按钮。 */
/** 系统通知权限提示块（共用，2026-10-29 Android 真机实锤后真查）：未授予
 *  时显示「开启系统通知」按钮（tauri 走插件请求——Android 13+ 首次弹系统
 *  授权框；web 需点击手势内请求）；已拒绝显示引导文案（Android 永久拒绝
 *  后请求不再弹框，去系统设置开）。 */
export function NotifyPermissionHint() {
  const [perm, setPerm] = useState<"granted" | "denied" | "default" | "unsupported">("granted");
  const { t } = useT();
  useEffect(() => {
    void queryNotifyPermission().then(setPerm);
  }, []);
  if (perm === "granted" || perm === "unsupported") return null;
  return (
    <>
      {perm === "default" && (
        <Button
          variant="outline"
          size="sm"
          className="mt-1 w-fit"
          onClick={async () => setPerm((await requestNotifyPermission()) ? "granted" : "denied")}
        >
          <Bell className="h-4 w-4" /> {t("settings.remind.enableNotify")}
        </Button>
      )}
      {perm === "denied" && (
        <p className="text-xs text-muted-foreground">
          {t("settings.remind.denied")}
        </p>
      )}
    </>
  );
}

export function RemindSetting() {
  const [lead, setLead] = useSetting<number>("remindLead", 15);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.remind.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.remind.desc")}
      </p>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {REMIND_LEADS.map(([v, key]) => (
          <button
            key={v}
            type="button"
            onClick={() => setLead(v)}
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs transition-colors",
              lead === v
                ? "border-primary bg-primary text-primary-foreground"
                : "border-input [@media(hover:hover)]:hover:bg-muted"
            )}
          >
            {t(key, { n: v })}
          </button>
        ))}
      </div>
      <NotifyPermissionHint />
    </div>
  );
}

/** 时间识别缺省时刻行（设置→提醒组，2026-11-25 collector_4d1847de 续做
 *  「默认 9:30，对应的值在设置中可调，类似的都能调」）：明早/明晨裸词
 *  缺省（whenMorningAt，默认 09:30）与纯日期缺省（whenDayAt，默认 09:00）
 *  ——native time input（触屏滚轮友好），Main 的 useWhenDefaultsSync 热
 *  推进 when-parse（quick 高亮与保存路径即时生效）。 */
function DefaultTimeRow({
  labelKey,
  descKey,
  settingKey,
  fallback,
}: {
  labelKey: string;
  descKey: string;
  settingKey: string;
  fallback: string;
}) {
  const [val, setVal] = useSetting<string>(settingKey, fallback);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-1.5">
      <Label>{t(labelKey)}</Label>
      <p className="text-xs text-muted-foreground">{t(descKey)}</p>
      <input
        type="time"
        value={val}
        onChange={(e) => {
          const v = e.target.value;
          // 空串/非法保持现值（time input 清空时给空——别把空写进云端行）
          if (/^\d{2}:\d{2}$/.test(v)) setVal(v);
        }}
        className="mt-0.5 w-28 rounded-md border border-input bg-transparent px-2 py-1 text-sm outline-none transition-colors focus:border-ring"
      />
    </div>
  );
}

export function RemindDefaultTimeSetting() {
  return (
    <div id="set-remindDefAt" className="flex flex-col gap-4">
      <DefaultTimeRow
        labelKey="settings.remind.defMorning.label"
        descKey="settings.remind.defMorning.desc"
        settingKey="whenMorningAt"
        fallback="09:30"
      />
      <DefaultTimeRow
        labelKey="settings.remind.defDay.label"
        descKey="settings.remind.defDay.desc"
        settingKey="whenDayAt"
        fallback="09:00"
      />
    </div>
  );
}

/** 设置面板：收件系统通知（云端偏好 shareNotify，默认开，2026-10-28 @发送
 *  四连修④）——别人 @ 发给我的新条目即时系统通知（桌面/Android 原生插件、
 *  web 浏览器通知未授权静默降级；幂等去重见 features/main/shared-banner.tsx
 *  的 useSharedNotify——收件横幅不受此开关影响，那是被动可见面）。 */
export function ShareNotifySetting() {
  const [on, setOn] = useSetting<boolean>("shareNotify", true);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.shareNotify.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.shareNotify.desc")}
      </p>
      <SettingCheck checked={on} onChange={(v) => setOn(v)}>
        {t("settings.shareNotify.check")}
      </SettingCheck>
    </div>
  );
}

/** 设置面板：通知到达提醒（云端偏好，2026-10-29 用户需求「通知要有震动
 *  铃声、一到就提醒我；默认开启可调、尽量上锁屏」）——notice 条目（HTTP
 *  API 推送、路由告警/恢复）新到达即系统通知；声音/震动独立子开关（默认
 *  开）。锁屏显示：Android 通知渠道已设为锁屏可见，macOS 跟随系统通知
 *  设置。去重见 features/main/notice-notify.ts；通知横幅不受此开关影响。 */
export function NoticeNotifySetting() {
  const [on, setOn] = useSetting<boolean>("noticeNotify", true);
  const [sound, setSound] = useSetting<boolean>("noticeSound", true);
  const [vibrate, setVibrate] = useSetting<boolean>("noticeVibrate", true);
  const [popup, setPopup] = useSetting<boolean>("noticePopup", true);
  const [island, setIsland] = useSetting<boolean>("noticeIsland", true);
  const { t } = useT();
  return (
    <div className="flex flex-col gap-2">
      <Label>{t("settings.noticeNotify.label")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.noticeNotify.desc")}
      </p>
      <SettingCheck checked={on} onChange={(v) => setOn(v)}>
        {t("settings.noticeNotify.check")}
      </SettingCheck>
      {on && (
        <div className="flex flex-col gap-2 pl-1">
          <SettingCheck checked={sound} onChange={(v) => setSound(v)}>
            {t("settings.noticeNotify.sound")}
          </SettingCheck>
          <SettingCheck checked={vibrate} onChange={(v) => setVibrate(v)}>
            {t("settings.noticeNotify.vibrate")}
          </SettingCheck>
          <SettingCheck checked={popup} onChange={(v) => setPopup(v)}>
            {t("settings.noticeNotify.popup")}
          </SettingCheck>
          <SettingCheck checked={island} onChange={(v) => setIsland(v)}>
            {t("settings.noticeNotify.island")}
          </SettingCheck>
        </div>
      )}
      <NotifyPermissionHint />
    </div>
  );
}

/** 设置面板：检查更新（2026-10-07 从 DiagSetting 拆出，归「版本更新」组）。 */
export function UpdateCheckSetting({ onUpdateFound }: { onUpdateFound: () => void }) {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState("");
  const { t } = useT();
  const doCheck = async () => {
    setChecking(true);
    setResult("");
    try {
      await checkUpdate({ force: true });
      if (hasUpdate()) {
        setResult(t("settings.upd.found"));
        onUpdateFound(); // 直接进更新弹窗（移动端无 badge 入口，别让用户找）
      } else setResult(t("settings.upd.latest"));
    } catch (e) {
      setResult(
        t("settings.upd.failed", { msg: e instanceof Error ? e.message : String(e) })
      );
    } finally {
      setChecking(false);
    }
  };
  return (
    <div id="set-updateCheck" className="flex flex-col gap-2">
      <Label>{t("settings.upd.check")}</Label>
      <p className="text-sm text-muted-foreground">
        {t("settings.upd.current")}{" "}
        <span className="font-mono">
          {__APP_VERSION__}
          <span className="text-muted-foreground/70"> ({__BUILD_VER__})</span>
        </span>
      </p>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={doCheck}
          disabled={checking}
        >
          <RefreshCw className={`h-4 w-4 ${checking ? "animate-spin" : ""}`} />{" "}
          {t("settings.upd.check")}
        </Button>
        {result && <span className="text-xs text-muted-foreground">{result}</span>}
      </div>
    </div>
  );
}
