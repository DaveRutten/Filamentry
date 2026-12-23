/**
 * Fonts embedded into exported SVG and PNG. An SVG drawn through an <img> cannot see the page's web fonts,
 * so the two faces the label uses travel inside the file as data URIs. Loaded on demand: they are about 30 KB.
 */
let cached: Promise<string> | null = null;

export function labelFontCss(): Promise<string> {
  cached ??= (async () => {
    const [mono, sans] = await Promise.all([
      import("../styles/fonts/ibm-plex-mono-latin-600-normal.woff2?inline"),
      import("../styles/fonts/ibm-plex-sans-latin-500-normal.woff2?inline"),
    ]);
    return [
      `@font-face{font-family:'IBM Plex Mono';font-weight:600;src:url(${mono.default}) format('woff2');}`,
      `@font-face{font-family:'IBM Plex Sans';font-weight:500;src:url(${sans.default}) format('woff2');}`,
    ].join("");
  })();
  return cached;
}
