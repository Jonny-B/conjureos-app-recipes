/** The calorie estimate and the names under a recipe read an amount however it is written (live test D8, M3 and M4). Plain tsx. */
import { parseIngredient } from "../src/features/nutrition";
import { keyIngredients } from "../src/features/recipeLook";
import type { FeedRecipe } from "../src/types";

let failures = 0;
const is = (line: string, name: string, grams: number): void => {
  const got = parseIngredient(line);
  if (got?.name !== name || Math.abs(got.grams - grams) > 1) {
    failures++;
    console.error(`FAIL ${line}: got ${got?.grams} g of "${got?.name}", want ${grams} g of "${name}"`);
  }
};

// The same food, written the plain way and the other ways.
is("400 g potatoes", "potatoes", 400);
is("400g potatoes", "potatoes", 400);
is("1.5 kg onions", "onions", 1500);
is("1,5 kg onions", "onions", 1500);
is("1,000 g flour", "flour", 1000);
is("1\u00BDlb beef chuck", "beef chuck", 680);
is("1 1/2 lb beef chuck", "beef chuck", 680);
is("1 and 1/2 lb beef chuck", "beef chuck", 680);
is("\u00BD cup milk", "milk", 120);
is("2 or 3 carrots", "carrots", 152.5);
is("2\u20133 carrots", "carrots", 152.5);
is("1 to 1 1/2 cups stock", "stock", 300);
is("1 lb. 4 oz. mushrooms", "mushrooms", 567);
is("1 cup plus 2 tbsp flour", "flour", 270);
is("2 fl oz cream", "cream", 60);
is("3-pound chicken", "chicken", 1361);
is("1 to 2-pound chicken", "chicken", 680);

// A can says its size in four ways.
is("1 can (15.5 ounces) beans", "beans", 439);
is("2 cans (14 oz) tomatoes", "tomatoes", 794);
is("1 (14.5 ounce) can diced tomatoes", "tomatoes", 411);
is("1 15-ounce can beans", "beans", 425);
is("15-ounce can beans", "beans", 425);
is("1 14 oz can tomatoes", "tomatoes", 397);
is("14\u00BD-ounce can tomatoes", "tomatoes", 411);

// What was read right before still is.
is("2 large onions", "onions", 300);
is("3 eggs", "eggs", 150);
is("2 cloves garlic, minced", "cloves garlic", 6);
is("fresh basil", "basil", 30);
is("1 cup cream and 2 eggs", "cream and 2 eggs", 240);
is("1 cup 2% milk", "2% milk", 240);

const recipe = { ingredients: ["2 lb beef chuck", "400g potatoes", "2 or 3 carrots", "1,5 kg onions"], tokens: [] };
const mine = (ingredients: string[]) => keyIngredients({ kind: "mine", recipe: { ...recipe, ingredients } } as unknown as FeedRecipe).join(" · ");
for (const [got, want] of [
  [mine(recipe.ingredients), "beef chuck · potatoes · carrots · onions"],
  [mine(["1 can (15.5 ounces) beans", "1 can (large) corn"]), "beans · corn"],
] as const) {
  if (got !== want) {
    failures++;
    console.error(`FAIL the line under a recipe's name: got "${got}", want "${want}"`);
  }
}

if (failures) process.exit(1);
console.log("amounts.test: ok");
