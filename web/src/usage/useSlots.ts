import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { SlotView } from "./types";

/** Slots of one printer with their assignments. Reloads when `stamp` changes (a printer message) but at most every 2 s. */
export function useSlots(printerId: string, stamp: string) {
  const [slots, setSlots] = useState<SlotView[] | null>(null);
  const alive = useRef(true);
  const last = useRef(0);
  const load = useCallback(async () => {
    last.current = Date.now();
    try {
      const r = await api.get<{ slots: SlotView[] }>(`/api/printers/${printerId}/slots`);
      if (alive.current) setSlots(r.slots);
    } catch {
      if (alive.current) setSlots((s) => s ?? []);
    }
  }, [printerId]);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    const wait = Math.max(0, 2000 - (Date.now() - last.current));
    const id = setTimeout(() => void load(), wait);
    return () => clearTimeout(id);
  }, [load, stamp]);
  return { slots, reload: load };
}
