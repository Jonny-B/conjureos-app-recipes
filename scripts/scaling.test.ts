/** Changing the servings scales every way people write an amount (bug hunt D8, R6). Plain tsx. */
import { parseDisplayQuantity, scaleLine } from "../src/features/scaling";

let failures = 0;
const is = (line: string, factor: number, want: string): void => {
  const got = scaleLine(line, factor);
  if (got !== want) {
    failures++;
    console.error(`FAIL ${line} x${factor}: got "${got}", want "${want}"`);
  }
};

// The table in the finding.
is("1 \u00BD cups flour", 2, "3 cups flour");
is("\u00BD cup milk", 2, "1 cup milk");
is("1\u00BD cups milk", 2, "3 cups milk");
is("1-1/2 cups flour", 2, "3 cups flour");
is("1 1/2-2 cups stock", 2, "3-4 cups stock");
is("1 1/2 to 2 cups stock", 2, "3-4 cups stock");
is("1 lb. 4 oz. beef", 2, "2 lb 8 oz beef");
is("1,000 g flour", 2, "2,000 g flour");

// The same shapes, the other way and mixed.
is("\u2153 cup oil", 3, "1 cup oil");
is("2\u00BE cups oats", 2, "5 1/2 cups oats");
is("1\u00BD\u20132 cups stock", 2, "3-4 cups stock");
is("1-1/2 to 2-1/2 cups stock", 2, "3-5 cups stock");
is("1-1 1/2 cups stock", 2, "2-3 cups stock");
is("1,000 g flour", 0.5, "500 g flour");
is("1,000-1,500 g flour", 2, "2,000-3,000 g flour");
is("1 cup plus 2\u00BD tbsp flour", 2, "2 cup plus 5 tbsp flour");
is("1 lb 4 oz beef", 0.5, "1/2 lb 2 oz beef");
// Too little of a pound to say in pounds: carried into the ounces, not lost.
is("1 lb 4 oz beef", 0.025, "1/2 oz beef");

// What already worked still does.
is("1 1/2 cups rolled oats", 2, "3 cups rolled oats");
is("2-3 carrots", 2, "4-6 carrots");
is("1/2\u20133/4 cup water", 2, "1-1 1/2 cup water");
is("1 cup plus 2 tablespoons flour", 2, "2 cup plus 4 tablespoons flour");
is("1 (15 oz) can beans", 2, "2 (15 oz) can beans");
is("2 14-ounce cans tomatoes", 2, "4 14-ounce cans tomatoes");
is("1 14 oz can tomatoes", 2, "2 14 oz can tomatoes");
is("2 cups 2% milk", 2, "4 cups 2% milk");
is("8-inch tortillas", 2, "8-inch tortillas");
is("a pinch of salt", 2, "a pinch of salt");
is("1 tsp baking powder", 1 / 40, "a trace of baking powder");
is("1 \u00BD cups flour", 1, "1 \u00BD cups flour");

const q = parseDisplayQuantity("1 \u00BD cups flour");
if (q.count !== 1.5 || q.unit !== "cups" || q.rest !== "flour") {
  failures++;
  console.error("FAIL parseDisplayQuantity reads a fraction sign", q);
}

if (failures) process.exit(1);
console.log("scaling.test: ok");
