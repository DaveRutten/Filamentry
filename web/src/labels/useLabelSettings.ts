import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { FormatId } from "./layout";

export interface LabelSettings {
  baseUrl: string;
  format: FormatId;
  color: boolean;
}

const FALLBACK: LabelSettings = { baseUrl: "", format: "tape12", color: false };

export function useLabelSettings() {
  const [settings, setSettings] = useState<LabelSettings>(FALLBACK);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    api.get<LabelSettings>("/api/settings/labels").then(
      (s) => { if (alive) { setSettings(s); setLoaded(true); } },
      () => { if (alive) setLoaded(true); },
    );
    return () => { alive = false; };
  }, []);

  /** Saves a change; throws the server's message when it is refused. */
  const save = useCallback(async (patch: Partial<LabelSettings>) => {
    const next = await api.put<LabelSettings>("/api/settings/labels", patch);
    setSettings(next);
    return next;
  }, []);

  /** Changes the value on screen right away and saves it quietly (format and colour choices). */
  const remember = useCallback((patch: Partial<LabelSettings>) => {
    setSettings((s) => ({ ...s, ...patch }));
    api.put<LabelSettings>("/api/settings/labels", patch).catch(() => undefined);
  }, []);

  return { settings, loaded, save, remember };
}
