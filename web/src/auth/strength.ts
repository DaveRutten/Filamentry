/** Same minimum as the server. The server is the one that enforces it. */
export const PASSWORD_MIN = 10;

export type Strength = 0 | 1 | 2 | 3 | 4;

const COMMON = ["password", "wachtwoord", "qwerty", "letmein", "welcome", "admin", "filamentry", "12345", "abcde"];

/**
 * A rough strength hint, 0 (too short or trivial) to 4 (long and varied). It never blocks anything
 * beyond the length minimum: length counts most, then variety, and common words cost a step.
 */
export function passwordStrength(pw: string, username = ""): Strength {
  if (pw.length < PASSWORD_MIN) return 0;
  const lower = pw.toLowerCase();
  if (/^(.)\1+$/.test(pw) || (username && lower.includes(username.toLowerCase()) && username.length >= 3)) return 1;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  const words = pw.trim().split(/\s+/).length;
  let score = 1;
  if (pw.length >= 14) score++;
  if (classes >= 3 || words >= 3) score++;
  if (pw.length >= 20 || (pw.length >= 16 && classes >= 3)) score++;
  if (COMMON.some((c) => lower.includes(c))) score--;
  return Math.max(1, Math.min(4, score)) as Strength;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]!;
  const last = parts.length > 1 ? parts[parts.length - 1]! : "";
  return (Array.from(first)[0] ?? "").concat(Array.from(last)[0] ?? "").toUpperCase();
}

/** "Chrome on Windows" from a User-Agent string. Good enough for a session list. */
export function describeAgent(ua: string): { browser: string; os: string } {
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad|iOS/.test(ua) ? "iOS" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return { browser, os };
}
