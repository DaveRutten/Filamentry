import { useEffect, useState } from "react";

/** The id in `#/<route>/<id>` (a print or an import opened from a notification or the search), or null. */
export function hashId(route: string, hash: string = location.hash): string | null {
  const m = new RegExp(`^#/?${route}/([^/?#]+)/?$`).exec(hash);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return null;
  }
}

/** Follows `#/<route>/<id>`. `clear()` takes the id off the address again when the thing was closed. */
export function useHashId(route: string): [string | null, () => void] {
  const [id, setId] = useState(() => hashId(route));
  useEffect(() => {
    const on = () => setId(hashId(route));
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, [route]);
  const clear = () => {
    if (hashId(route)) history.replaceState(null, "", `#/${route}`);
    setId(null);
  };
  return [id, clear];
}

/** The `q` in `#/inventory?q=...`, set by search results for a filament. */
export function hashQuery(name: string, hash: string = location.hash): string | null {
  const i = hash.indexOf("?");
  if (i < 0) return null;
  return new URLSearchParams(hash.slice(i + 1)).get(name);
}
