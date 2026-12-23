/** The "snede" mark: a small f drawn as one strand of filament, the crossbar ends in a slanted cut. */
const BAR = "M7.8 12.4H25L21.4 16H7.8a1.8 1.8 0 0 1 0-3.6Z";
const STEM = "M22.5 7.2C21 5 18.6 4.2 16.6 4.6 13.6 5.2 12.2 7.6 12.2 11V28";

export function LogoMark({ size = 24 }: { size?: number }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d={STEM} stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" />
      <path d={BAR} fill="var(--accent)" />
    </svg>
  );
}

export function LogoLockup({ size = 24 }: { size?: number }) {
  return (
    <span className="logo-lockup">
      <LogoMark size={size} />
      <span>Filamentry</span>
    </span>
  );
}

/** Favicon markup with fixed colours for the resolved theme. */
export function faviconSvg(dark: boolean): string {
  const bg = dark ? "#18191c" : "#f3efe7";
  const ink = dark ? "#eceef0" : "#23211d";
  const accent = dark ? "#ffb547" : "#c47f1a";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${bg}"/><g transform="translate(2.4 2.4) scale(.85)"><path d="${STEM}" stroke="${ink}" stroke-width="3.6" stroke-linecap="round" fill="none"/><path d="${BAR}" fill="${accent}"/></g></svg>`;
}
