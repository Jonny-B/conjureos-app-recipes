/**
 * Every recipe answer another app gets carries the ingredient lines as written
 * (bug hunt D8 R2): the canonical names leave out options and brackets, which
 * can be the allergen. Plain tsx; `fetch` and the bridge are stubbed.
 */
import { readFileSync } from "node:fs";
import { registerActions } from "../src/bridge/actions";

let failures = 0;
const ok = (cond: boolean, what: string, got: unknown = ""): void => {
  if (cond) return;
  failures++;
  console.error(`  FAIL  ${what}`, got);
};

const LINES = ["6 ounces spaghetti noodles (or thin flat egg noodles)"];
const row = {
  id: "aaaaaaaa-0000-4000-8000-000000000001",
  title: "Veggie Chow Mein",
  category: "Dinner",
  difficulty: "easy",
  cookTime: 20,
  servings: 4,
  ingredients: LINES,
  instructions: ["Cook."],
  tags: [],
  tokens: ["spaghetti noodles"],
  createdAt: "2026-12-01",
};
const slim = { ...row, ingredients: [], instructions: [] };
let linesDown = false;
let linesAsked: string[][] = [];
const answer = (p: { action: string; ids?: string[]; offset?: number }) => {
  if (p.action === "catalog") return { recipes: p.offset ? [] : [slim], total: 1 };
  if (p.action === "catalogLines") {
    linesAsked.push(p.ids!);
    return { lines: { [row.id]: LINES } };
  }
  return p.action === "list" || p.action === "chefFeed" ? { recipes: [row] } : { recipe: row };
};

const g = globalThis as unknown as Record<string, unknown>;
g.window = g;
let handlers: Record<string, (p?: unknown) => Promise<{ recipe: Shown; recipes: Shown[] }>> = {};
type Shown = { ingredients: string[]; ingredientLines?: string[] };
g.fetch = async (_url: string, init: { body: string }) => {
  const p = JSON.parse(init.body);
  if (linesDown && p.action === "catalogLines") throw new Error("Failed to fetch");
  return { ok: true, status: 200, json: async () => answer(p) };
};
g.__conjureos = {
  actions: {
    register: async (h: typeof handlers) => void (handlers = h),
    invoke: async (_a: string, _n: string, p: { action: string }) => answer(p),
  },
};
g.__vfs = { exists: async () => false };

async function main(): Promise<void> {
  const warn = console.warn;
  console.warn = () => {};
  await registerActions();

  linesDown = true;
  const without = (await handlers.searchRecipes!({ query: "noodles" })).recipes[0]!;
  ok(without.ingredients.join() === "spaghetti noodles" && !("ingredientLines" in without), "lines that cannot be loaded are left out, and the search still answers", without);

  linesDown = false;
  const found = (await handlers.searchRecipes!({ query: "noodles" })).recipes[0]!;
  ok(found.ingredientLines?.join() === LINES.join(), "searchRecipes carries the lines", found);
  ok(found.ingredients.join() === "spaghetti noodles", "beside the canonical names, unchanged", found);
  await handlers.searchRecipes!({ query: "chow" });
  ok(linesAsked.length === 1, "and asks for a recipe's lines once", linesAsked);

  const others: Record<string, Shown> = {
    getCatalogRecipe: (await handlers.getCatalogRecipe!({ id: row.id })).recipe,
    getSharedRecipe: (await handlers.getSharedRecipe!({ shareToken: "a".repeat(64) })).recipe,
    listChefPicks: (await handlers.listChefPicks!({})).recipes[0]!,
    listRecipes: (await handlers.listRecipes!({})).recipes[0]!,
    getRecipe: (await handlers.getRecipe!({ slug: row.id })).recipe,
  };
  for (const [name, r] of Object.entries(others)) ok(r?.ingredientLines?.join() === LINES.join(), `${name} carries the lines`, r);

  // Declared, and never as something a caller can count on being there.
  const { actions } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).conjureos;
  for (const name of ["searchRecipes", ...Object.keys(others)]) {
    const { recipe, recipes } = actions[name].returns.properties;
    const shape = recipe ?? recipes.items;
    ok(shape.properties.ingredientLines?.type === "array" && !shape.required?.includes("ingredientLines"), `${name} declares the lines as optional`);
  }

  console.warn = warn;
  if (failures) process.exit(1);
  console.log("ingredient-lines.test: ok");
}
void main();
