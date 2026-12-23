import { describe, expect, it } from "vitest";
import { encode } from "uqr";
import { A4_COLUMNS, A4_ROWS, buildLabel, buildPages, dotsToMm, FORMAT_IDS, FORMATS, fitText, fmtNet, joinPages, mmToDots, pageMm, pagePixels, textWidth, type FormatId, type LabelData } from "./layout";
import { parseSpoolHash, spoolHash, spoolUrl } from "./link";
import { withPngDpi } from "./png";
import { qrMatrix } from "./qr";
import { esc, renderPageSvg } from "./render";

const BASE = "https://filamentry.s1.daverutten.nl";
const opts = { baseUrl: BASE, origin: "http://localhost:8486" };
const label = (over: Partial<LabelData> = {}): LabelData => ({
  code: "F-0001", brand: "Bambu Lab", line: "PLA Basic", colorName: "Jade White", colors: ["#ffffff"], material: "PLA", netWeight: 1000, diameter: 1.75, ...over,
});
const LONG = label({ code: "F-12345", brand: "Fillamentum Manufacturing Czech", line: "Extrafill Premium Silk", colorName: "Rainbow Galaxy Shimmer Sunset Blend Deluxe", colors: ["#ff0000", "#00ff00", "#0000ff"], material: "PLA Silk Dual", netWeight: 750 });
const SAMPLES = [label(), LONG, label({ colorName: "x", brand: "A", line: "", colors: [] }), label({ colorName: "Wwwwwwwwwwwwwwwwwwwwwwwwwwwwww", brand: "MMMMMMMMMMMMMMMMMMMM" })];

describe("link", () => {
  it("builds the URL from the base URL and the code", () => {
    expect(spoolUrl(BASE, "F-0001", "http://x")).toBe(`${BASE}/#/s/F-0001`);
    expect(spoolUrl(`${BASE}/`, "F-0042", "http://x")).toBe(`${BASE}/#/s/F-0042`);
    expect(spoolUrl("https://example.org/fil/", "F-0042", "http://x")).toBe("https://example.org/fil/#/s/F-0042");
  });
  it("falls back to the browser origin when the base URL is empty", () => {
    expect(spoolUrl("", "F-0001", "http://192.168.1.20:8484")).toBe("http://192.168.1.20:8484/#/s/F-0001");
    expect(spoolUrl("  ", "F-0001", "http://nas:8484/")).toBe("http://nas:8484/#/s/F-0001");
  });
  it("encodes the code", () => {
    expect(spoolUrl(BASE, "a b/c?#", "")).toBe(`${BASE}/#/s/a%20b%2Fc%3F%23`);
  });
  it("reads a spool code from the location hash", () => {
    expect(parseSpoolHash("#/s/F-0001")).toBe("F-0001");
    expect(parseSpoolHash("#/inventory/F-0001")).toBe("F-0001");
    expect(parseSpoolHash("#/spool/F-0001")).toBe("F-0001");
    expect(parseSpoolHash("#inventory/f-0123")).toBe("F-0123");
    expect(parseSpoolHash("#/inventory/F-12345/")).toBe("F-12345");
    expect(parseSpoolHash(spoolHash("F-0007"))).toBe("F-0007");
  });
  it("ignores everything else", () => {
    for (const h of ["", "#", "#/inventory", "#/inventory/", "#/printers", "#/s/F-1", "#/inventory/F-1", "#/inventory/X-0001", "#/inventory/F-0001/extra", "#/inventory/%E0%A4%A", "#/bambu/F-0001", "#/inventory/F-0001?x=1"]) {
      expect(parseSpoolHash(h), h).toBeNull();
    }
  });
});

describe("QR content", () => {
  it("encodes the spool URL, no more and no less", () => {
    const l = buildLabel(label(), FORMATS.dk62x29, opts);
    expect(l.url).toBe(`${BASE}/#/s/F-0001`);
    expect(l.qr.matrix.cells).toEqual(encode(l.url, { ecc: "M", border: 0, boostEcc: false }).data);
    expect(l.qr.matrix.cells).toEqual(qrMatrix(`${BASE}/#/s/F-0001`, "M").cells);
  });
  it("is square, with whole-dot modules inside the label", () => {
    for (const id of FORMAT_IDS) {
      const spec = FORMATS[id === "a4" ? "dk62x29" : id];
      const l = buildLabel(label(), spec, opts);
      const n = l.qr.matrix.n;
      expect(l.qr.matrix.cells).toHaveLength(n);
      expect(l.qr.matrix.cells.every((r) => r.length === n)).toBe(true);
      expect(Number.isInteger(l.qr.mod) && l.qr.mod >= 1).toBe(true);
      expect(l.qr.size).toBe(l.qr.mod * (n + 2 * l.qr.quiet));
      expect(l.qr.x).toBeGreaterThanOrEqual(0);
      expect(l.qr.y).toBeGreaterThanOrEqual(0);
      expect(l.qr.y + l.qr.size).toBeLessThanOrEqual(l.height + 1);
      expect(l.qr.x + l.qr.size).toBeLessThanOrEqual(l.width);
    }
  });
  it("uses the origin for the link when no base URL is set", () => {
    expect(buildLabel(label(), FORMATS.tape12, { baseUrl: "", origin: "http://nas:8484" }).url).toBe("http://nas:8484/#/s/F-0001");
  });
});

describe("text measuring", () => {
  it("mono is 0.6 em per character; sans is wider for capitals", () => {
    expect(textWidth("F-0001", 10, "mono")).toBeCloseTo(36);
    expect(textWidth("WWWW", 10, "sans")).toBeGreaterThan(textWidth("iiii", 10, "sans") * 2);
  });
  it("fitText cuts with an ellipsis and never exceeds the width", () => {
    expect(fitText("Short", 20, "sans", 500)).toBe("Short");
    const cut = fitText("A very long colour name indeed", 20, "sans", 150);
    expect(cut.endsWith("\u2026")).toBe(true);
    expect(textWidth(cut, 20, "sans")).toBeLessThanOrEqual(150);
  });
  it("writes weights the way the owner reads them", () => {
    expect(fmtNet(1000)).toBe("1 kg");
    expect(fmtNet(2500)).toBe("2,5 kg");
    expect(fmtNet(750)).toBe("750 g");
    expect(fmtNet(250)).toBe("250 g");
  });
});

describe("label layout fits", () => {
  const cells: FormatId[] = ["tape9", "tape12", "tape18", "tape24", "dk62x29"];
  for (const id of cells) {
    it(`${id}: nothing sticks out`, () => {
      const spec = FORMATS[id];
      for (const data of SAMPLES) {
        const l = buildLabel(data, spec, opts);
        if (spec.kind === "tape") expect(l.height).toBe(spec.heightDots);
        else expect(l.width).toBe(mmToDots(spec.widthMm!, spec.dpi));
        const margin = spec.kind === "tape" ? 8 : 20;
        let bottom = 0;
        let top = Infinity;
        for (const it of l.items) {
          if (it.t === "text") {
            const w = textWidth(it.text, it.size, it.family);
            expect(it.x).toBeGreaterThanOrEqual(l.qr.x + l.qr.size);
            expect(it.x + w, `${it.text} right edge`).toBeLessThanOrEqual(l.width - (spec.kind === "tape" ? margin : margin) + 0.01);
            top = Math.min(top, it.y - it.size * 0.82);
            bottom = Math.max(bottom, it.y + it.size * 0.25);
          } else if (it.t === "swatch") {
            expect(it.x + it.size).toBeLessThanOrEqual(l.width);
            top = Math.min(top, it.y);
            bottom = Math.max(bottom, it.y + it.size);
          } else {
            expect(it.x + it.w).toBeLessThanOrEqual(l.width - margin + 0.01);
            top = Math.min(top, it.y);
            bottom = Math.max(bottom, it.y + it.h);
          }
        }
        expect(top).toBeGreaterThanOrEqual(-0.5);
        expect(bottom).toBeLessThanOrEqual(l.height + 0.5);
      }
    });
  }
  it("tape length follows the content and never shrinks below minWidth", () => {
    const short = buildLabel(label({ colorName: "Red" }), FORMATS.tape12, opts);
    const long = buildLabel(label({ colorName: "Jade White Sparkle Edition" }), FORMATS.tape12, opts);
    expect(long.width).toBeGreaterThan(short.width);
    expect(buildLabel(label(), FORMATS.tape12, { ...opts, minWidth: 900 }).width).toBe(900);
  });
  it("a 24 mm tape shows more than a 9 mm tape", () => {
    const text = (id: FormatId) => buildLabel(label(), FORMATS[id], opts).items.filter((i) => i.t === "text").length;
    expect(text("tape24")).toBeGreaterThan(text("tape9"));
    const marks = (id: FormatId) => buildLabel(label(), FORMATS[id], opts).items.filter((i) => i.t === "mark");
    expect(marks("tape9")).toHaveLength(0);
    expect(marks("dk62x29")).toHaveLength(1);
  });
  it("prints the mark with the diameter", () => {
    const m = buildLabel(label({ diameter: 2.85 }), FORMATS.dk62x29, opts).items.find((i) => i.t === "mark");
    expect(m).toMatchObject({ left: "FILAMENTRY", right: "2,85" });
    expect(buildLabel(label(), FORMATS.dk62x29, opts).items.find((i) => i.t === "mark")).toMatchObject({ right: "1,75" });
  });
  it("warns through a small module only on the narrowest tape", () => {
    expect(buildLabel(label(), FORMATS.tape9, opts).moduleMm).toBeLessThan(0.17);
    expect(buildLabel(label(), FORMATS.tape12, opts).moduleMm).toBeGreaterThanOrEqual(0.17);
    expect(buildLabel(label(), FORMATS.dk62x29, opts).moduleMm).toBeGreaterThan(0.5);
  });
});

describe("pages and PNG size", () => {
  it("one dot is one PNG pixel, at the format's dpi", () => {
    const sticker = buildPages([label()], "dk62x29", opts)[0]!;
    expect(sticker.dpi).toBe(300);
    expect(pagePixels(sticker)).toEqual({ width: 732, height: 343 });
    const tape = buildPages([label()], "tape12", opts)[0]!;
    expect(tape.dpi).toBe(180);
    expect(pagePixels(tape).height).toBe(70);
    const a4 = buildPages([label()], "a4", opts)[0]!;
    expect(pagePixels(a4)).toEqual({ width: 2480, height: 3508 });
  });
  it("the physical size is the pixels over the dpi", () => {
    const s = pageMm(buildPages([label()], "dk62x29", opts)[0]!);
    expect(s.w).toBeCloseTo(62, 0);
    expect(s.h).toBeCloseTo(29, 0);
    expect(dotsToMm(180, 180)).toBeCloseTo(25.4);
    const a4 = pageMm(buildPages([label()], "a4", opts)[0]!);
    expect(a4.w).toBeCloseTo(210, 0);
    expect(a4.h).toBeCloseTo(297, 0);
    for (const [id, mm] of [["tape9", 9], ["tape12", 12], ["tape18", 18], ["tape24", 24]] as const) {
      const h = pageMm(buildPages([label()], id, opts)[0]!).h;
      expect(h, id).toBeLessThan(mm);
      expect(h, id).toBeGreaterThan(mm * 0.7);
    }
  });
  it("tape labels in a batch share the longest length", () => {
    const pages = buildPages([label({ colorName: "Red" }), LONG, label()], "tape18", opts);
    expect(pages).toHaveLength(3);
    expect(new Set(pages.map((p) => p.width)).size).toBe(1);
  });
  it("A4 holds 27 labels a page, inside the margins", () => {
    const many = Array.from({ length: 30 }, (_, i) => label({ code: `F-${String(i + 1).padStart(4, "0")}` }));
    const pages = buildPages(many, "a4", opts);
    expect(pages.map((p) => p.placed.length)).toEqual([A4_COLUMNS * A4_ROWS, 3]);
    for (const q of pages[0]!.placed) {
      expect(q.x).toBeGreaterThanOrEqual(0);
      expect(q.y).toBeGreaterThanOrEqual(0);
      expect(q.x + q.layout.width).toBeLessThanOrEqual(pages[0]!.width);
      expect(q.y + q.layout.height).toBeLessThanOrEqual(pages[0]!.height);
    }
  });
  it("joins a batch into one strip (tape) or one column (sticker) for a single download", () => {
    const tape = buildPages([label(), label(), label()], "tape12", opts);
    const [strip] = joinPages(tape);
    expect(joinPages(tape)).toHaveLength(1);
    expect(strip!.height).toBe(70);
    expect(strip!.width).toBeGreaterThan(tape[0]!.width * 3);
    expect(strip!.placed).toHaveLength(3);
    expect(strip!.guides).toHaveLength(2);
    const dk = joinPages(buildPages([label(), label()], "dk62x29", opts))[0]!;
    expect(dk.width).toBe(732);
    expect(dk.height).toBeGreaterThan(343 * 2);
    const a4 = buildPages(Array.from({ length: 30 }, () => label()), "a4", opts);
    expect(joinPages(a4)).toHaveLength(2);
  });
});

describe("SVG", () => {
  const page = (data: LabelData, id: FormatId = "dk62x29") => buildPages([data], id, opts)[0]!;
  it("is sized in mm and has no outside references", () => {
    const svg = renderPageSvg(page(label()), { color: false });
    expect(svg).toMatch(/width="61\.9\d?mm" height="29\.0\d?mm"/);
    expect(svg).toContain('viewBox="0 0 732 343"');
    expect(svg).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
    expect(svg).not.toContain("<script");
  });
  it("is black on white", () => {
    const svg = renderPageSvg(page(label({ colors: ["#222222"] })), { color: false });
    expect(svg).toContain('<rect width="732" height="343" fill="#fff"/>');
    expect(svg.match(/#[0-9a-fA-F]{6}/g)).toBeNull();
  });
  it("shows real colours only when asked", () => {
    const mono = renderPageSvg(page(label({ colors: ["#12ab34"] })), { color: false });
    const colour = renderPageSvg(page(label({ colors: ["#12ab34"] })), { color: true });
    expect(mono).not.toContain("#12ab34");
    expect(colour).toContain("#12ab34");
  });
  it("uses a gradient, not a hard edge, for several colours", () => {
    const svg = renderPageSvg(page(label({ colors: ["#ff0000", "#0000ff"] })), { color: true, idPrefix: "t" });
    expect(svg).toContain("<linearGradient");
    expect(svg).toContain('stop-color="#ff0000"');
    expect(svg).toContain('stop-color="#0000ff"');
    expect(svg).toContain("url(#t-g0-");
  });
  it("hatches mid-tone colours in black-only mode", () => {
    expect(renderPageSvg(page(label({ colors: ["#808080"] })), { color: false, idPrefix: "t" })).toContain("fill=\"url(#t-hatch)\"");
    expect(renderPageSvg(page(label({ colors: ["#000000"] })), { color: false })).toContain('fill="#000" stroke="#000"');
  });
  it("escapes text from the data", () => {
    const svg = renderPageSvg(page(label({ colorName: `<script>alert("x")</script> & co`, brand: "O'Brien" })), { color: false });
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt;");
    expect(esc(`a&b<c>"d"'e'`)).toBe("a&amp;b&lt;c&gt;&quot;d&quot;&#39;e&#39;");
  });
  it("embeds fonts for exports and draws the QR as one path", () => {
    const svg = renderPageSvg(page(label()), { color: false, fontCss: "@font-face{font-family:'IBM Plex Mono';}" });
    expect(svg).toContain("<style>@font-face");
    expect(svg.match(/shape-rendering="crispEdges"/g)).toHaveLength(1);
  });
  it("renders every format", () => {
    for (const id of FORMAT_IDS) expect(renderPageSvg(page(LONG, id), { color: true }).startsWith("<svg")).toBe(true);
  });
});

describe("PNG resolution chunk", () => {
  // signature + IHDR (1x1 grey) + IEND; the chunk CRCs are not checked by the code under test
  const png = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0, 0x3a, 0x7e, 0x9b, 0x55,
    0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
  ]);
  it("writes the dpi as pixels per metre right after IHDR", () => {
    const out = withPngDpi(png, 180);
    expect(out.length).toBe(png.length + 21);
    const dv = new DataView(out.buffer);
    expect(String.fromCharCode(...out.slice(37, 41))).toBe("pHYs");
    expect(dv.getUint32(41)).toBe(7087);
    expect(dv.getUint32(45)).toBe(7087);
    expect(out[49]).toBe(1);
    expect(String.fromCharCode(...out.slice(out.length - 8, out.length - 4))).toBe("IEND");
    expect(new DataView(withPngDpi(png, 300).buffer).getUint32(41)).toBe(11811);
  });
});
