import { useEffect, useState } from "react";
import { api } from "../api";
import { AddSpoolDialog } from "../inventory/AddSpoolDialog";
import type { Location, Spool } from "../inventory/types";
import { announceSpoolsChanged } from "./data";

const OPEN_EVENT = "filamentry:add-spool";
type AddTab = "manual" | "ams";

/** Opens the add-spool dialog from any page (the top bar, the inventory page). */
export function openAddSpool(tab: AddTab = "manual"): void {
  dispatchEvent(new CustomEvent<AddTab>(OPEN_EVENT, { detail: tab }));
}

/** One add-spool dialog for the whole app, listening for openAddSpool(). */
export function AddSpoolHost() {
  const [tab, setTab] = useState<AddTab | null>(null);
  const [locations, setLocations] = useState<Location[] | null>(null);

  useEffect(() => {
    const on = (e: Event) => setTab((e as CustomEvent<AddTab>).detail);
    addEventListener(OPEN_EVENT, on);
    return () => removeEventListener(OPEN_EVENT, on);
  }, []);

  useEffect(() => {
    if (!tab) return;
    let alive = true;
    api.get<{ locations: Location[] }>("/api/locations").then((r) => { if (alive) setLocations(r.locations); }, () => { if (alive) setLocations([]); });
    return () => { alive = false; };
  }, [tab]);

  if (!tab || !locations) return null;

  const openSpool = async (id: string) => {
    try {
      const r = await api.get<{ spools: Spool[] }>("/api/spools?includeArchived=1");
      const hit = r.spools.find((s) => s.id === id);
      if (hit) location.hash = `#/inventory/${hit.code}`;
    } catch {
      /* the spool list is shown on the inventory page anyway */
    }
  };

  return (
    <AddSpoolDialog
      // a fresh dialog per opening, so the tab and form start clean
      key={tab}
      locations={locations}
      initialTab={tab}
      onClose={() => setTab(null)}
      onOpenSpool={(id) => void openSpool(id)}
      onSaved={async (created) => {
        setTab(null);
        // wait for the inventory page (when it is open) to know the new spool before its link is opened
        await announceSpoolsChanged();
        if (created.length === 1) location.hash = `#/inventory/${created[0]!.code}`;
      }}
    />
  );
}
