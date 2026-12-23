/** Materials offered as suggestions. Free text is still allowed. */
export const MATERIAL_SUGGESTIONS = ["PLA", "PLA Matte", "PLA Silk", "PETG", "PETG HF", "ABS", "ASA", "TPU", "PA", "PC", "PLA-CF", "PETG-CF"] as const;

/**
 * Approximate densities in g/cm³ by material. Brands differ by a few percent (fillers, pigments):
 * these are starting points, not data sheet values.
 */
const DENSITY: Record<string, number> = {
  PLA: 1.24,
  PETG: 1.27,
  ABS: 1.04,
  ASA: 1.07,
  TPU: 1.21,
  PA: 1.14,
  PC: 1.2,
};

/** Density for a material name such as "PLA Matte" or "PETG HF"; null when the base material is unknown. */
export function defaultDensity(material: string): number | null {
  const base = material.trim().toUpperCase().split(/[\s-]/)[0] ?? "";
  return DENSITY[base] ?? null;
}

/** Empty spool weight when neither the filament nor the manufacturer has one. To verify per brand. */
export const DEFAULT_SPOOL_WEIGHT = 250;
