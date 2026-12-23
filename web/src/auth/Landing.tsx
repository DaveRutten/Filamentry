import { useLayoutEffect, useRef } from "react";
import { t } from "../i18n";
import { LogoLockup } from "../shell/Logo";

export const LANDING_KEY = "filamentry.landing";
export const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const SCALE = 2.6;
const TOTAL = 1800;

/**
 * The welcome after signing in: the wordmark appears in the middle with a greeting and then
 * moves in one arc to its place in the side menu, while the app fades in around it. The app is
 * already rendered underneath, so the target is measured, not guessed. A click skips it.
 */
export function Landing({ name, onDone }: { name: string; onDone: () => void }) {
  const overlay = useRef<HTMLDivElement>(null);
  const outer = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const sub = useRef<HTMLSpanElement>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useLayoutEffect(() => {
    const o = overlay.current;
    const x = outer.current;
    const y = inner.current;
    const s = sub.current;
    if (!o || !x || !y || !s || reducedMotion() || typeof x.animate !== "function") {
      done.current();
      return;
    }
    const from = y.getBoundingClientRect();
    const target = document.querySelector(".side .brand")?.getBoundingClientRect();
    const dx = target ? target.left + target.width / 2 - (from.left + from.width / 2) : 0;
    const dy = target ? target.top + target.height / 2 - (from.top + from.height / 2) : -from.top;
    const opts: KeyframeAnimationOptions = { duration: TOTAL, fill: "both", easing: "linear" };
    const hold = (extra: Keyframe = {}): Keyframe => ({ transform: `translateY(0) scale(${SCALE})`, opacity: 1, clipPath: "inset(0 0 0 0)", ...extra });
    x.animate(
      [
        { offset: 0, transform: "translateX(0)" },
        { offset: 0.53, transform: "translateX(0)", easing: "cubic-bezier(0.55, 0, 0.25, 1)" },
        { offset: 0.97, transform: `translateX(${dx}px)` },
        { offset: 1, transform: `translateX(${dx}px)` },
      ],
      opts,
    );
    y.animate(
      [
        { offset: 0, transform: `translateY(0) scale(${SCALE})`, opacity: 0, clipPath: "inset(0 100% 0 0)", easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" },
        hold({ offset: 0.33 }),
        hold({ offset: 0.53, easing: "cubic-bezier(0.2, 0, 0.1, 1)" }),
        { offset: 0.97, transform: `translateY(${dy}px) scale(1)`, opacity: 1, clipPath: "inset(0 0 0 0)" },
        { offset: 1, transform: `translateY(${dy}px) scale(1)`, opacity: 1, clipPath: "inset(0 0 0 0)" },
      ],
      opts,
    );
    s.animate(
      [
        { offset: 0, opacity: 0, transform: "translateY(6px)" },
        { offset: 0.2, opacity: 0, transform: "translateY(6px)" },
        { offset: 0.38, opacity: 1, transform: "none" },
        { offset: 0.5, opacity: 1, transform: "none" },
        { offset: 0.58, opacity: 0, transform: "none" },
        { offset: 1, opacity: 0, transform: "none" },
      ],
      opts,
    );
    const fade = o.animate([{ offset: 0, opacity: 1 }, { offset: 0.74, opacity: 1 }, { offset: 1, opacity: 0 }], opts);
    let finished = false;
    const end = () => {
      if (finished) return;
      finished = true;
      done.current();
    };
    fade.onfinish = end;
    const guard = setTimeout(end, TOTAL + 400);
    return () => clearTimeout(guard);
  }, []);

  return (
    <div className="landing" ref={overlay} onClick={() => done.current()} role="status" aria-label={t("login.welcome", { name })}>
      <span className="landing-x" ref={outer}>
        <span className="landing-y" ref={inner}>
          <span className="brand landing-brand"><LogoLockup size={26} /></span>
        </span>
      </span>
      <span className="landing-sub" ref={sub}>{t("login.welcome", { name })}</span>
      <span className="landing-skip">{t("login.skip")}</span>
    </div>
  );
}
