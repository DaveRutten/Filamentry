import { FORMATS, pageMm, type Page } from "./layout";
import { renderPageSvg } from "./render";

/**
 * Prints the pages through the browser (which also gives "Save as PDF"). The pages are put in a print-only layer
 * and @page is set to the exact label size, so the printer driver gets a page that is the label.
 */
export function printPages(pages: Page[], color: boolean): void {
  const first = pages[0];
  if (!first) return;
  const sheet = FORMATS[first.format].kind === "sheet";
  const mm = pageMm(first);
  const size = sheet ? "A4" : `${mm.w.toFixed(2)}mm ${mm.h.toFixed(2)}mm`;

  const style = document.createElement("style");
  style.textContent = `@page { size: ${size}; margin: 0; }`;
  const layer = document.createElement("div");
  layer.id = "label-print";
  layer.innerHTML = pages
    .map((p, i) => {
      const m = pageMm(p);
      return `<div class="label-sheet" style="width:${m.w.toFixed(2)}mm;height:${m.h.toFixed(2)}mm">${renderPageSvg(p, { color, idPrefix: `print${i}` })}</div>`;
    })
    .join("");
  document.head.appendChild(style);
  document.body.appendChild(layer);
  document.body.classList.add("is-printing-labels");

  const cleanup = () => {
    document.body.classList.remove("is-printing-labels");
    layer.remove();
    style.remove();
  };
  window.addEventListener("afterprint", cleanup, { once: true });
  // Let the layer paint before the print dialog takes a snapshot.
  requestAnimationFrame(() => setTimeout(() => window.print(), 30));
}
