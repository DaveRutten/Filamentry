import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { pushWait, SPOOLS_CHANGED } from "../shell/data";
import type { InventorySummary, Location, Spool } from "./types";

const REFRESH_MS = 30_000;

/** Spools (everything, filtered in the page), locations and the header summary. Refreshes every 30 s for the "in printer" state. */
export function useInventory() {
  const [spools, setSpools] = useState<Spool[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [summary, setSummary] = useState<InventorySummary | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);

  const reload = useCallback(async () => {
    try {
      const [s, l, sum] = await Promise.all([
        api.get<{ spools: Spool[] }>("/api/spools?includeArchived=1"),
        api.get<{ locations: Location[] }>("/api/locations"),
        api.get<InventorySummary>("/api/inventory/summary"),
      ]);
      if (!alive.current) return;
      setSpools(s.spools);
      setLocations(l.locations);
      setSummary(sum);
      setError(null);
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setLoaded(true);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void reload();
    const id = setInterval(() => void reload(), REFRESH_MS);
    const onChanged = (e: Event) => pushWait(e, reload());
    addEventListener(SPOOLS_CHANGED, onChanged);
    return () => {
      alive.current = false;
      clearInterval(id);
      removeEventListener(SPOOLS_CHANGED, onChanged);
    };
  }, [reload]);

  return { spools, locations, summary, loaded, error, reload };
}
