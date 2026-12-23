import type { IconName } from "../components/Icon";
import type { Key } from "../i18n";

export type Route = "inventory" | "import" | "printers" | "prints" | "bambu" | "about" | "profile";
export interface NavItem { id: Exclude<Route, "profile">; label: Key; icon: IconName }

/** Side menu order. Bambu account and About move under the profile in part B. */
export const NAV: NavItem[] = [
  { id: "inventory", label: "nav.inventory", icon: "box" },
  { id: "import", label: "nav.import", icon: "inbox" },
  { id: "printers", label: "nav.printers", icon: "printer" },
  { id: "prints", label: "nav.prints", icon: "layers" },
  { id: "bambu", label: "nav.bambu", icon: "cloud" },
  { id: "about", label: "nav.about", icon: "info" },
];

/** Phone bottom bar: four fixed tabs; the rest sits behind "More". */
export const TABS = NAV.filter((n) => ["inventory", "import", "printers", "prints"].includes(n.id));
export const MORE: Route[] = ["bambu", "about", "profile"];
