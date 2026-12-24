/**
 * How many a recipe makes (bug hunt D8 R7): a batch of 36 cookies stays 36,
 * from every way in, up to the 48 recipes-db keeps. Plain tsx, with a stubbed
 * AI bridge.
 */
import { structureRecipe } from "../src/features/customRecipe";
import { generateFromDescription } from "../src/features/recipes";
import { RECIPE_LIMITS, servingsFrom } from "../src/features/recipeLimits";
import { withServings } from "../src/features/scaling";

let failures = 0;
const eq = (got: unknown, want: unknown, what: string): void => {
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  failures++;
  console.error(`  FAIL  ${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
};

const g = globalThis as unknown as Record<string, unknown>;
g.window = g;
let answer: unknown;
g.__conjureos = { ai: { complete: async () => ({ content: JSON.stringify(answer) }) } };
const cookies = (servings: unknown) => ({
  title: "Cookies", difficulty: "easy", cookTime: 30, servings, summary: "", ingredients: ["3 cups flour"], instructions: ["Bake."],
});

async function main(): Promise<void> {
  for (const [said, want] of [[36, 36], [30, 30], [60, 48], ["36", 36], [undefined, 2], ["a crowd", 2], [0, 2]] as const) {
    answer = cookies(said);
    eq((await structureRecipe("cookies")).servings, want, `written recipe, the AI said ${JSON.stringify(said)}`);
    answer = { recipes: [cookies(said)] };
    eq((await generateFromDescription("cookies")).map((r) => r.servings), [want], `described dish, the AI said ${JSON.stringify(said)}`);
  }
  eq(servingsFrom(" 12 "), 12, "a typed number");
  eq(RECIPE_LIMITS.servings, 48, "the most recipes-db keeps");

  // Changing what it makes leaves the amounts alone and shares the macros out again.
  const r = withServings(
    { ...cookies(2), summary: undefined, difficulty: "easy", nutrition: { calories: 1800, protein: 18, fat: 36, carbs: 90, matched: 1, total: 1, est: true } } as never,
    36,
  );
  eq([r.servings, r.ingredients, r.nutrition?.calories, r.nutrition?.fat], [36, ["3 cups flour"], 100, 2], "2 corrected to 36");

  if (failures) process.exit(1);
  console.log("servings.test: ok");
}
void main();
