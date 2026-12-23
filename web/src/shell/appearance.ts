import { useEffect, useState } from "react";
import { faviconSvg } from "./Logo";

export type Theme = "light" | "dark" | "system";
export const THEMES: readonly Theme[] = ["light", "dark", "system"];

// The server holds the preferences. These keys are only a cache, so the first paint has the right theme.
const THEME_KEY = "filamentry.theme";
const GRAIN_KEY = "filamentry.grain";
const BG_KEY = "filamentry.bg";

export interface AppearancePrefs { theme: Theme; grain: boolean; gradient: boolean }

function cachedTheme(): Theme {
  const v = localStorage.getItem(THEME_KEY);
  return THEMES.includes(v as Theme) ? (v as Theme) : "system";
}

/** Sets theme, grain and background on <html>. Without arguments it uses the cache (before the first render, so nothing flashes). */
export function applyAppearance(p?: AppearancePrefs): void {
  const root = document.documentElement;
  root.dataset.theme = p ? p.theme : cachedTheme();
  root.dataset.grain = p ? (p.grain ? "on" : "off") : localStorage.getItem(GRAIN_KEY) === "off" ? "off" : "on";
  root.dataset.bg = p ? (p.gradient ? "gradient" : "plain") : localStorage.getItem(BG_KEY) === "plain" ? "plain" : "gradient";
}

export function cacheAppearance(p: AppearancePrefs): void {
  localStorage.setItem(THEME_KEY, p.theme);
  localStorage.setItem(GRAIN_KEY, p.grain ? "on" : "off");
  localStorage.setItem(BG_KEY, p.gradient ? "gradient" : "plain");
}

function systemDark(): boolean {
  return matchMedia("(prefers-color-scheme: dark)").matches;
}

/** The theme that is actually shown ("system" resolved), kept in step with the favicon. */
export function useResolvedTheme(theme: Theme): "light" | "dark" {
  const [dark, setDark] = useState(systemDark);
  useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const resolved = theme === "system" ? (dark ? "dark" : "light") : theme;
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (link) link.href = "data:image/svg+xml," + encodeURIComponent(faviconSvg(resolved === "dark"));
  }, [resolved]);
  return resolved;
}
