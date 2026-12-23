import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { t } from "../i18n";
import { TABS, type Route } from "./routes";
import { useDismiss } from "./useDismiss";

interface Props { route: Route; pending: number; onSignOut: () => void }

/** Phone only: four fixed tabs and "More" with a sheet for the rest. */
export function MobileNav({ route, pending, onSignOut }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  useDismiss(open, root, () => setOpen(false), more);
  useEffect(() => setOpen(false), [route]);
  const moreOn = route === "bambu" || route === "about" || route === "profile";
  const go = (hash: string) => { setOpen(false); location.hash = hash; };

  return (
    <div className="tabbar-wrap" ref={root}>
      {open ? (
        <>
          <div className="sheet-scrim" onClick={() => setOpen(false)} />
          <div className="sheet" role="menu" aria-label={t("shell.more")}>
            <button type="button" role="menuitem" onClick={() => go("#/profile")}><Icon name="user" /><span>{t("user.profile")}</span></button>
            <button type="button" role="menuitem" onClick={() => go("#/bambu")}><Icon name="cloud" /><span>{t("nav.bambu")}</span></button>
            <button type="button" role="menuitem" onClick={() => go("#/about")}><Icon name="info" /><span>{t("nav.about")}</span></button>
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
        <button ref={more} type="button" className={moreOn || open ? "is-on" : undefined} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <span className="tab-ic"><Icon name="more" /></span>
          <span className="tab-lbl">{t("shell.more")}</span>
        </button>
      </nav>
    </div>
  );
}
