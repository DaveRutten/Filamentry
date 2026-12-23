import type { SpoolView } from "../inventory/service.js";
import type { Finish, SpoolStatus } from "../db/schema.js";

/** The few spool fields the printer and print screens need. */
export interface SpoolBrief {
  id: string;
  code: string;
  status: SpoolStatus;
  manufacturer: string;
  line: string;
  material: string;
  colorName: string;
  colors: string[];
  finish: Finish | null;
  netWeight: number;
  remaining: number;
  percent: number;
  needsWeighing: boolean;
}

export function toBrief(s: SpoolView): SpoolBrief {
  const f = s.filament;
  return {
    id: s.id,
    code: s.code,
    status: s.status,
    manufacturer: f.manufacturer.name,
    line: f.line,
    material: f.material,
    colorName: f.colorName,
    colors: f.colors,
    finish: f.finish,
    netWeight: f.netWeight,
    remaining: s.remaining,
    percent: s.percent,
    needsWeighing: s.needsWeighing,
  };
}
