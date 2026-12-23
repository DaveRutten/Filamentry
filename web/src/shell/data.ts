import { useEffect, useState } from "react";
import { api } from "../api";
import type { ImportSummary } from "../imports/types";

/** Fired after spools were added, changed or removed from anywhere (the add dialog in the shell, for one). */
export const SPOOLS_CHANGED = "filamentry:spools-changed";
interface SpoolsChanged { waits?: Promise<unknown>[] }

/** Tells every listener the spools changed; resolves when the ones that are mounted have reloaded. */
export function announceSpoolsChanged(): Promise<unknown> {
  const waits: Promise<unknown>[] = [];
  dispatchEvent(new CustomEvent<SpoolsChanged>(SPOOLS_CHANGED, { detail: { waits } }));
  return Promise.all(waits);
}
export function pushWait(e: Event, p: Promise<unknown>): void {
  (e as CustomEvent<SpoolsChanged>).detail?.waits?.push(p);
}
/** Fired after imports changed (a line was confirmed, an import was discarded). */
export const IMPORTS_CHANGED = "filamentry:imports-changed";

/** Import lines still waiting for a decision, over all open imports. Refreshes on navigation and every 30 s. */
export function useImportPending(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () => {
      api.get<{ imports: ImportSummary[] }>("/api/imports").then(
        (r) => { if (alive) setN(r.imports.filter((i) => i.status === "open").reduce((sum, i) => sum + i.counts.draft, 0)); },
        () => undefined,
      );
    };
    load();
    const id = setInterval(load, 30_000);
    addEventListener("hashchange", load);
    addEventListener(IMPORTS_CHANGED, load);
    return () => { alive = false; clearInterval(id); removeEventListener("hashchange", load); removeEventListener(IMPORTS_CHANGED, load); };
  }, []);
  return n;
}

/** The server version from /api/health, for the foot of the side menu. */
export function useVersion(): string | null {
  const [v, setV] = useState<string | null>(null);
  useEffect(() => {
    api.get<{ version: string }>("/api/health").then((r) => setV(r.version), () => undefined);
  }, []);
  return v;
}
