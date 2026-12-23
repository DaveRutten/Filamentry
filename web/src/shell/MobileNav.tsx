import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "../components/Icon";
import { t, type Key } from "../i18n";
import { TABS, type Route } from "./routes";
import { useDismiss } from "./useDismiss";

interface Props { route: Route; pending: number; onSignOut: () => void }

const MORE: { hash: string; label: Key; icon: IconName }[] = [
  { hash: "#/import", label: "nav.import", icon: "inbox" },
  { hash: "#/profile", label: "user.profile", icon: "user" },
  { hash: "#/profile/appearance", label: "profile.tab.appearance", icon: "sliders" },
  { hash: "#/profile/notifications", label: "profile.tab.notifications", icon: "bell" },
  { hash: "#/profile/connections", label: "profile.tab.connections", icon: "cloud" },
  { hash: "#/profile/labels", label: "profile.tab.labels", icon: "qr" },
  { hash: "#/profile/about", label: "profile.tab.about", icon: "info" },
];

/** Phone only: four fixed tabs and "More" with a sheet for the profile and its settings. */
export function MobileNav({ route, pending, onSignOut }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  useDismiss(open, root, () => setOpen(false), more);
  useEffect(() => setOpen(false), [route]);
  const go = (hash: string) => { setOpen(false); location.hash = hash; };

  return (
    <div className="tabbar-wrap" ref={root}>
      {open ? (
        <>
          <div className="sheet-scrim" onClick={() => setOpen(false)} />
          <div className="sheet" role="menu" aria-label={t("shell.more")}>
            {MORE.map((m) => (
              <button key={m.hash} type="button" role="menuitem" onClick={() => go(m.hash)}><Icon name={m.icon} /><span>{t(m.label)}</span>{m.hash === "#/import" && pending > 0 ? <span className="nav-badge num">{pending}</span> : null}</button>
            ))}
            <hr />
            <button type="button" role="menuitem" className="is-danger" onClick={() => { setOpen(false); onSignOut(); }}><Icon name="signOut" /><span>{t("user.signOut")}</span></button>
          </div>
        </>
      ) : null}
      <nav className="tabbar" aria-label={t("nav.sections")}>
        {TABS.map((r) => (
          <a key={r.id} href={`#/${r.id}`} className={route === r.id ? "is-on" : undefined} aria-current={route === r.id ? "page" : undefined}>
            <span className="tab-ic">
              <Icon name={r.icon} />
              {r.id === "import" && pending > 0 ? <span className="badge num">{pending}</span> : null}
            </span>
            <span className="tab-lbl">{t(r.label)}</span>
          </a>
        ))}
        <button ref={more} type="button" className={route === "profile" || route === "import" || open ? "is-on" : undefined} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <span className="tab-ic"><Icon name="more" />{pending > 0 ? <span className="badge num">{pending}</span> : null}</span>
          <span className="tab-lbl">{t("shell.more")}</span>
        </button>
      </nav>
    </div>
  );
}
