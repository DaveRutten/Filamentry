import type { Repo } from "../db/repo.js";
import type { PrinterSnapshot } from "../printers/runtime.js";
import type { Notifier } from "./service.js";

interface Emitter {
  on(event: "change", fn: (snap: PrinterSnapshot) => void): unknown;
  off(event: "change", fn: (snap: PrinterSnapshot) => void): unknown;
}

interface Away {
  since: number;
  timer: NodeJS.Timeout | null;
  /** The "went offline" notification was created. */
  told: boolean;
}

/**
 * Turns printer connection changes into notifications: offline after `graceMs` without a connection,
 * and back online with how long it was away. The first connect after the app started says nothing, and a
 * printer the owner disconnected on purpose (autoConnect off) is not "offline".
 */
export class PrinterWatch {
  private connected = new Set<string>();
  private away = new Map<string, Away>();
  private listener = (snap: PrinterSnapshot) => this.handle(snap);

  constructor(
    private readonly printers: Emitter,
    private readonly repo: Repo,
    private readonly notifier: Notifier,
    private readonly opts: { graceMs?: number; now?: () => number } = {},
  ) {}

  start(): void {
    this.printers.on("change", this.listener);
  }

  stop(): void {
    this.printers.off("change", this.listener);
    for (const a of this.away.values()) if (a.timer) clearTimeout(a.timer);
    this.away.clear();
  }

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  handle(snap: PrinterSnapshot): void {
    const printer = this.repo.getPrinter(snap.id);
    if (!printer) return;
    if (snap.status === "connected") {
      const a = this.away.get(snap.id);
      if (a) {
        if (a.timer) clearTimeout(a.timer);
        this.away.delete(snap.id);
        if (a.told) {
          const minutes = Math.max(1, Math.round((this.now() - a.since) / 60_000));
          this.notifier.notify({
            kind: "printer",
            level: "good",
            titleKey: "notif.printer_online.title",
            bodyKey: "notif.printer_online.body",
            params: { printer: printer.name, minutes },
            link: { type: "printer", id: printer.id },
            dedupeKey: `printer-online:${printer.id}`,
          });
        }
      }
      this.connected.add(snap.id);
      return;
    }
    if (!this.connected.has(snap.id) || this.away.has(snap.id)) return;
    this.connected.delete(snap.id);
    if (!printer.autoConnect) return; // disconnected on purpose
    const entry: Away = { since: this.now(), timer: null, told: false };
    this.away.set(snap.id, entry);
    const tell = () => {
      entry.timer = null;
      const p = this.repo.getPrinter(snap.id);
      if (!p || !p.autoConnect || this.away.get(snap.id) !== entry) return;
      entry.told = true;
      this.notifier.notify({
        kind: "printer",
        level: "error",
        titleKey: "notif.printer_offline.title",
        bodyKey: "notif.printer_offline.body",
        params: { printer: p.name },
        link: { type: "printer", id: p.id },
        dedupeKey: `printer-offline:${p.id}`,
      });
    };
    const grace = this.opts.graceMs ?? 30_000;
    if (grace <= 0) tell();
    else {
      entry.timer = setTimeout(tell, grace);
      entry.timer.unref();
    }
  }
}
