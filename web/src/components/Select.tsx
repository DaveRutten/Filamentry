import { Children, isValidElement, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * The house select: same API as <select> (value, onChange(e) with e.target.value, <option> children).
 * A button with role=combobox and a listbox in a portal. Keyboard: arrows, Home/End, Enter/Space,
 * Escape, Tab and type-ahead. The browser's own dropdown is never shown.
 */
interface Opt { value: string; label: string }
interface Props {
  value: string;
  onChange: (e: { target: { value: string } }) => void;
  children: ReactNode;
  id?: string;
  "aria-label"?: string;
  disabled?: boolean;
  name?: string;
}

function readOptions(children: ReactNode): Opt[] {
  const out: Opt[] = [];
  Children.forEach(children, (c) => {
    if (!isValidElement(c)) return;
    const el = c as ReactElement<{ value?: string; children?: ReactNode }>;
    const label = Children.toArray(el.props.children).join("");
    out.push({ value: String(el.props.value ?? label), label });
  });
  return out;
}

export function Select({ value, onChange, children, id, disabled, name, ...rest }: Props) {
  const options = useMemo(() => readOptions(children), [children]);
  const uid = useId();
  const listId = `${uid}-list`;
  const btnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; top: number; minWidth: number }>({ left: 0, top: 0, minWidth: 0 });
  const typed = useRef({ text: "", at: 0 });
  const selected = Math.max(0, options.findIndex((o) => o.value === value));

  const place = () => {
    const b = btnRef.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    const h = Math.min(280, listRef.current?.scrollHeight ?? 0);
    const w = listRef.current?.offsetWidth ?? r.width;
    const below = innerHeight - r.bottom;
    setPos({
      minWidth: r.width,
      left: Math.max(8, Math.min(r.left, innerWidth - w - 8)),
      top: below < h + 12 && r.top > below ? r.top - h - 6 : r.bottom + 6,
    });
  };

  useLayoutEffect(() => {
    if (open) place();
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!listRef.current?.contains(n) && !btnRef.current?.contains(n)) setOpen(false);
    };
    addEventListener("pointerdown", outside, true);
    addEventListener("resize", place);
    addEventListener("scroll", place, true);
    return () => {
      removeEventListener("pointerdown", outside, true);
      removeEventListener("resize", place);
      removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (open) listRef.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const show = () => {
    setActive(selected);
    setOpen(true);
  };
  const choose = (i: number) => {
    const o = options[i];
    setOpen(false);
    btnRef.current?.focus();
    if (o && o.value !== value) onChange({ target: { value: o.value } });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const n = options.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return show();
      setActive((a) => Math.max(0, Math.min(n - 1, a + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Home" && open) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End" && open) {
      e.preventDefault();
      setActive(n - 1);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      open ? choose(active) : show();
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "Tab" && open) {
      setOpen(false);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      const now = Date.now();
      typed.current.text = now - typed.current.at > 700 ? e.key.toLowerCase() : typed.current.text + e.key.toLowerCase();
      typed.current.at = now;
      const hit = options.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text));
      if (hit >= 0) open ? setActive(hit) : choose(hit);
    }
  };

  return (
    <>
      <button
        ref={btnRef}
        id={id}
        type="button"
        className="sel"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        aria-label={rest["aria-label"]}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
      >
        <span className="sel-v">{options[selected]?.label ?? ""}</span>
        <svg className="chev" viewBox="0 0 14 14" aria-hidden="true"><path d="M3.5 5.5 7 9l3.5-3.5" /></svg>
      </button>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      {open
        ? createPortal(
            <ul ref={listRef} id={listId} className="listbox" role="listbox" style={{ left: pos.left, top: pos.top, minWidth: pos.minWidth }}>
              {options.map((o, i) => (
                <li
                  key={o.value}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === selected}
                  className={i === active ? "is-active" : undefined}
                  onPointerDown={(e: React.PointerEvent) => { e.preventDefault(); choose(i); }}
                  onPointerMove={() => setActive(i)}
                >
                  {o.label}
                </li>
              ))}
            </ul>,
            document.body,
          )
        : null}
    </>
  );
}

export type SelectChange = ChangeEvent<HTMLSelectElement> | { target: { value: string } };
