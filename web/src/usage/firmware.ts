/**
 * Readable rows for the firmware modules a Bambu printer reports in `info.module`.
 * Seen on an X1C with an AMS 2 Pro: ota, n3f/0, mc, mc-sub, th, ap. The other names
 * (ams, ams_f1, n3s, xm, laser) come from community notes and are still to verify.
 */
export type FwPart = "printer" | "ams" | "toolhead" | "motion" | "motionSub" | "board" | "other";

export interface FwRow {
  part: FwPart;
  /** Unit name for AMS rows, e.g. "AMS 2 Pro A". */
  unit: string | null;
  /** The module name as the printer sends it, for the tooltip and unknown parts. */
  raw: string;
  version: string | null;
  hardware: string | null;
}

const AMS_FAMILIES: Record<string, string> = { ams: "AMS", ams_f1: "AMS lite", n3f: "AMS 2 Pro", n3s: "AMS HT" };
const SIMPLE: Record<string, FwPart> = { ota: "printer", th: "toolhead", mc: "motion", "mc-sub": "motionSub", ap: "board" };
const ORDER: FwPart[] = ["printer", "ams", "toolhead", "motion", "motionSub", "board", "other"];

function clean(v: string | null): string | null {
  const s = v?.trim() ?? "";
  return s === "" || /^n\/?a$/i.test(s) ? null : s;
}

function unitName(index: number): string {
  return index >= 0 && index <= 3 ? String.fromCharCode(65 + index) : `#${index}`;
}

export function firmwareRows(modules: { name: string; swVer: string | null; hwVer: string | null }[]): FwRow[] {
  const rows = modules
    .filter((m) => m.name.trim() !== "")
    .map((m): FwRow => {
      const raw = m.name.trim();
      const version = clean(m.swVer);
      const hardware = clean(m.hwVer);
      const [family = "", idx] = raw.split("/");
      const ams = AMS_FAMILIES[family.toLowerCase()];
      if (ams) {
        const n = Number(idx ?? "0");
        return { part: "ams", unit: `${ams} ${unitName(Number.isFinite(n) ? n : 0)}`, raw, version, hardware };
      }
      return { part: SIMPLE[raw.toLowerCase()] ?? "other", unit: null, raw, version, hardware };
    });
  return rows.sort((a, b) => ORDER.indexOf(a.part) - ORDER.indexOf(b.part) || (a.unit ?? a.raw).localeCompare(b.unit ?? b.raw));
}

/** Product name of each AMS unit by its number, from the firmware modules ("n3f/0" is unit 0, an AMS 2 Pro). */
export function amsFamilies(modules: { name: string }[]): Map<number, string> {
  const out = new Map<number, string>();
  for (const m of modules) {
    const [family = "", idx] = m.name.trim().split("/");
    const name = AMS_FAMILIES[family.toLowerCase()];
    const n = Number(idx ?? "0");
    if (name && Number.isFinite(n)) out.set(n, name);
  }
  return out;
}
