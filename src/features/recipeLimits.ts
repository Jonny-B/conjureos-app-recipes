/**
 * How long each part of a recipe may be: the lengths recipes-db cuts a recipe
 * to (ConjureOS `_shared/recipeSanitize.ts`), so nothing typed here is cut
 * there, and nothing it takes is refused here.
 */
export const RECIPE_LIMITS = { title: 120, ingredient: 300, step: 4000, servings: 48 } as const;

/** How many a recipe makes, from an AI answer or a typed number. 2 when it is not a number at all. */
export function servingsFrom(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n) || n <= 0) return 2;
  return Math.min(RECIPE_LIMITS.servings, Math.max(1, Math.round(n)));
}
