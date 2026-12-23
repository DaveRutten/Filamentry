import { describe, expect, it } from "vitest";
import { dayGroup, groupByDay, notifAction } from "./notifications";
import { PAGES, searchPages } from "./pages";
import en from "../i18n/en.json";
import nl from "../i18n/nl.json";

const NOW = new Date(2026, 11, 23, 15, 0).getTime();
const at = (d: number, h = 12) => new Date(2026, 11, d, h, 0).getTime();

describe("day groups", () => {
  it("sorts into today, yesterday and earlier", () => {
    expect(dayGroup(at(23, 0), NOW)).toBe("today");
    expect(dayGroup(at(22, 23), NOW)).toBe("yesterday");
    expect(dayGroup(at(21, 23), NOW)).toBe("earlier");
    expect(dayGroup(new Date(2026, 10, 1).getTime(), NOW)).toBe("earlier");
  });
  it("keeps the order inside a group and leaves empty groups out", () => {
    const g = groupByDay([{ createdAt: at(23, 14) }, { createdAt: at(23, 9) }, { createdAt: at(10) }], NOW);
    expect(g.map((x) => x.group)).toEqual(["today", "earlier"]);
    expect(g[0]!.items.map((i) => i.createdAt)).toEqual([at(23, 14), at(23, 9)]);
  });
});

describe("notification actions", () => {
  it("links each kind of target", () => {
    expect(notifAction({ link: { type: "spool", id: "x" }, params: { code: "F-0007" } })).toEqual({ label: "notif.action.spool", hash: "#/s/F-0007" });
    expect(notifAction({ link: { type: "spool", id: "x" }, params: {} })?.hash).toBe("#/inventory");
    expect(notifAction({ link: { type: "job", id: "j 1" }, params: {} })?.hash).toBe("#/prints/j%201");
    expect(notifAction({ link: { type: "prints", id: null }, params: {} })?.hash).toBe("#/prints");
    expect(notifAction({ link: { type: "import", id: "i1" }, params: {} })?.hash).toBe("#/import/i1");
    expect(notifAction({ link: { type: "printer", id: "p" }, params: {} })?.hash).toBe("#/printers");
    expect(notifAction({ link: null, params: {} })).toBeNull();
  });
});

describe("page search", () => {
  const tr = (d: Record<string, string>) => (k: string) => d[k] ?? k;
  it("finds settings by title or by the words on them, in both languages", () => {
    const en_ = tr(en as Record<string, string>);
    expect(searchPages("theme", en_).map((r) => r.entry.hash)).toContain("#/profile/appearance");
    expect(searchPages("sessions", en_)[0]!.entry.hash).toBe("#/profile/sessions");
    expect(searchPages("bambu", en_).some((r) => r.entry.hash === "#/profile/connections")).toBe(true);
    const nl_ = tr({ ...(en as Record<string, string>), ...(nl as Record<string, string>) });
    expect(searchPages("meldingen", nl_)[0]!.entry.hash).toBe("#/profile/notifications");
    expect(searchPages("valuta", nl_)[0]!.entry.hash).toBe("#/profile/appearance");
    expect(searchPages("zzzzqq", en_)).toEqual([]);
    expect(searchPages("  ", en_)).toEqual([]);
  });
  it("every entry has a title and words in English and Dutch", () => {
    for (const p of PAGES) {
      for (const k of [`page.${p.id}`, `page.${p.id}.words`]) {
        expect((en as Record<string, string>)[k], k).toBeTruthy();
        expect((nl as Record<string, string>)[k], k).toBeTruthy();
      }
    }
  });
});

import { hashId, hashQuery } from "./deeplink";
describe("deep links", () => {
  it("reads the id and the query from the hash", () => {
    expect(hashId("prints", "#/prints/abc-1")).toBe("abc-1");
    expect(hashId("prints", "#/prints/j%201/")).toBe("j 1");
    expect(hashId("prints", "#/prints")).toBeNull();
    expect(hashId("import", "#/prints/x")).toBeNull();
    expect(hashQuery("q", "#/inventory?q=bambu%20jade")).toBe("bambu jade");
    expect(hashQuery("q", "#/inventory")).toBeNull();
  });
});
