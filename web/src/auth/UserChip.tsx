import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { t } from "../i18n";
import type { AuthUser } from "../types";
import { initials } from "./strength";

/** Avatar with initials and the name in the top bar. The menu has Profile and Sign out. */
export function UserChip({ user, onSignOut }: { user: AuthUser; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  return (
    <div className="user-chip" ref={root}>
      <button ref={button} type="button" className="user-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`${t("user.menu")}: ${user.displayName}`} onClick={() => setOpen((v) => !v)}>
        <span className="avatar user-avatar" aria-hidden="true">{initials(user.displayName)}</span>
        <span className="user-name">{user.displayName}</span>
      </button>
      {open ? (
        <div className="menu" role="menu">
          <div className="menu-head">
            <b>{user.displayName}</b>
            <span className="small muted">{user.username}</span>
          </div>
          <hr />
          <button type="button" role="menuitem" onClick={() => { setOpen(false); location.hash = "#/profile"; }}><Icon name="user" />{t("user.profile")}</button>
          <button type="button" role="menuitem" className="is-danger" onClick={() => { setOpen(false); onSignOut(); }}><Icon name="x" />{t("user.signOut")}</button>
        </div>
      ) : null}
    </div>
  );
}
