import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { DEFAULT_CURRENCY, setCurrency } from "./format";
import { applyAppearance, cacheAppearance, type Theme } from "./shell/appearance";

export type NotifKind = "print" | "stock" | "import" | "printer";
export const NOTIF_KINDS: readonly NotifKind[] = ["print", "stock", "import", "printer"];
export const START_PAGES = ["inventory", "import", "printers", "prints"] as const;
export type StartPage = (typeof START_PAGES)[number];

/** What GET /api/prefs returns. */
export interface Prefs {
  theme: Theme;
  grain: boolean;
  gradient: boolean;
  /** "overview" is allowed by the server for part C; the app falls back to the inventory until it exists. */
  startPage: string;
  currency: string;
  notifications: Record<NotifKind, boolean>;
  lowStockGrams: number;
  overviewLayout: unknown;
}
export type PrefsPatch = Partial<Omit<Prefs, "notifications">> & { notifications?: Partial<Record<NotifKind, boolean>> };

export const DEFAULT_PREFS: Prefs = {
  theme: "system",
  grain: true,
  gradient: true,
  startPage: "inventory",
  currency: DEFAULT_CURRENCY,
  notifications: { print: true, stock: true, import: true, printer: true },
  lowStockGrams: 150,
  overviewLayout: null,
};

/** Merges a patch into preferences (the notification switches merge one level deep). */
export function mergePrefs(p: Prefs, patch: PrefsPatch): Prefs {
  return { ...p, ...patch, notifications: { ...p.notifications, ...patch.notifications } } as Prefs;
}

interface Ctx { prefs: Prefs; loaded: boolean; update: (patch: PrefsPatch) => Promise<void> }
const PrefsContext = createContext<Ctx>({ prefs: DEFAULT_PREFS, loaded: false, update: async () => undefined });
export const usePrefs = () => useContext(PrefsContext);

/**
 * Loads the signed-in user's preferences from the server. The browser keeps theme, grain and background only as a
 * cache so the first paint is right; the server is the source of truth. Changes show at once and are saved in the background.
 */
export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [loaded, setLoaded] = useState(false);
  const latest = useRef(prefs);
  latest.current = prefs;

  useEffect(() => {
    let alive = true;
    api.get<Prefs>("/api/prefs").then(
      (p) => { if (alive) { setPrefs(mergePrefs(DEFAULT_PREFS, p)); setLoaded(true); } },
      () => { if (alive) setLoaded(true); },
    );
    return () => { alive = false; };
  }, []);

  // Until the server answered, the cached values from the first paint stay in place.
  useEffect(() => {
    if (!loaded) return;
    cacheAppearance(prefs);
    applyAppearance(prefs);
    setCurrency(prefs.currency);
  }, [prefs, loaded]);

  const update = useCallback(async (patch: PrefsPatch) => {
    const before = latest.current;
    setPrefs((p) => mergePrefs(p, patch));
    try {
      const saved = await api.put<Prefs>("/api/prefs", patch);
      setPrefs(mergePrefs(DEFAULT_PREFS, saved));
    } catch (e) {
      setPrefs(before);
      throw e;
    }
  }, []);

  const value = useMemo(() => ({ prefs, loaded, update }), [prefs, loaded, update]);
  return <PrefsContext.Provider value={value}>{children}</PrefsContext.Provider>;
}
