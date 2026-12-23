import { useEffect, useRef, type ReactNode } from "react";
import { t } from "../i18n";
import { Icon } from "./Icon";

interface Props { title: string; onClose: () => void; children: ReactNode; top?: ReactNode }

const FOCUSABLE = "a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])";

/** Side panel (full-screen sheet on phones). Escape and the scrim close it; Tab stays inside; focus goes back to the opener. */
export function Drawer({ title, onClose, children, top }: Props) {
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>(".drawer-close")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // A listbox or a dialog on top handles its own Escape first.
        if (document.querySelector(".listbox, .dialog")) return;
        e.stopPropagation();
        onClose();
      } else if (e.key === "Tab" && panel.current) {
        const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
        if (items.length === 0) return;
        const first = items[0]!;
        const last = items[items.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="drawer-layer">
      <div className="drawer-scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={title} ref={panel}>
        <div className="drawer-top">
          {top}
          <button type="button" className="btn icon quiet drawer-close" aria-label={t("common.close")} onClick={onClose}><Icon name="x" /></button>
        </div>
        {children}
      </aside>
    </div>
  );
}
