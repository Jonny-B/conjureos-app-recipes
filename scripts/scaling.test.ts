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

// Glued to its unit, the fraction slash web pages use, and the ways other people write a range (review S3, nit 8).
is("1\u00BDlb beef", 2, "3 lb beef");
is("1\u00BDlb beef", 0.5, "3/4 lb beef");
is("\u00BDlb beef", 2, "1 lb beef");
is("1 1\u20442 cups milk", 2, "3 cups milk");
is("1\u20442 cup milk", 2, "1 cup milk");
is("400g chicken", 2, "800 g chicken");
is("3-4lb chicken", 2, "6-8 lb chicken");
is("250ml milk", 0.5, "125 ml milk");
is("2 or 3 cloves garlic", 2, "4-6 cloves garlic");
is("2\u20143 cups stock", 2, "4-6 cups stock");
is("1,5 kg potatoes", 2, "3 kg potatoes");
is("0,5 l milk", 3, "1 1/2 l milk");
is("\u00BC cup oil", 0.25, "1/16 cup oil");
is("1,250 ml water", 2, "2,500 ml water");
// Not an amount glued to a unit: left as written.
is("2 oranges", 2, "4 oranges");
is("2x 400g tins tomatoes", 2, "2x 400g tins tomatoes");
is("1 400g tin tomatoes", 2, "2 400g tin tomatoes");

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
