/** One stroke icon set: 16 px grid, 1.6 px stroke (see .icon-stroke in components.css). */
const PATHS = {
  printer: "M4.5 6V2.5h7V6M4.5 11.5h-2v-5h11v5h-2M4.5 9.5h7v4h-7z",
  user: "M8 8a2.75 2.75 0 1 0 0-5.5A2.75 2.75 0 0 0 8 8zM2.75 13.5a5.25 5.25 0 0 1 10.5 0",
  info: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 7.25V11M8 5v.01",
  plus: "M8 3v10M3 8h10",
  copy: "M5.5 5.5h7v8h-7zM3.5 10.5v-8h7",
  check: "M3 8.5 6.5 12 13 4.5",
  x: "M4 4l8 8M12 4l-8 8",
  refresh: "M13 3.5v3h-3M3 12.5v-3h3M12.5 6.5A5 5 0 0 0 4 5M3.5 9.5A5 5 0 0 0 12 11",
  trash: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5",
  lock: "M4.5 7.5h7v6h-7zM6 7.5V5.5a2 2 0 0 1 4 0v2",
  plug: "M6 2.5v3M10 2.5v3M4.5 5.5h7v2a3.5 3.5 0 0 1-7 0zM8 11v2.5",
  pencil: "M3 13l.5-2.5 7-7 2 2-7 7zM9.5 4.5l2 2",
  file: "M4 2.5h5l3 3v8H4zM9 2.5v3h3",
  chevron: "M3.5 5.5 7 9l3.5-3.5",
  cloud: "M4.5 12.5a3 3 0 0 1-.4-5.97 4 4 0 0 1 7.7.97 2.5 2.5 0 0 1-.3 5z",
  sun: "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8 1.5v1.2M8 13.3v1.2M1.5 8h1.2M13.3 8h1.2M3.4 3.4l.85.85M11.75 11.75l.85.85M3.4 12.6l.85-.85M11.75 4.25l.85-.85",
  search: "M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM11 11l3.5 3.5",
  grid: "M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z",
  list: "M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01",
  spool: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 9.25a1.25 1.25 0 1 0 0-2.5 1.25 1.25 0 0 0 0 2.5z",
  box: "M2.5 5.5 8 2.5l5.5 3v5L8 13.5l-5.5-3zM2.5 5.5 8 8.5l5.5-3M8 8.5v5",
  scale: "M3 13.5h10M8 13.5V4M4.5 4h7M4.5 4 2.5 8.5a2 2 0 0 0 4 0zM11.5 4l-2 4.5a2 2 0 0 0 4 0z",
  droplet: "M8 2.5s4 4 4 7a4 4 0 0 1-8 0c0-3 4-7 4-7z",
  archive: "M2.5 3.5h11v3h-11zM3.5 6.5v6h9v-6M6.5 9h3",
  arrowUp: "M8 13V3M4 7l4-4 4 4",
  arrowLeft: "M13 8H3M7 4 3 8l4 4",
  inbox: "M2.5 9.5 4 3.5h8l1.5 6v3h-11zM2.5 9.5h3.5a2 2 0 0 0 4 0h3.5",
  arrowDown: "M8 3v10M4 9l4 4 4-4",
  pin: "M8 14s4.5-4 4.5-7.5a4.5 4.5 0 0 0-9 0C3.5 10 8 14 8 14zM8 8a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
  restore: "M3 7h7a3 3 0 0 1 0 6H6M3 7l3-3M3 7l3 3",
  layers: "M8 2.5 13.5 5.5 8 8.5 2.5 5.5zM2.5 8.5 8 11.5l5.5-3M2.5 11 8 14l5.5-3",
  qr: "M2.5 2.5h4v4h-4zM9.5 2.5h4v4h-4zM2.5 9.5h4v4h-4zM9.5 9.5h1.5v1.5H9.5zM12 12h1.5v1.5H12zM12 9.5h1.5M9.5 12v1.5",
  sliders: "M3 4.5h6M12 4.5h1M3 11.5h1M7 11.5h6M10.5 3v3M5.5 10v3",
  signOut: "M6.5 3h-3v10h3M10 5.5 12.5 8 10 10.5M12.5 8h-6",
  more: "M3 8h.5M7.75 8h.5M12.5 8h.5",
  bell: "M4 11.5V7.5a4 4 0 0 1 8 0v4l1 1.5H3zM6.5 14a1.5 1.5 0 0 0 3 0",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, label }: { name: IconName; label?: string }) {
  return (
    <svg className="icon-stroke" viewBox="0 0 16 16" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <path d={PATHS[name]} />
    </svg>
  );
}
