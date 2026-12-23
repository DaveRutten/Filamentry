export type KeyState = "ready" | "locked" | "new";
export interface SetupState { state: KeyState; recoveryPending: boolean }

export interface AmsTray {
  id: number; empty: boolean; trayType: string | null; color: string | null; cols: string[];
  trayUuid: string | null; tagUid: string | null; rfid: boolean; trayInfoIdx: string | null;
  subBrands: string | null; weight: number | null; diameter: number | null; remain: number | null;
}
export interface AmsUnit { id: number; humidity: number | null; temp: number | null; trays: AmsTray[] }
export interface Summary {
  gcodeState: string | null; percent: number | null; layer: number | null; totalLayers: number | null;
  remainingTime: number | null; subtaskName: string | null; gcodeFile: string | null; printType: string | null;
  failReason: string | null; trayNow: number | null; trayNowKind: "none" | "external" | "ams" | null;
  trayNowAms: number | null; trayNowSlot: number | null; ams: AmsUnit[]; externalSpool: AmsTray | null;
  firmware: { name: string; swVer: string | null; hwVer: string | null }[];
}
export type ConnStatus = "disconnected" | "connecting" | "connected" | "error";
export interface Snapshot { id: string; status: ConnStatus; lastError: string | null; lastMessageAt: number | null; summary: Summary }
export interface Printer {
  id: string; name: string; host: string; serial: string; connection: "lan" | "cloud";
  accessCodeSet: boolean; accessCodeHint: string | null; autoConnect: boolean; createdAt: number; updatedAt: number;
}
export interface RawMessage { ts: number; topic: string; payload: unknown }
export interface FtpEntry { name: string; size: number; modifiedAt: string | null; isDirectory: boolean }
export interface FtpsResult { ok: boolean; error: string | null; listings: Record<string, { entries: FtpEntry[]; error: string | null }> }

export type Region = "global" | "china";
export interface BambuAccount {
  linked: boolean; region: Region | null; emailMasked: string | null; uid: string | null;
  obtainedAt: number | null; expiresAt: number | null; needsLogin: boolean; pending: "code" | "tfa" | null;
}
export interface BambuDevice {
  devId: string; name: string; online: boolean | null; printStatus: string | null; model: string | null;
  product: string | null; nozzleDiameter: number | null;
}
export interface TaskSlot {
  amsId: number | null; slotId: number | null; sourceColor: string | null; targetColor: string | null;
  filamentType: string | null; filamentId: string | null; weight: number | null;
}
export interface CloudTask {
  id: string | null; title: string; status: number | null; startTime: string | null; endTime: string | null; weight: number | null;
  length: number | null; costTime: number | null; plateIndex: number | null; deviceId: string | null;
  deviceName: string | null; slots: TaskSlot[];
}
export interface About {
  version: string; dataDir: string; keyDir: string; database: { scheme: string; file: string }; repository: string; license: string;
}
