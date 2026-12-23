/** Pure parsing of Bambu printer MQTT reports into a summary. Everything here is "to verify" against real firmware. */

export interface AmsTray {
  id: number;
  empty: boolean;
  trayType: string | null;
  /** RRGGBBAA hex */
  color: string | null;
  cols: string[];
  trayUuid: string | null;
  tagUid: string | null;
  rfid: boolean;
  trayInfoIdx: string | null;
  subBrands: string | null;
  weight: number | null;
  diameter: number | null;
  remain: number | null;
}

export interface AmsUnit {
  id: number;
  /** Bambu's humidity level (1 to 5). */
  humidity: number | null;
  /** Relative humidity in percent, sent by newer AMS units (AMS 2 Pro, AMS HT). */
  humidityPct: number | null;
  temp: number | null;
  trays: AmsTray[];
}

export interface FirmwareModule {
  name: string;
  swVer: string | null;
  hwVer: string | null;
}

export interface PrintSummary {
  gcodeState: string | null;
  percent: number | null;
  layer: number | null;
  totalLayers: number | null;
  /** Unit unverified (minutes on most firmware). */
  remainingTime: number | null;
  subtaskName: string | null;
  gcodeFile: string | null;
  printType: string | null;
  failReason: string | null;
  trayNow: number | null;
  /** none | external | ams */
  trayNowKind: "none" | "external" | "ams" | null;
  trayNowAms: number | null;
  trayNowSlot: number | null;
  ams: AmsUnit[];
  externalSpool: AmsTray | null;
  firmware: FirmwareModule[];
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Deep merge for delta updates: objects merge, everything else (including arrays) is replaced. */
export function deepMerge(base: Obj, patch: Obj): Obj {
  const out: Obj = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    const cur = out[k];
    out[k] = isObj(cur) && isObj(v) ? deepMerge(cur, v) : v;
  }
  return out;
}

/** AMS unit lists merge by unit id and tray lists by tray id, so a delta with one tray keeps the others. */
export function mergeReport(prev: Obj, message: Obj): Obj {
  const next: Obj = { ...prev };
  if (isObj(message.print)) {
    const p = isObj(prev.print) ? prev.print : {};
    const incoming = message.print;
    let merged = deepMerge(p, { ...incoming, ams: undefined });
    if (incoming.ams === undefined) delete merged.ams;
    if (isObj(incoming.ams)) merged = { ...merged, ams: mergeAms(isObj(p.ams) ? p.ams : {}, incoming.ams) };
    else if (isObj(p.ams) && !("ams" in merged)) merged.ams = p.ams;
    next.print = merged;
  }
  if (isObj(message.info)) next.info = message.info; // get_version replies are complete
  return next;
}

function mergeAms(prev: Obj, inc: Obj): Obj {
  const out = deepMerge(prev, { ...inc, ams: undefined });
  delete out.ams;
  const prevUnits = Array.isArray(prev.ams) ? (prev.ams as unknown[]) : [];
  const incUnits = Array.isArray(inc.ams) ? (inc.ams as unknown[]) : null;
  if (!incUnits) {
    if (prevUnits.length) out.ams = prevUnits;
    return out;
  }
  const units = [...prevUnits];
  for (const u of incUnits) {
    if (!isObj(u)) continue;
    const idx = units.findIndex((x) => isObj(x) && String(x.id) === String(u.id));
    if (idx < 0) {
      units.push(u);
      continue;
    }
    const old = units[idx] as Obj;
    const merged = deepMerge(old, { ...u, tray: undefined });
    delete merged.tray;
    const trays = Array.isArray(old.tray) ? [...(old.tray as unknown[])] : [];
    if (Array.isArray(u.tray)) {
      for (const t of u.tray) {
        if (!isObj(t)) continue;
        const ti = trays.findIndex((x) => isObj(x) && String(x.id) === String(t.id));
        if (ti < 0) trays.push(t);
        else trays[ti] = Object.keys(t).length <= 1 ? t : deepMerge(trays[ti] as Obj, t);
      }
    }
    if (trays.length) merged.tray = trays;
    units[idx] = merged;
  }
  out.ams = units;
  return out;
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v);
  return s === "" ? null : s;
}

function isZeroUid(v: string | null): boolean {
  return v === null || /^0+$/.test(v);
}

export function parseTray(t: unknown): AmsTray {
  const o = isObj(t) ? t : {};
  const id = num(o.id) ?? 0;
  const keys = Object.keys(o).filter((k) => k !== "id");
  const tagUid = str(o.tag_uid);
  const cols = Array.isArray(o.cols) ? o.cols.map((c) => String(c)).filter(Boolean) : [];
  const trayType = str(o.tray_type);
  return {
    id,
    empty: keys.length === 0 || (trayType === null && str(o.tray_color) === null),
    trayType,
    color: str(o.tray_color),
    cols,
    trayUuid: isZeroUid(str(o.tray_uuid)) ? null : str(o.tray_uuid),
    tagUid: isZeroUid(tagUid) ? null : tagUid,
    rfid: !isZeroUid(tagUid),
    trayInfoIdx: str(o.tray_info_idx),
    subBrands: str(o.tray_sub_brands),
    weight: num(o.tray_weight),
    diameter: num(o.tray_diameter),
    remain: num(o.remain),
  };
}

export function parseSummary(state: Obj): PrintSummary {
  const print = isObj(state.print) ? state.print : {};
  const amsRoot = isObj(print.ams) ? print.ams : {};
  const units = Array.isArray(amsRoot.ams) ? amsRoot.ams : [];
  const trayNow = num(print.tray_now) ?? num(amsRoot.tray_now);

  let kind: PrintSummary["trayNowKind"] = null;
  let amsIdx: number | null = null;
  let slot: number | null = null;
  if (trayNow !== null) {
    if (trayNow === 255) kind = "none";
    else if (trayNow === 254) kind = "external";
    else {
      kind = "ams";
      amsIdx = Math.floor(trayNow / 4);
      slot = trayNow % 4;
    }
  }

  const info = isObj(state.info) ? state.info : {};
  const modules = Array.isArray(info.module) ? info.module : [];

  return {
    gcodeState: str(print.gcode_state),
    percent: num(print.mc_percent),
    layer: num(print.layer_num),
    totalLayers: num(print.total_layer_num),
    remainingTime: num(print.mc_remaining_time),
    subtaskName: str(print.subtask_name),
    gcodeFile: str(print.gcode_file),
    printType: str(print.print_type),
    failReason: str(print.fail_reason),
    trayNow,
    trayNowKind: kind,
    trayNowAms: amsIdx,
    trayNowSlot: slot,
    ams: units.filter(isObj).map((u) => ({
      id: num(u.id) ?? 0,
      humidity: num(u.humidity),
      humidityPct: num(u.humidity_raw),
      temp: num(u.temp),
      trays: (Array.isArray(u.tray) ? u.tray : []).map(parseTray),
    })),
    externalSpool: isObj(print.vt_tray) ? parseTray(print.vt_tray) : null,
    // `sn` is deliberately left out.
    firmware: modules.filter(isObj).map((m) => ({ name: String(m.name ?? ""), swVer: str(m.sw_ver), hwVer: str(m.hw_ver) })),
  };
}
