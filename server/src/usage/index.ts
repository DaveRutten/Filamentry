import type { Repo } from "../db/repo.js";
import type { InventoryService } from "../inventory/service.js";
import type { Notifier } from "../notifications/service.js";
import type { PrinterSnapshot } from "../printers/runtime.js";
import { JobService, type CloudSource, type JobLogger } from "./jobs.js";
import { SlotService, type SlotPrinters } from "./slots.js";

interface Emitter {
  on(event: "change", fn: (snap: PrinterSnapshot) => void): unknown;
  off(event: "change", fn: (snap: PrinterSnapshot) => void): unknown;
}

/** Slot assignments and print usage, fed by printer snapshots. `start()` subscribes; routes use the services directly. */
export class UsageService {
  readonly slots: SlotService;
  readonly jobs: JobService;
  private listener: ((snap: PrinterSnapshot) => void) | null = null;
  private wasConnected = new Set<string>();

  constructor(
    repo: Repo,
    private readonly printers: SlotPrinters & Emitter,
    inventory: InventoryService,
    cloud: CloudSource,
    private readonly opts: { now?: () => number; logger?: JobLogger; retryDelaysMs?: number[]; notifier?: Notifier } = {},
  ) {
    this.slots = new SlotService(repo, printers, inventory, opts.now, opts.notifier);
    this.jobs = new JobService(repo, inventory, cloud, opts);
  }

  /** Slots first, so a job that starts in this snapshot sees the fresh assignment. */
  handle(snap: PrinterSnapshot): void {
    try {
      this.slots.sync(snap);
      this.jobs.onSnapshot(snap);
    } catch (e) {
      this.opts.logger?.error({ err: (e as Error).message }, "usage tracking failed for a printer message");
    }
  }

  start(): void {
    if (this.listener) return;
    this.listener = (snap) => {
      this.handle(snap);
      // A printer that just came back may have finished a print while Filamentry was away.
      if (snap.status !== "connected") this.wasConnected.delete(snap.id);
      else if (!this.wasConnected.has(snap.id)) {
        this.wasConnected.add(snap.id);
        this.jobs.retryPending();
      }
    };
    this.printers.on("change", this.listener);
    this.jobs.retryPending();
  }

  stop(): void {
    if (this.listener) this.printers.off("change", this.listener);
    this.listener = null;
    this.jobs.stop();
  }
}
