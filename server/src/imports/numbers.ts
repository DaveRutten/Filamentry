/** "19,99", "19.99", "1.234,56", "1,234.56", " 1 000,5 " → number; null when it is not a number. */
export function parseNumber(input: string | null | undefined): number | null {
  if (input === null || input === undefined) return null;
  let s = input.trim().replace(/[\s\u00a0']/g, "");
  if (!s || !/^[+-]?[\d.,]+$/.test(s)) return null;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? "." : ",";
    const thousands = dec === "." ? "," : ".";
    s = s.split(thousands).join("").replace(dec, ".");
  } else if (lastComma >= 0) {
    const after = s.length - lastComma - 1;
    s = s.split(",").length > 2 || after === 3 ? s.split(",").join("") : s.replace(",", ".");
  } else if (lastDot >= 0) {
    const after = s.length - lastDot - 1;
    if (s.split(".").length > 2 || (after === 3 && /^\d{1,3}(\.\d{3})+$/.test(s) && Number(s) >= 1000)) s = s.split(".").join("");
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** "€ 19,99" → 1999. */
export function parsePriceCents(input: string | null | undefined): number | null {
  const n = parseNumber((input ?? "").replace(/[€$£]|eur|usd|gbp/gi, ""));
  return n === null || n < 0 ? null : Math.round(n * 100);
}

const CURRENCY_SYMBOLS: Record<string, string> = { "€": "EUR", $: "USD", "£": "GBP" };

export function currencyCode(symbolOrCode: string): string {
  const s = symbolOrCode.trim();
  return CURRENCY_SYMBOLS[s] ?? s.toUpperCase();
}
