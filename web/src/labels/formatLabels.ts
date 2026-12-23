import { t, type Key } from "../i18n";
import { FORMATS, type FormatId } from "./layout";

export function formatLabel(id: FormatId): string {
  const f = FORMATS[id];
  if (f.kind === "tape") return t("labels.format.tape", { mm: f.tapeMm! });
  return t(id === "a4" ? "labels.format.a4" : "labels.format.dk");
}

export const FORMAT_HINT: Record<FormatId, Key> = {
  tape9: "labels.hint.tape", tape12: "labels.hint.tape", tape18: "labels.hint.tape", tape24: "labels.hint.tape",
  dk62x29: "labels.hint.dk", a4: "labels.hint.a4",
};
