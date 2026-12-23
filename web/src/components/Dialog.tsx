import { useEffect, useRef, type ReactNode } from "react";
import { t } from "../i18n";
import { Icon } from "./Icon";

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
  foot?: ReactNode;
  onSubmit?: () => void;
  /** Wider card for forms with a preview. */
  wide?: boolean;
}

/** Scrim + card. Escape and a click on the scrim close it, focus goes back to the opener. */
export function Dialog({ title, onClose, children, foot, onSubmit, wide }: Props) {
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const first = card.current?.querySelector<HTMLElement>("input, button.sel, textarea, .dialog-foot button");
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const Body = onSubmit ? "form" : "div";
  return (
    <div className="dialog" role="presentation">
      <div className="dialog-scrim" onClick={onClose} />
      <div className={`dialog-card${wide ? " wide" : ""}`} role="dialog" aria-modal="true" aria-label={title} ref={card}>
        <Body className="dialog-body" onSubmit={onSubmit ? (e: React.FormEvent) => { e.preventDefault(); onSubmit(); } : undefined}>
          <div className="dialog-head">
            <h3>{title}</h3>
            <button type="button" className="btn icon quiet" aria-label={t("common.close")} onClick={onClose}><Icon name="x" /></button>
          </div>
          {children}
          {foot ? <div className="dialog-foot">{foot}</div> : null}
        </Body>
      </div>
    </div>
  );
}
