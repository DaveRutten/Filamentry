import { useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { t } from "../i18n";
import { Heart } from "../shell/Heart";
import { useDismiss } from "../shell/useDismiss";
import type { AuthUser } from "../types";
import { initials } from "./strength";

interface Props {
  user: AuthUser;
  onSignOut: () => void;
}

/** Round avatar with the name beside it; the menu has Profile, Settings, Support and Sign out. */
export function UserChip({ user, onSignOut }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useDismiss(open, root, () => setOpen(false), button);

  const go = (hash: string) => { setOpen(false); location.hash = hash; };

  return (
    <div className="user-chip" ref={root}>
      <button ref={button} type="button" className="user-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`${t("user.menu")}: ${user.displayName}`} onClick={() => setOpen((v) => !v)}>
        <span className="avatar" aria-hidden="true">{initials(user.displayName)}</span>
        <span className="user-name">{user.displayName}</span>
        <svg className="user-caret" viewBox="0 0 14 14" aria-hidden="true"><path d="M3.5 5.5 7 9l3.5-3.5" /></svg>
      </button>
      {open ? (
        <div className="menu" role="menu">
          <div className="menu-head">
            <span className="avatar big" aria-hidden="true">{initials(user.displayName)}</span>
            <span className="menu-who">
              <b>{user.displayName}</b>
              <span className="small muted">{user.username}</span>
            </span>
          </div>
          <hr />
          <button type="button" role="menuitem" onClick={() => go("#/profile")}><Icon name="user" /><span>{t("user.profile")}</span></button>
          <button type="button" role="menuitem" onClick={() => go("#/profile/appearance")}><Icon name="sliders" /><span>{t("user.settings")}</span></button>
          <button type="button" role="menuitem" onClick={() => go("#/profile/about")}><span className="menu-ic"><Heart size={15} /></span><span>{t("user.support")}</span></button>
          <hr />
          <button type="button" role="menuitem" className="is-danger" onClick={() => { setOpen(false); onSignOut(); }}><Icon name="signOut" /><span>{t("user.signOut")}</span></button>
        </div>
      ) : null}
    </div>
  );
}
