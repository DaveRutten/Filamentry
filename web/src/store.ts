import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import type { BambuAccount, Printer, Snapshot } from "./types";

export interface PrinterEntry extends Printer { snapshot: Snapshot }

/** Printer list plus live snapshots from the SSE stream. */
export function usePrinters(enabled: boolean) {
  const [printers, setPrinters] = useState<PrinterEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const r = await api.get<{ printers: PrinterEntry[] }>("/api/printers");
      setPrinters(r.printers);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void reload();
    const es = new EventSource("/api/events");
    es.addEventListener("printer", (ev) => {
      const snap = JSON.parse((ev as MessageEvent<string>).data) as Snapshot;
      setPrinters((list) => list.map((p) => (p.id === snap.id ? { ...p, snapshot: snap } : p)));
    });
    return () => es.close();
  }, [enabled, reload]);

  return { printers, loaded, error, reload };
}

export function useAccount(enabled: boolean) {
  const [account, setAccount] = useState<BambuAccount | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const reload = useCallback(async () => {
    try {
      const a = await api.get<BambuAccount>("/api/bambu/account");
      if (alive.current) setAccount(a);
    } catch {
      /* the shell shows server errors elsewhere */
    }
  }, []);
  useEffect(() => { if (enabled) void reload(); }, [enabled, reload]);
  return { account, setAccount, reload };
}
