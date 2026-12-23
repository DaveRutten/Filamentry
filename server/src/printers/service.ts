import { isIP } from "node:net";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import type { KeyService } from "../crypto/keystate.js";
import type { PrinterRow, Repo } from "../db/repo.js";
import { MQTT_HOST, type Region } from "../bambu/cloud.js";
import { PrinterRuntime, type MqttConnect, type MqttTarget, type PrinterSnapshot } from "./runtime.js";

export interface PrinterInput {
  name: string;
  host?: string;
  serial: string;
  accessCode?: string;
  connection: "lan" | "cloud";
}

export interface PrinterView {
  id: string;
  name: string;
  host: string;
  serial: string;
  connection: "lan" | "cloud";
  accessCodeSet: boolean;
  /** Last two characters only, for recognition. */
  accessCodeHint: string | null;
  /** Reconnects on startup. */
  autoConnect: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface CloudCredentials {
  region: Region;
  uid: string;
  token: string;
}

export class PrinterNotFound extends Error {}
export class PrinterConfigError extends Error {}

export function maskSecret(secret: string): string {
  return secret.length > 2 ? `••••${secret.slice(-2)}` : "••••";
}

export class PrinterService extends EventEmitter {
  private runtimes = new Map<string, PrinterRuntime>();
  /** Set by the bambu service so cloud printers can find the session. */
  cloudCredentials: () => CloudCredentials | null = () => null;

  constructor(
    private readonly repo: Repo,
    private readonly keys: KeyService,
    private readonly mqttConnect?: MqttConnect,
  ) {
    super();
  }

  private runtime(id: string): PrinterRuntime {
    let r = this.runtimes.get(id);
    if (!r) {
      r = new PrinterRuntime(id, this.mqttConnect);
      r.on("change", (snap: PrinterSnapshot) => this.emit("change", snap));
      this.runtimes.set(id, r);
    }
    return r;
  }

  private decryptCode(row: PrinterRow): string {
    return row.accessCode ? this.keys.decrypt("printers", "access_code", row.id, row.accessCode) : "";
  }

  view(row: PrinterRow): PrinterView {
    let hint: string | null = null;
    if (row.accessCode && this.keys.isUnlocked) {
      try {
        hint = maskSecret(this.decryptCode(row));
      } catch {
        hint = null;
      }
    }
    return {
      id: row.id,
      name: row.name,
      host: row.host,
      serial: row.serial,
      connection: row.connection,
      accessCodeSet: Boolean(row.accessCode),
      accessCodeHint: hint,
      autoConnect: row.autoConnect,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  list(): PrinterView[] {
    return this.repo.listPrinters().map((r) => this.view(r));
  }

  get(id: string): PrinterRow {
    const row = this.repo.getPrinter(id);
    if (!row) throw new PrinterNotFound("Printer not found");
    return row;
  }

  create(input: PrinterInput): PrinterView {
    if (input.connection === "lan" && !input.host) throw new PrinterConfigError("A LAN printer needs an IP address");
    const id = randomUUID();
    const now = Date.now();
    const row: PrinterRow = {
      id,
      name: input.name,
      host: input.host ?? "",
      serial: input.serial,
      accessCode: input.accessCode ? this.keys.encrypt("printers", "access_code", id, input.accessCode) : "",
      connection: input.connection,
      autoConnect: false,
      createdAt: now,
      updatedAt: now,
    };
    this.repo.insertPrinter(row);
    return this.view(row);
  }

  update(id: string, patch: Partial<PrinterInput>): PrinterView {
    const row = this.get(id);
    const next: Partial<PrinterRow> = { updatedAt: Date.now() };
    if (patch.name !== undefined) next.name = patch.name;
    if (patch.host !== undefined) next.host = patch.host;
    if (patch.serial !== undefined) next.serial = patch.serial;
    if (patch.connection !== undefined) next.connection = patch.connection;
    if (patch.accessCode) next.accessCode = this.keys.encrypt("printers", "access_code", id, patch.accessCode);
    this.repo.updatePrinter(id, next);
    this.runtimes.get(id)?.disconnect();
    // A changed address or code should take effect for a printer that was following along.
    if (row.autoConnect) this.connect(id);
    return this.view(this.get(id));
  }

  remove(id: string): void {
    this.get(id);
    const r = this.runtimes.get(id);
    r?.disconnect(false);
    r?.removeAllListeners();
    this.runtimes.delete(id);
    this.repo.deletePrinter(id);
  }

  target(row: PrinterRow): MqttTarget {
    if (row.connection === "lan") {
      if (!row.host) throw new PrinterConfigError("This printer has no IP address");
      const code = this.decryptCode(row);
      if (!code) throw new PrinterConfigError("This printer has no access code");
      const h = isIP(row.host) === 6 ? `[${row.host}]` : row.host;
      return { url: `mqtts://${h}:8883`, username: "bblp", password: code, serial: row.serial, tlsInsecure: true };
    }
    const c = this.cloudCredentials();
    if (!c) throw new PrinterConfigError("Log in to your Bambu Lab account first");
    return { url: `mqtts://${MQTT_HOST[c.region]}:8883`, username: `u_${c.uid}`, password: c.token, serial: row.serial, tlsInsecure: false };
  }

  /**
   * Connect sets the auto-connect flag, so the printer is followed again after a restart.
   * A printer that cannot connect right now (no account, wrong code) keeps the flag and shows its error.
   */
  connect(id: string): PrinterSnapshot {
    const row = this.get(id);
    if (!row.autoConnect) this.repo.updatePrinter(id, { autoConnect: true });
    const rt = this.runtime(id);
    try {
      rt.connect(this.target(row));
    } catch (e) {
      rt.disconnect(false);
      rt.status = "error";
      rt.lastError = (e as Error).message;
      rt.emit("change", rt.snapshot());
    }
    return rt.snapshot();
  }

  disconnect(id: string): PrinterSnapshot {
    const row = this.get(id);
    if (row.autoConnect) this.repo.updatePrinter(id, { autoConnect: false });
    const rt = this.runtime(id);
    rt.disconnect();
    return rt.snapshot();
  }

  snapshot(id: string): PrinterSnapshot {
    this.get(id);
    return this.runtime(id).snapshot();
  }

  messages(id: string, limit: number) {
    this.get(id);
    return this.runtime(id).messages(limit);
  }

  ftpsCredentials(id: string): { host: string; code: string } {
    const row = this.get(id);
    if (!row.host) throw new PrinterConfigError("FTPS needs the printer's IP address");
    const code = this.decryptCode(row);
    if (!code) throw new PrinterConfigError("This printer has no access code");
    return { host: row.host, code };
  }

  /**
   * Connects every printer with the auto-connect flag that is not already connecting or connected.
   * Needs the keys to be unlocked (access codes are encrypted); does nothing while locked.
   */
  autoConnectAll(): string[] {
    if (!this.keys.isUnlocked) return [];
    const started: string[] = [];
    for (const row of this.repo.listPrinters()) {
      if (!row.autoConnect) continue;
      const st = this.runtimes.get(row.id)?.status;
      if (st === "connected" || st === "connecting") continue;
      this.connect(row.id);
      started.push(row.id);
    }
    return started;
  }

  shutdown(): void {
    for (const r of this.runtimes.values()) r.disconnect(false);
  }
}
