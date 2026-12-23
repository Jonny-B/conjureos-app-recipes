import type { FeedRecipe } from "../types";

/**
 * "Save to my recipes" copies a catalog recipe into the library, so on the All
 * list the same dish would show twice. The saved copy has no link back to the
 * catalog row, so the match is the one the open recipe already uses for "In
 * your recipes": the title, ignoring case. Only the catalog twin is dropped.
 */
export function withoutSavedTwins<T extends { title: string }>(catalog: T[], saved: { title: string }[]): T[] {
  if (saved.length === 0) return catalog;
  const have = new Set(saved.map((s) => key(s.title)));
  return catalog.filter((c) => !have.has(key(c.title)));
}

/** The saved copy of a catalog recipe, by the same match. */
export function savedTwin<T extends { title: string }>(saved: T[], title: string): T | null {
  return saved.find((s) => key(s.title) === key(title)) ?? null;
}

/**
 * Whether a recipe belongs on a category's list. A saved copy is filed where
 * its catalog twin is: it stands in for that row, which the list leaves out.
 */
export function inCategory(catalog: { title: string; category: string }[], category: string): (fi: FeedRecipe) => boolean {
  const titles = new Set(catalog.filter((c) => c.category === category).map((c) => key(c.title)));
  return (fi) => (fi.kind === "catalog" ? fi.recipe.category === category : titles.has(key(fi.recipe.title)));
}

const key = (title: string): string => title.trim().toLowerCase();
