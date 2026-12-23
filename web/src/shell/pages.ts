import type { Key } from "../i18n";

/** A page or a setting that the search can jump to. Texts are `page.<id>` and `page.<id>.words` (extra words people may type). */
export interface PageEntry { id: string; hash: string; group: "page" | "setting" }

const PAGE = (id: string, hash: string): PageEntry => ({ id, hash, group: "page" });
const SET = (id: string, hash: string): PageEntry => ({ id, hash, group: "setting" });

export const PAGES: PageEntry[] = [
  PAGE("overview", "#/overview"),
  PAGE("inventory", "#/inventory"),
  PAGE("import", "#/import"),
  PAGE("printers", "#/printers"),
  PAGE("prints", "#/prints"),
  PAGE("profile", "#/profile"),
  SET("account", "#/profile"),
  SET("sessions", "#/profile/sessions"),
  SET("signin", "#/profile/signin"),
  SET("oidc", "#/profile/signin"),
  SET("appearance", "#/profile/appearance"),
  SET("theme", "#/profile/appearance"),
  SET("grain", "#/profile/appearance"),
  SET("gradient", "#/profile/appearance"),
  SET("start", "#/profile/appearance"),
  SET("currency", "#/profile/appearance"),
  SET("notifications", "#/profile/notifications"),
  SET("lowstock", "#/profile/notifications"),
  SET("connections", "#/profile/connections"),
  SET("bambu", "#/profile/connections"),
  SET("labels", "#/profile/labels"),
  SET("about", "#/profile/about"),
  SET("support", "#/profile/about"),
];

type Translate = (key: Key) => string;

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const wordsOf = (s: string) => norm(s).split(/[^a-z0-9]+/).filter(Boolean);

/** Pages and settings whose title or extra words contain every word of the query. Best title match first. */
export function searchPages(q: string, tr: Translate, limit = 6): { entry: PageEntry; title: string; words: string }[] {
  const ws = norm(q).split(/\s+/).filter(Boolean);
  if (ws.length === 0) return [];
  const scored: { entry: PageEntry; title: string; words: string; score: number }[] = [];
  for (const entry of PAGES) {
    const title = tr(`page.${entry.id}` as Key);
    const words = tr(`page.${entry.id}.words` as Key);
    // Every query word has to start a word of the title or of the extra words ("the" finds "theme", not "other").
    const inTitle = wordsOf(title);
    const all = [...inTitle, ...wordsOf(words)];
    if (!ws.every((w) => all.some((h) => h.startsWith(w)))) continue;
    const score = ws.every((w) => inTitle.some((h) => h.startsWith(w))) ? 0 : 1;
    scored.push({ entry, title, words, score });
  }
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, limit).map(({ entry, title, words }) => ({ entry, title, words }));
}
