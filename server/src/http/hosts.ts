import { isIP } from "node:net";

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/i;

function ipv4Blocked(ip: string): boolean {
  const [a = 0, b = 0] = ip.split(".").map(Number);
  return a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224;
}

function ipv6Blocked(ip: string): boolean {
  const v = ip.toLowerCase();
  return v === "::" || v === "::1" || /^fe[89ab]/.test(v) || v.startsWith("ff");
}

/**
 * A printer address: an IP address or a plain host name, no port, no scheme.
 * Loopback, link-local, multicast and "any" addresses are refused: the access code would be sent there.
 */
export function printerHostProblem(host: string): string | null {
  const h = host.trim();
  const v = isIP(h);
  if (v === 4) return ipv4Blocked(h) ? "This address is not a printer on your network" : null;
  if (v === 6) return ipv6Blocked(h) ? "This address is not a printer on your network" : null;
  if (h.length > 253 || !h.split(".").every((l) => LABEL.test(l))) return "Use an IP address or host name, without port or http://";
  if (h.toLowerCase() === "localhost" || h.toLowerCase().endsWith(".localhost")) return "This address is not a printer on your network";
  return null;
}

/** Strips the port from a Host header value; keeps IPv6 brackets off. */
export function hostName(hostHeader: string): string {
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith("[")) return h.slice(1, h.indexOf("]"));
  return h.replace(/:\d+$/, "");
}

/**
 * Guards against DNS rebinding: a page on another site that re-points its own name at this server
 * must not be able to use the API. IP addresses, localhost and the configured names are allowed.
 */
export function hostAllowed(hostHeader: string | undefined, allowed: string[]): boolean {
  if (!hostHeader) return false;
  const h = hostName(hostHeader);
  if (isIP(h)) return true;
  if (h === "localhost") return true;
  return allowed.includes(h);
}
