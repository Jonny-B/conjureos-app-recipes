/**
 * Every recipe answer another app gets carries the ingredient lines as written
 * (bug hunt D8 R2): the canonical names leave out options and brackets, which
 * can be the allergen. Once, since Chat reads only so much of an answer, and
 * said where Chat still reads it (review S5). Plain tsx; `fetch` and the bridge are stubbed.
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

  const picks = (await handlers.listChefPicks!({})).recipes[0]!;
  ok(picks.ingredients.join() === "spaghetti noodles" && picks.ingredientLines?.join() === LINES.join(), "so does listChefPicks", picks);
  const others: Record<string, Shown> = {
    getCatalogRecipe: (await handlers.getCatalogRecipe!({ id: row.id })).recipe,
    getSharedRecipe: (await handlers.getSharedRecipe!({ shareToken: "a".repeat(64) })).recipe,
    listRecipes: (await handlers.listRecipes!({})).recipes[0]!,
    getRecipe: (await handlers.getRecipe!({ slug: row.id })).recipe,
  };
  for (const [name, r] of Object.entries(others)) {
    ok(r?.ingredients.join() === LINES.join() && !("ingredientLines" in r), `S5 ${name} has the lines as its ingredients, once`, r);
  }

  // Declared, and never as something a caller can count on being there.
  const { actions } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).conjureos;
  for (const name of ["searchRecipes", "listChefPicks"]) {
    const { properties, required } = actions[name].returns.properties.recipes.items;
    ok(properties.ingredientLines?.type === "array" && !required.includes("ingredientLines"), `${name} declares the lines as optional`);
  }
  // ConjureOS cuts a description at 400 characters before Chat reads it.
  for (const [name, a] of Object.entries(actions as Record<string, { description: string }>)) {
    ok(a.description.length <= 400, `S5 ${name}'s description is read whole`, a.description.length);
  }
  ok(/allergen, read each result's ingredientLines/.test(actions.searchRecipes.description), "S5 and says what to read for an allergen");

  console.warn = warn;
  if (failures) process.exit(1);
  console.log("ingredient-lines.test: ok");
}
void main();
