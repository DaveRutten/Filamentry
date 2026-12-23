import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { ImportSummary } from "../imports/types";
import { IMPORTS_CHANGED, pushWait, SPOOLS_CHANGED } from "../shell/data";
import type { Costs, RecentPrint } from "./types";

const REFRESH_MS = 30_000;

export interface OverviewData {
  costs: Costs | null;
  recent: RecentPrint[] | null;
  /** Open imports that still have lines to decide on, newest first. */
  imports: ImportSummary[] | null;
  /** True when one of the requests failed (the tiles keep what they had). */
  failed: boolean;
}

/** The figures of the tiles that are not in the inventory: costs, recent prints and open imports. Refreshes every 30 s and when spools or imports change. */
export function useOverviewData(): OverviewData {
  const [costs, setCosts] = useState<Costs | null>(null);
  const [recent, setRecent] = useState<RecentPrint[] | null>(null);
  const [imports, setImports] = useState<ImportSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  const reload = useCallback(async () => {
    const [c, r, i] = await Promise.allSettled([
      api.get<Costs>("/api/overview/costs"),
      api.get<{ prints: RecentPrint[] }>("/api/overview/recent-prints?limit=6"),
      api.get<{ imports: ImportSummary[] }>("/api/imports"),
    ]);
    if (!alive.current) return;
    if (c.status === "fulfilled") setCosts(c.value);
    if (r.status === "fulfilled") setRecent(r.value.prints);
    if (i.status === "fulfilled") setImports(i.value.imports.filter((x) => x.status === "open" && x.counts.draft > 0).sort((a, b) => b.createdAt - a.createdAt));
    setFailed([c, r, i].some((x) => x.status === "rejected"));
  }, []);

  useEffect(() => {
    alive.current = true;
    void reload();
    const id = setInterval(() => void reload(), REFRESH_MS);
    const onSpools = (e: Event) => pushWait(e, reload());
    const onImports = () => void reload();
    addEventListener(SPOOLS_CHANGED, onSpools);
    addEventListener(IMPORTS_CHANGED, onImports);
    return () => {
      alive.current = false;
      clearInterval(id);
      removeEventListener(SPOOLS_CHANGED, onSpools);
      removeEventListener(IMPORTS_CHANGED, onImports);
    };
  }, [reload]);

  return { costs, recent, imports, failed };
}
