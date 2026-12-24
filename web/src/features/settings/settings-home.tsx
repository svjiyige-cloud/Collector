import { useState } from "react";
import { toast } from "sonner";
import { ChevronLeft, ChevronRight, Download, Search, Share2, X } from "lucide-react";
import { NO_IME_SUGGEST } from "@/lib/input-attrs";
import { copyShareLink } from "@/lib/landing";
import { useT } from "@/i18n";
import { SETTINGS_GROUPS, searchSettings, type SettingHit, type SettingsGroupId } from "./settings-search";

const sections: { title: string; groups: SettingsGroupId[] }[] = [
  { title: "settings.nav.preferences", groups: ["look", "keys", "ball", "rec", "voice", "remind"] },
  { title: "settings.nav.services", groups: ["ai", "agent", "team"] },
  { title: "settings.nav.system", groups: ["conn", "data", "upd"] },
];

export function SettingsBackHeader({ title, onBack, nested }: {
  title: string;
  onBack: () => void;
  nested?: boolean;
}) {
  const { t } = useT();
  return (
    <header className="settings-heading">
      <button type="button" className={nested ? "settings-back" : "settings-back group-back"}
        aria-label={t("settings.backToSettings")} onClick={onBack}>
        <ChevronLeft />
      </button>
      <h2>{title}</h2>
    </header>
  );
}

export function SettingsHome({ active, onGo, onGoGroup, upd, onViewUpdate }: {
  active: SettingsGroupId;
  onGo: (hit: SettingHit) => void;
  onGoGroup: (g: SettingsGroupId) => void;
  upd: { ver?: string } | null;
  onViewUpdate: () => void;
}) {
  const { t } = useT();
  const [q, setQ] = useState("");
  const hits = q.trim() ? searchSettings(q, t) : null;
  const groups = SETTINGS_GROUPS.filter(g => g.show());
  const chooseHit = (hit: SettingHit) => {
    setQ("");
    onGo(hit);
  };
  return (
    <aside className="settings-directory">
      <h2 aria-hidden>{t("settings.title")}</h2>
      <div className="settings-search">
        <Search aria-hidden />
        <input {...NO_IME_SUGGEST}
          aria-label={t("settings.searchPlaceholder")}
          placeholder={t("settings.searchPlaceholder")}
          value={q}
          onChange={e => setQ(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape" && q) {
              e.stopPropagation();
              setQ("");
            } else if (e.key === "Enter" && hits?.length) {
              e.preventDefault();
              chooseHit(hits[0]);
            }
          }}
        />
        {q && <button type="button" aria-label={t("settings.nav.clear")} onClick={() => setQ("")}><X /></button>}
      </div>
      {upd && (
        <button type="button" className="settings-update" onClick={onViewUpdate} title={t("settings.viewUpdate")}>
          <Download />
          {upd.ver ? t("settings.newVersionVer", { ver: upd.ver }) : t("settings.newVersion")}
        </button>
      )}
      <nav key={hits ? "search" : "groups"} aria-label={t("settings.title")}>
        {hits ? (
          hits.length ? hits.map(hit => {
            const group = groups.find(g => g.id === hit.group);
            return (
              <button key={hit.id} type="button" className="settings-link" onClick={() => chooseHit(hit)}>
                {group && <group.icon aria-hidden />}
                <span>{t(hit.label)}{group && <small>{t(group.label)}</small>}</span>
                <ChevronRight className="settings-next" />
              </button>
            );
          }) : <p role="status">{t("settings.noMatch")}</p>
        ) : sections.map(section => {
          const links = section.groups.flatMap(id => groups.filter(g => g.id === id));
          if (!links.length) return null;
          return (
            <section key={section.title}>
              <h3>{t(section.title)}</h3>
              {links.map(g => (
                <button key={g.id} type="button" className="settings-link" title={t(g.desc)}
                  aria-current={active === g.id ? "page" : undefined}
                  onClick={() => { setQ(""); onGoGroup(g.id); }}>
                  <g.icon aria-hidden />
                  <span>{t(g.label)}</span>
                  <ChevronRight className="settings-next" />
                </button>
              ))}
            </section>
          );
        })}
      </nav>
      <button type="button" className="settings-share" onClick={() => {
        void copyShareLink().then(ok =>
          ok ? toast.success(t("landing.share.toast")) : toast.error(t("landing.share.fail"))
        );
      }}>
        <Share2 aria-hidden />{t("landing.share.menu")}
      </button>
    </aside>
  );
}
