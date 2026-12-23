import type { IconName } from "../components/Icon";
import type { Key } from "../i18n";

export type Route = "overview" | "inventory" | "import" | "printers" | "prints" | "profile";
export interface NavItem { id: Exclude<Route, "profile">; label: Key; icon: IconName }

/** Side menu order. The Bambu account and About live under Profile. */
export const NAV: NavItem[] = [
  { id: "overview", label: "nav.overview", icon: "grid" },
  { id: "inventory", label: "nav.inventory", icon: "box" },
  { id: "import", label: "nav.import", icon: "inbox" },
  { id: "printers", label: "nav.printers", icon: "printer" },
  { id: "prints", label: "nav.prints", icon: "layers" },
];

/** Phone bottom bar: four fixed tabs; the rest sits behind "More". */
export const TABS: NavItem[] = NAV.filter((r) => r.id !== "import");
