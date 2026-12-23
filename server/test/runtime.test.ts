import { EventEmitter } from "node:events";
import fs from "node:fs";
import type { MqttClient } from "mqtt";
import { describe, expect, it } from "vitest";
import { PrinterRuntime, RING_SIZE } from "../src/printers/runtime.js";

class FakeClient extends EventEmitter {
  published: { topic: string; payload: string }[] = [];
  subscribed: string[] = [];
  ended = false;
  subscribe(topic: string, cb: (e: Error | null) => void) { this.subscribed.push(topic); cb(null); }
  publish(topic: string, payload: string) { this.published.push({ topic, payload }); }
  end() { this.ended = true; }
}

const fixture = (n: string) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url));

function setup() {
  const fake = new FakeClient();
  let opts: Record<string, unknown> = {};
  const rt = new PrinterRuntime("12345678-aaaa", ((_u: string, o: Record<string, unknown>) => { opts = o; return fake as unknown as MqttClient; }) as never);
  rt.connect({ url: "mqtts://10.0.0.5:8883", username: "bblp", password: "12345678", serial: "SER123456", tlsInsecure: true });
  return { fake, rt, opts: () => opts };
}

describe("PrinterRuntime", () => {
  it("verifies the certificate for the cloud and hides secrets in raw messages", () => {
    const fake = new FakeClient();
    let opts: Record<string, unknown> = {};
    const rt = new PrinterRuntime("cloud-1", ((_u: string, o: Record<string, unknown>) => { opts = o; return fake as unknown as MqttClient; }) as never);
    rt.connect({ url: "mqtts://us.mqtt.bambulab.com:8883", username: "u_1", password: "tok", serial: "SER123456", tlsInsecure: false });
    expect(opts.rejectUnauthorized).toBe(true);
    fake.emit("connect");
    fake.emit("message", "device/SER123456/report", Buffer.from(JSON.stringify({ print: { sn: "SER123456", ipcam: { rtsp_url: "rtsps://bblp:secret@10.0.0.5/streaming" }, net: { info: [{ ip: 1, mac: "aa:bb" }] } } })));
    const raw = JSON.stringify(rt.messages(1));
    expect(raw).not.toContain("secret");
    expect(raw).not.toContain("aa:bb");
    expect(raw).not.toContain("SER123456\"");
  });

  it("subscribes, requests version and pushall on connect, then merges reports", () => {
    const { fake, rt, opts } = setup();
    expect(opts()).toMatchObject({ username: "bblp", rejectUnauthorized: false });
    expect(rt.status).toBe("connecting");
    fake.emit("connect");
    expect(rt.status).toBe("connected");
    expect(fake.subscribed).toEqual(["device/SER123456/report"]);
    expect(fake.published.map((p) => p.topic)).toEqual(["device/SER123456/request", "device/SER123456/request"]);
    expect(JSON.parse(fake.published[1]!.payload)).toEqual({ pushing: { sequence_id: "0", command: "pushall", version: 1, push_target: 1 } });

    fake.emit("message", "device/SER123456/report", fixture("x1c-pushall.json"));
    fake.emit("message", "device/SER123456/report", fixture("p1s-delta.json"));
    const snap = rt.snapshot();
    expect(snap.summary.percent).toBe(43);
    expect(snap.summary.totalLayers).toBe(180);
    expect(snap.summary.firmware).toHaveLength(2);
    const msgs = rt.messages(10);
    expect(msgs).toHaveLength(2);
    expect(msgs[0]!.ts).toBeGreaterThanOrEqual(msgs[1]!.ts);
    expect(JSON.stringify(msgs)).not.toContain("SECRET-SERIAL");
  });

  it("keeps only the last 200 raw messages", () => {
    const { fake, rt } = setup();
    fake.emit("connect");
    for (let i = 0; i < RING_SIZE + 25; i++) fake.emit("message", "t", Buffer.from(JSON.stringify({ print: { layer_num: i } })));
    expect(rt.messages(500)).toHaveLength(RING_SIZE);
    expect(rt.snapshot().summary.layer).toBe(RING_SIZE + 24);
  });

  it("reports a readable error and stops retrying on auth failure", () => {
    const { fake, rt } = setup();
    fake.emit("error", new Error("Connection refused: Not authorized"));
    expect(rt.status).toBe("error");
    expect(rt.lastError).toMatch(/^Authentication failed/);
    expect(fake.ended).toBe(true);
    expect(rt.lastError).not.toContain("12345678");
  });
});
