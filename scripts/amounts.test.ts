/** The calorie estimate and the names under a recipe read an amount however it is written (live test D8, M3 and M4). Plain tsx. */
import { parseIngredient } from "../src/features/nutrition";
import { KNOWN_UNITS } from "../src/features/scaling";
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

// Units as much of the world writes them (live test D8, third run, N4): "250 gr flour" was 12.5 kg.
is("250 gr flour", "flour", 250);
is("250gr flour", "flour", 250);
is("250 gms flour", "flour", 250);
is("250 grammes flour", "flour", 250);
is("500 millilitres milk", "milk", 500);
is("20 cl cream", "cream", 200);
is("2 dl cream", "cream", 200);
is(".5 kg mince", "mince", 500);
is("1 gallon milk", "milk", 3785);
is("1 stick butter", "stick butter", 113);
is("2 sticks unsalted butter, softened", "sticks unsalted butter", 226);
is("1 stick cinnamon", "stick cinnamon", 50);
is("1 dozen eggs", "eggs", 600);
is("6 us fluid ounces orange juice", "orange juice", 180);
is("2 dashes hot sauce", "hot sauce", 1.2);
is("2 sprays of nonstick cooking spray", "nonstick cooking spray", 0.6);

// One amount said as a sum, or twice.
is("2 x 400g cans chopped tomatoes", "tomatoes", 800);
is("2 x 400 g tins of tomatoes", "tomatoes", 800);
is("2x400g tins tomatoes", "tomatoes", 800);
is("2 x eggs", "eggs", 100);
is("1kg/2lb chicken", "chicken", 1000);
is("25 g / 1 oz butter", "butter", 25);
is("250g/9 1/2 oz flour", "flour", 250);
is("500 g (1 lb 2 oz) beef mince", "beef mince", 500);
is("1/2 cup milk", "milk", 120);

// More pieces than anyone counts, of something nobody listed, is not read, and is not said to be.
is("48 red seedless grapes, rinsed", "red seedless grapes", 0);
is("250 blobs flour", "blobs flour", 0);
is("24 eggs", "eggs", 1200);

// Both halves know the same units: the stepper scales what the estimate weighs.
for (const unit of KNOWN_UNITS) {
  const got = parseIngredient(`3 ${unit} flour`);
  if (got?.name !== "flour" || got.grams === 150) {
    failures++;
    console.error(`FAIL the estimate does not know the unit "${unit}"`, got);
  }
}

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
