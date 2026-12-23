/** Turns a low level MQTT/TLS/FTP error into a sentence a person can act on. */
export function describeConnectionError(err: unknown, via: "mqtt" | "ftps" = "mqtt"): string {
  const e = err as { code?: string | number; message?: string; errors?: unknown[] };
  const code = String(e?.code ?? "");
  const msg = String(e?.message ?? err ?? "");
  const low = msg.toLowerCase();
  // mqtt.js reports AggregateError for multiple address attempts
  if (Array.isArray(e?.errors) && e.errors.length && !code) return describeConnectionError(e.errors[0], via);

  if (/not authori[sz]ed|bad user ?name or password|connack.*(4|5)\b|return code: ?(4|5)\b/.test(low) || code === "4" || code === "5") {
    return via === "ftps"
      ? "Sign-in refused: the access code is wrong, or the printer is not in LAN-only mode with Developer Mode on."
      : "Authentication failed: check the access code. On X1C firmware 01.09 and later, LAN MQTT likely needs LAN-only mode plus Developer Mode (to verify).";
  }
  if (/^530\b/.test(msg) || /\b530\b/.test(msg)) {
    return "Sign-in refused: the access code is wrong, or LAN-only mode and Developer Mode are off.";
  }
  if (code === "ETIMEDOUT" || /time(d)? ?out/.test(low)) {
    return "Timed out: the printer did not answer. Check the IP address and that it is on the same network.";
  }
  if (["ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "ECONNRESET"].includes(code)) {
    return code === "ECONNRESET"
      ? "Connection was reset by the printer. LAN-only mode and Developer Mode may be required (to verify)."
      : "Unreachable: the printer refused or could not be found at that address. Check the IP address and the printer's network.";
  }
  if (/^ERR_(TLS|SSL)/.test(code) || code === "EPROTO" || /ssl|tls|certificate|handshake/.test(low)) {
    return `TLS error: ${msg.slice(0, 160)}`;
  }
  return msg ? msg.slice(0, 200) : "Unknown connection error";
}
