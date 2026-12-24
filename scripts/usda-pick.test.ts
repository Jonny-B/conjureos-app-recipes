/** Which USDA food an ingredient is, over answers USDA really gave (2026-12-24, usda-answers.json). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gramsOf, parseIngredient } from "../src/features/nutrition";
import { macrosOf, pickFood, usdaQuery, type UsdaFood } from "../src/features/usdaPick";

const answers = JSON.parse(readFileSync(new URL("./usda-answers.json", import.meta.url), "utf8")) as Record<string, UsdaFood[]>;
const picked = (query: string) => pickFood(query, answers[query]!);

// The first hit of each of these is another food: crackers, tomato powder, dehydrated carrot, fish oil, egg white, ghee.
const kcal: [string, RegExp, number, number][] = [
  ["milk whole 3.25% milkfat", /^Milk, whole/, 55, 65],
  ["tomatoes", /^Tomatoes, .*raw/, 15, 28],
  ["carrots", /^Carrots, raw/, 38, 50],
  ["salmon", /^Fish, salmon, .*raw/, 120, 215],
  ["eggs", /^Egg, whole, raw/, 135, 155],
  ["butter", /^Butter, without salt/, 710, 740],
  ["garlic", /^Garlic, raw/, 140, 150],
  // The dry ones have no "Energy" of their own, only Atwater's: they counted 0 calories.
  ["chickpeas", /^Chickpeas/, 360, 390],
  ["canned chickpeas", /canned/, 80, 145],
];
for (const [query, is, low, high] of kcal) {
  const food = picked(query);
  assert.ok(food && is.test(food.description), `${query}: ${food?.description}`);
  assert.ok(food.kcal >= low && food.kcal <= high, `${query}: ${food.kcal} kcal`);
}
// Nothing in the answer is the food: not matched, rather than breadfruit.
assert.equal(picked("flax seeds"), null);
assert.equal(pickFood("milk", []), null);

const energy = (...n: [string, string, number][]) => macrosOf({ fdcId: 1, description: "x", foodNutrients: n.map(([nutrientName, unitName, value]) => ({ nutrientName, unitName, value })) })?.kcal;
assert.equal(energy(["Energy", "kJ", 418.4], ["Energy", "KCAL", 100]), 100);
assert.equal(Math.round(energy(["Energy", "kJ", 418.4])!), 100);
assert.equal(energy(["Energy (Atwater General Factors)", "KCAL", 90], ["Energy (Atwater Specific Factors)", "KCAL", 80]), 80);
assert.equal(energy(["Protein", "G", 10], ["Total lipid (fat)", "G", 10], ["Carbohydrate, by difference", "G", 10]), 170);
assert.equal(energy(), undefined);

const search = (line: string) => { const p = parseIngredient(line)!; return usdaQuery(p.food, p.byVolume); };
const lines: [string, string][] = [
  ["500 ml milk", "milk whole 3.25% milkfat"],
  ["1 cup 2% milk", "milk reduced fat fluid 2% milkfat"],
  ["1 kg tomatoes", "tomatoes"],
  ["1 (15 ounce) can black beans, drained and rinsed", "canned black beans"],
  ["1 lb ground beef, cooked and drained", "beef ground 80% lean meat 20% fat raw"],
  ["2 cups cooked rice", "rice white long-grain regular enriched cooked"],
  ["1 cup rice, cooked", "rice white long-grain regular enriched cooked"],
  ["1/2 cup dried cranberries", "dried cranberries"],
  ["1 cup dried black beans", "black beans"],
  ["2 tbsp butter or margarine", "butter"],
  ["3 cloves garlic, minced", "garlic raw"],
  ["1 lb salmon fillets", "salmon"],
  // What is said before an "or" may only describe the food after it.
  ["4 cups vegetable or chicken stock", "soup vegetable broth ready to serve"],
  ["2 cups chicken or vegetable broth", "soup chicken broth ready-to-serve"],
  ["1 cup white or brown rice", "rice white long-grain regular raw enriched"],
  ["1 cup whole or 2% milk", "milk whole 3.25% milkfat"],
  ["1 lb chicken or turkey breast", "chicken breast"],
  // And a comma may come before the food is named.
  ["6 large, fresh eggs", "eggs"],
  ["4 boneless, skinless chicken breasts", "chicken breasts"],
  ["2 cups cooked, shredded chicken", "chicken broilers or fryers meat only cooked roasted"],
  // Weighed dry, whatever is done to it afterwards.
  ["8 oz spaghetti, cooked and drained", "pasta dry enriched"],
  ["1 jalape\u00f1o, seeded and diced", "jalapeno"],
  ["1 cup boneless", ""],
  ["4 cups fat-free, no-sugar-added vanilla yogurt", "no sugar added vanilla yogurt"],
  ["1 lb chicken, cut up", "chicken broilers or fryers meat and skin raw"],
];
for (const [line, query] of lines) assert.equal(search(line), query, line);

const grams = (line: string) => Math.round(gramsOf(parseIngredient(line)!));
const weights: [string, number][] = [
  ["1 onion, chopped", 150],
  ["2 large yellow onions", 300],
  ["4 boneless, skinless chicken breasts", 696],
  ["3 garlic cloves", 9],
  ["2 ripe avocados", 400],
  ["1/4 cup coconut oil", 55],
  ["1 cup unsalted butter", 220],
  ["2 cups all-purpose flour", 240],
  ["1 cup rolled oats", 85],
  ["1 cup milk", 240],
  ["200 g flour", 200],
  ["2 boneless skinless chicken breasts", 348],
];
for (const [line, g] of weights) assert.equal(grams(line), g, line);
for (const line of ["salt and pepper to taste", "Freshly ground black pepper to taste", "For the salad:", "Nonstick cooking spray"]) assert.equal(parseIngredient(line), null, line);
// A shared last word is not the food: prunes are not pumpkin.
assert.equal(pickFood("pumpkin puree", [{ fdcId: 1, description: "Prune puree", foodNutrients: [{ nutrientName: "Energy", unitName: "KCAL", value: 257 }] }]), null);

console.log("usda-pick.test: ok");
