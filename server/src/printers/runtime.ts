import { EventEmitter } from "node:events";
import mqtt, { type IClientOptions, type MqttClient } from "mqtt";
import { mergeReport, parseSummary, type PrintSummary } from "../bambu/parser.js";
import { describeConnectionError } from "./errors.js";

export type ConnStatus = "disconnected" | "connecting" | "connected" | "error";

export interface RawMessage {
  ts: number;
  topic: string;
  payload: unknown;
}

export interface MqttTarget {
  url: string;
  username: string;
  password: string;
  serial: string;
  /** Only for the printer itself on the LAN: it uses a self-signed certificate. The cloud is always verified. */
  tlsInsecure: boolean;
}

export interface PrinterSnapshot {
  id: string;
  status: ConnStatus;
  lastError: string | null;
  lastMessageAt: number | null;
  summary: PrintSummary;
}

export const RING_SIZE = 200;
const HIDDEN = new Set(["sn", "access_code", "dev_access_code", "password", "token", "rtsp_url", "url", "ssid", "mac"]);

function hide(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hide);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, HIDDEN.has(k) ? "[hidden]" : hide(v)]));
  }
  return value;
}

export type MqttConnect = (url: string, opts: IClientOptions) => MqttClient;

/** One printer connection: status, last error, merged state, raw message ring buffer. */
export class PrinterRuntime extends EventEmitter {
  status: ConnStatus = "disconnected";
  lastError: string | null = null;
  lastMessageAt: number | null = null;
  private state: Record<string, unknown> = {};
  private ring: RawMessage[] = [];
  private client: MqttClient | null = null;

  constructor(readonly id: string, private readonly connectFn: MqttConnect = (u, o) => mqtt.connect(u, o)) {
    super();
  }

  snapshot(): PrinterSnapshot {
    return { id: this.id, status: this.status, lastError: this.lastError, lastMessageAt: this.lastMessageAt, summary: parseSummary(this.state) };
  }

  messages(limit = 50): RawMessage[] {
    return this.ring.slice(-limit).reverse();
  }

  private setStatus(status: ConnStatus, error: string | null = this.lastError): void {
    this.status = status;
    this.lastError = status === "connected" ? null : error;
    this.emit("change", this.snapshot());
  }

  connect(target: MqttTarget): void {
    this.disconnect(false);
    this.setStatus("connecting", null);
    // LAN: the printer's certificate is self-signed (TODO to verify: pin Bambu's printer CA). Cloud: normal CA check.
    const client = this.connectFn(target.url, {
      username: target.username,
      password: target.password,
      clientId: `filamentry_${this.id.slice(0, 8)}_${Math.random().toString(16).slice(2, 8)}`,
      rejectUnauthorized: !target.tlsInsecure,
      connectTimeout: 10_000,
      reconnectPeriod: 5_000,
      keepalive: 30,
      clean: true,
    });
    this.client = client;
    const report = `device/${target.serial}/report`;
    const request = `device/${target.serial}/request`;

    client.on("connect", () => {
      this.setStatus("connected");
      client.subscribe(report, (err) => {
        if (err) this.setStatus("error", `Subscribe failed: ${err.message}`);
      });
      client.publish(request, JSON.stringify({ info: { sequence_id: "0", command: "get_version" } }));
      client.publish(request, JSON.stringify({ pushing: { sequence_id: "0", command: "pushall", version: 1, push_target: 1 } }));
    });
    client.on("message", (topic, buf) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(buf.toString("utf8"));
      } catch {
        parsed = { unparsed: buf.toString("utf8").slice(0, 500) };
      }
      this.lastMessageAt = Date.now();
      this.ring.push({ ts: this.lastMessageAt, topic, payload: hide(parsed) });
      if (this.ring.length > RING_SIZE) this.ring.splice(0, this.ring.length - RING_SIZE);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        this.state = mergeReport(this.state, parsed as Record<string, unknown>);
      }
      this.emit("change", this.snapshot());
    });
    client.on("error", (err) => {
      const text = describeConnectionError(err, "mqtt");
      this.setStatus("error", text);
      if (/^Authentication failed/.test(text)) client.end(true); // retrying a wrong code only hammers the printer
    });
    client.on("close", () => {
      if (this.status === "connected" || this.status === "connecting") this.setStatus("disconnected");
    });
    client.on("reconnect", () => {
      if (this.status !== "error") this.setStatus("connecting");
    });
  }

  disconnect(emit = true): void {
    const c = this.client;
    this.client = null;
    if (c) {
      c.removeAllListeners();
      c.on("error", () => undefined);
      c.end(true);
    }
    if (emit) this.setStatus("disconnected", null);
    else {
      this.status = "disconnected";
    }
  }

  resetState(): void {
    this.state = {};
    this.ring = [];
    this.lastMessageAt = null;
  }
}
