import { BlockList, isIP } from "node:net";
import type { IncomingHttpHeaders } from "node:http";

/** Addresses that count as "my own network": private, loopback and link-local ranges. */
const LOCAL = new BlockList();
for (const [net, bits] of [["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["127.0.0.0", 8], ["169.254.0.0", 16], ["100.64.0.0", 10]] as const) LOCAL.addSubnet(net, bits, "ipv4");
LOCAL.addAddress("::1", "ipv6");
LOCAL.addSubnet("fc00::", 7, "ipv6");
LOCAL.addSubnet("fe80::", 10, "ipv6");

/** Strips brackets, zone ids and the IPv4-mapped IPv6 prefix. Returns "" when this is not an IP address. */
export function normalizeIp(raw: string | undefined | null): string {
  let v = (raw ?? "").trim();
  if (v.startsWith("[")) v = v.slice(1, v.indexOf("]") === -1 ? undefined : v.indexOf("]"));
  v = v.replace(/%.*$/, "");
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(v);
  if (mapped?.[1]) v = mapped[1];
  return isIP(v) ? v.toLowerCase() : "";
}

export function isPrivateIp(ip: string): boolean {
  const v = normalizeIp(ip);
  if (!v) return false;
  return LOCAL.check(v, isIP(v) === 6 ? "ipv6" : "ipv4");
}

export interface ProxyList {
  has(ip: string): boolean;
  readonly size: number;
}

/** Parses a comma list of IPs and CIDR ranges. Invalid entries throw, so a typo is not silently ignored. */
export function parseProxyList(entries: string[]): ProxyList {
  const list = new BlockList();
  let size = 0;
  for (const raw of entries) {
    const [addr = "", bitsRaw] = raw.split("/");
    const ip = normalizeIp(addr);
    if (!ip) throw new Error(`TRUSTED_PROXIES entry "${raw}" is not an IP address or CIDR range`);
    const family = isIP(ip) === 6 ? "ipv6" : "ipv4";
    if (bitsRaw === undefined) list.addAddress(ip, family);
    else {
      const bits = Number(bitsRaw);
      if (!Number.isInteger(bits) || bits < 0 || bits > (family === "ipv6" ? 128 : 32)) throw new Error(`TRUSTED_PROXIES entry "${raw}" has an invalid prefix length`);
      list.addSubnet(ip, bits, family);
    }
    size++;
  }
  return {
    size,
    has(ip: string) {
      const v = normalizeIp(ip);
      return v !== "" && list.check(v, isIP(v) === 6 ? "ipv6" : "ipv4");
    },
  };
}

export interface ClientInfo {
  /** The client address: the direct peer, or the address a trusted proxy reported. */
  ip: string;
  /** The request reached us over https (only believed from a trusted proxy). */
  secure: boolean;
  /** Whether the client address is on the owner's own network. */
  local: boolean;
}

const FORWARD_HEADERS = ["x-forwarded-for", "forwarded", "x-real-ip", "x-forwarded-host"] as const;

/**
 * Works out who is really calling.
 * - Without a trusted proxy the peer address is the client and forwarding headers are ignored.
 * - A peer in the trusted list may report the client in X-Forwarded-For and the protocol in
 *   X-Forwarded-Proto. The list is read from the right: the first address that is not itself a trusted proxy.
 * - A peer that is not trusted but sends forwarding headers is probably a proxy nobody told us about:
 *   then its own (usually private) address says nothing about the client, so the request is not "local".
 */
export function clientInfo(peer: string | undefined, headers: IncomingHttpHeaders, proxies: ProxyList): ClientInfo {
  const peerIp = normalizeIp(peer);
  const header = (name: string): string => {
    const v = headers[name];
    return (Array.isArray(v) ? v.join(",") : v ?? "").trim();
  };
  if (peerIp && proxies.has(peerIp)) {
    const hops = header("x-forwarded-for").split(",").map(normalizeIp).filter(Boolean);
    let client = peerIp;
    for (let i = hops.length - 1; i >= 0; i--) {
      client = hops[i]!;
      if (!proxies.has(client)) break;
    }
    const proto = header("x-forwarded-proto").split(",")[0]?.trim().toLowerCase();
    return { ip: client, secure: proto === "https", local: isPrivateIp(client) };
  }
  const forwarded = FORWARD_HEADERS.some((h) => header(h) !== "");
  return { ip: peerIp || "unknown", secure: false, local: !forwarded && isPrivateIp(peerIp) };
}
