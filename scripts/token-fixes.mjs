/**
 * Catalog recipes whose canonical ingredient names (`tokens`) lost the food:
 * the line was cut at its first comma or "or", so "unsalted, dry-roasted
 * peanuts" was stored as "unsalted", and "fat-free, no-sugar-added vanilla
 * yogurt" as nothing (bug hunt D8 R2). `was` is the token to replace; null
 * where the line had none. Applied to a project by fix-catalog-tokens.mjs.
 */
const usda = (title, line, was, ...tokens) => ({ provenance: "usda-myplate", title, line, was, tokens });
const nhlbi = (title, line, was, ...tokens) => ({ provenance: "nhlbi", title, line, was, tokens });

export const FIXES = [
  usda("Garden Orchard Salad", "1/4 cup unsalted, dry-roasted peanuts (chopped)", "unsalted", "peanuts"),
  usda("Mango Cucumber Soup", "2 containers plain, non-fat Greek yogurt", "containers plain", "greek yogurt"),
  usda("Quick and Easy Baked Potato Salad", "1/2 cup shredded, reduced-fat cheddar cheese", "shredded", "cheddar cheese"),
  usda("Cinnamon-Raisin Breakfast Mix", "1 1/2 cups square, whole-grain wheat cereal", "square", "corn cereal", "rice cereal", "wheat cereal"),
  usda(
    "Lime-Marinated Flank Steak with Stuffed Poblano Peppers",
    "Optional toppings: toasted, shelled pepitas (pumpkin seeds), lime wedges, crumbled queso fresco",
    "optional toppings: toasted",
    "pepitas",
    "lime wedges",
    "queso fresco",
  ),
  usda("Potato Skins with Buffalo Chicken", "12 ounces boneless, skinless chicken breast", "boneless", "chicken breast"),
  usda("Zingy Lemon Chicken Pasta", "20 ounces boneless, skinless chicken breast (cut into 3/4-inch pieces)", "boneless", "chicken breast"),
  usda("Curried Chicken with Raisins and Mushrooms", "2 boneless, skinless chicken breasts (about 12 oz, diced into 1 inch cubes)", "boneless", "chicken breasts"),
  usda("Chicken Tortilla Casserole", "1 1/2 cups boneless, skinless chicken, cut into pieces", "boneless", "chicken"),
  usda("Apple Corn Chili", '8 ounces boneless, skinless chicken breast (cut to 1/2" cubes)', "boneless", "chicken breast"),
  usda("Apple Corn Chili", "1/4 cup fresh, chopped cilantro (if desired)", "fresh", "cilantro"),
  usda("Thai Pineapple and Chicken", '1 pound boneless, skinless chicken breast, cut into 1" cubes', "boneless", "chicken breast"),
  usda("Grilled Chicken and Avocado Quinoa Pilaf", "2 small boneless, skinless chicken breasts (about 1 lb)", "boneless", "chicken breasts"),
  usda("Pineapple Avocado Chicken Salad", "2 cups cooked, cubed chicken breast (about 8 oz.)", "cooked", "chicken breast"),
  usda("Stove Top Green Chile Chicken Enchiladas", "2 cups cooked, shredded chicken breast", "cooked", "chicken breast"),
  usda("Avocado Black Bean Taquitos", "1 ripe, fresh avocado, halved, pitted, peeled, and mashed", "ripe", "avocado"),
  usda("Avocado Pita Pockets", "1 ripe, fresh avocado, halved, pitted, peeled and diced", "ripe", "avocado"),
  usda("Avocado Melon Breakfast Smoothie", "1 large, ripe avocado", "large", "avocado"),
  usda("Fiesta Stuffed Avocado", "1/2 ripe, fresh avocado, halved, pitted and peeled", "ripe", "avocado"),
  usda("Avocado Veggie Bake", "1 ripe, fresh avocado, halved, pitted, peeled and diced", "ripe", "avocado"),
  usda("Cumin Lime Shrimp over Creamy Cauliflower Risotto", "1 ripe, fresh avocado, halved, pitted, peeled and diced", "ripe", "avocado"),
  usda("Avocado, Potato, and Grilled Chicken Salad", "1 fresh, ripe avocado", "fresh", "avocado"),
  usda("Fiesta Lettuce Wraps and Pepper Boats", "6 sweet, mini bell peppers", "sweet", "mini bell peppers"),
  usda("Barley Jambalaya", "1 cup diced green, red, yellow, or orange bell pepper", "green", "bell pepper"),
  usda("Cream of Broccoli Soup II", "1 package (10 oz) frozen, chopped broccoli (or fresh)", "frozen", "broccoli"),
  usda("Lentil Soup", "1 large red, yellow, or white onion (chopped)", "red", "onion"),
  usda("Homemade Ranch Dressing", "2 teaspoons dried, minced onions", "dried", "minced onions"),
  usda("Broiled Tomatoes and Cheese", "3 large, firm tomatoes", "large", "tomatoes"),
  usda("Argentinean Grilled Steak with Salsa Criolla", "1 large, ripe tomato (cored, seeded, and finely chopped, about 1/2 cup)", "large", "tomato"),
  usda("Lentil Minestrone", "2 cups canned low-sodium, diced tomatoes (including liquid or fresh tomatoes)", "canned low-sodium", "diced tomatoes"),
  usda("Watermelon Gazpacho", "4 cups cubed, seeded watermelon (divided)", "cubed", "watermelon"),
  usda("Baked Beans", "1 1/2 cups navy, kidney, or lima beans (dry, sorted, and rinsed)", "navy", "navy beans"),
  usda("Dave’s Herb-Stuffed Mushrooms", "3/4 cup canned, drained, no-salt added chickpeas (garbanzo beans)", "canned", "chickpeas"),
  usda("Herbed Spinach Quiche Portabella Caps", "1 cup cooked and drained, chopped, frozen spinach", "and drained", "spinach"),
  usda("Potato Spinach Lasagna", "3 ounces fresh, baby spinach (about 3 1/2 cups)", "fresh", "baby spinach"),
  usda("Grilled Lamb Salad", "6 cups shredded Savoy, Napa, or green cabbage", "savoy", "savoy cabbage"),
  usda("Cherry Puff Pancake", "2 cups halved, pitted sweet cherries, fresh or frozen, thawed and drained", "halved", "sweet cherries"),

  nhlbi("Strawberry Banana Yogurt Parfait", "4 cups fat-free, no-sugar-added vanilla yogurt", null, "vanilla yogurt"),
  nhlbi("Fish Veronique", "3/4 cup low-fat (1 percent) or fat-free milk", null, "milk"),
  nhlbi("Pita Pizzas", "1 cup grilled boneless, skinless chicken breast, diced (about 2 small breasts)", "grilled", "chicken breast"),
  nhlbi("Empañapita", "2 cups grilled boneless, skinless chicken breast, diced (about 4 small breasts)", "grilled", "chicken breast"),
  nhlbi("Baked Eggrolls", "2 cups grilled boneless, skinless chicken breast, cut into strips (about 4 small breasts)", "grilled", "chicken breast"),
  nhlbi("Bowtie Pasta with Chicken, Broccoli, and Feta", "1 cup grilled boneless, skinless chicken breast, diced (about 2 small breasts)", "grilled", "chicken breast"),
  nhlbi("Chicken Quesadillas with Red and Green Salsa", "12 ounces boneless, skinless chicken breast, cut into thin strips", null, "chicken breast"),
  nhlbi("Hawaiian Huli Huli Chicken", "12 ounces boneless, skinless chicken breast, cut into 1-inch cubes (24 cubes) (about 2 large breasts)", null, "chicken breast"),
  nhlbi("Crunchy Chicken Fingers with Tangy Dipping Sauce", "12 ounces boneless, skinless, chicken breast, cut into 12 strips", null, "chicken breast"),
  nhlbi("Mediterranean Kabobs", "6 ounces boneless, skinless chicken breast, cut into 3/4-inch cubes (12 cubes)", null, "chicken breast"),
  nhlbi("Asian-Style Chicken Wraps", "12 ounces boneless, skinless chicken breast, cut into thin strips", null, "chicken breast"),
  nhlbi("Thai-Style Chicken Curry", "12 ounces boneless, skinless chicken breast, cut into thin strips", null, "chicken breast"),
  nhlbi("Sweet-And-Sour Chicken", "12 ounces boneless, skinless chicken breast, cut into thin strips", null, "chicken breast"),
  nhlbi("Chicken and Celery Stir-Fry", "12 ounces boneless, skinless chicken breast, cut into thin strips", null, "chicken breast"),
  nhlbi("Chicken Picadillo", "12 ounces boneless, skinless chicken breast, cut into thin strips", null, "chicken breast"),
  nhlbi("“fried” Rice and Chicken", "1 cup cooked boneless, skinless chicken breast, diced", null, "chicken breast"),
  nhlbi("Oven-Crusted Chicken Breast", "4 boneless, skinless chicken breasts (3 oz each)", null, "chicken breasts"),
  nhlbi("Marinated Chicken (Adobong Manok)", "1 pound boneless, skinless chicken breasts", null, "chicken breasts"),
  nhlbi("Chicken Chile Stew", "3 pounds boneless, skinless chicken (breast or leg), cubed", null, "chicken"),
  nhlbi("Wow-Y Maui Pasta Salad", "1 cup fresh or frozen snow peapods, sliced thinly on an angle (julienned)", null, "snow peapods"),
  nhlbi("Wiki (Fast) Rice", "1 tablespoon olive or canola oil", "olive", "olive oil"),
  nhlbi("Grilled Tuna With Chickpea and Spinach Salad", "1 tablespoon olive or canola oil", "olive", "olive oil"),
];

/**
 * The recipe's tokens with one fix applied. The same list back when there is
 * nothing to do: already fixed, or a recipe that no longer has that line.
 */
export function fixedTokens({ ingredients, tokens }, fix) {
  const at = ingredients.indexOf(fix.line);
  const missing = fix.tokens.filter((t) => !tokens.includes(t));
  if (at < 0) return tokens;
  if (fix.was !== null && tokens.includes(fix.was)) return tokens.flatMap((t) => (t === fix.was ? missing : [t]));
  if (!missing.length) return tokens;
  return [...tokens.slice(0, at), ...missing, ...tokens.slice(at)];
}
