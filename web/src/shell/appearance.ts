import { useEffect, useState } from "react";
import { faviconSvg } from "./Logo";

export type Theme = "light" | "dark" | "system";
export const THEMES: readonly Theme[] = ["light", "dark", "system"];

const THEME_KEY = "filamentry.theme";
const GRAIN_KEY = "filamentry.grain";
const BG_KEY = "filamentry.bg";

function readTheme(): Theme {
  const v = localStorage.getItem(THEME_KEY);
  return THEMES.includes(v as Theme) ? (v as Theme) : "system";
}

/** Sets theme, grain and background on <html>. Called once before the first render so nothing flashes. */
export function applyAppearance(): void {
  const root = document.documentElement;
  root.dataset.theme = readTheme();
  // Grain and gradient default to on; they move to the server preferences with part B.
  root.dataset.grain = localStorage.getItem(GRAIN_KEY) === "off" ? "off" : "on";
  root.dataset.bg = localStorage.getItem(BG_KEY) === "plain" ? "plain" : "gradient";
}

function systemDark(): boolean {
  return matchMedia("(prefers-color-scheme: dark)").matches;
}

/** The theme choice plus the theme that is actually shown ("system" resolved). Also keeps the favicon in step. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [dark, setDark] = useState(systemDark);

  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  const resolved = theme === "system" ? (dark ? "dark" : "light") : theme;
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (link) link.href = "data:image/svg+xml," + encodeURIComponent(faviconSvg(resolved === "dark"));
  }, [resolved]);

  return [theme, setTheme, resolved] as const;
}
