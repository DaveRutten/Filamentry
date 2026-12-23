/** The address a label's QR code points to, and reading it back from the location hash. */

const CODE = /^F-\d{4,}$/i;

/**
 * `https://host[/path]/#/s/F-0001`. An empty base URL means the address the browser is on (`origin`).
 * The route is kept short on purpose: eight characters fewer than "inventory" take the QR code from 33 to 29 modules
 * for a typical host name, which doubles the module size on 12 mm tape.
 */
export function spoolUrl(baseUrl: string, code: string, origin: string): string {
  const base = (baseUrl.trim() || origin).replace(/\/+$/, "");
  return `${base}/#/s/${encodeURIComponent(code)}`;
}

/** "#/s/F-0001", "#/spool/f-0001" or "#/inventory/F-0001" gives "F-0001"; anything else gives null. */
export function parseSpoolHash(hash: string): string | null {
  const m = /^#\/?(?:s|spool|inventory)\/([^/?#]+)\/?$/i.exec(hash);
  if (!m) return null;
  let code: string;
  try {
    code = decodeURIComponent(m[1]!);
  } catch {
    return null;
  }
  return CODE.test(code) ? code.toUpperCase() : null;
}

export const spoolHash = (code: string) => `#/s/${encodeURIComponent(code)}`;
