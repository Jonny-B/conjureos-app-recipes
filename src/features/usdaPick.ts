/**
 * Which USDA food an ingredient is.
 *
 * USDA's own order is not the answer to "what is milk?": its first hit is
 * "Crackers, milk", tomatoes are tomato powder and salmon is fish oil. So the
 * search asks for 25 hits and this picks the plain food among them: the one
 * whose description opens with the food and adds nothing that changes it. A few
 * everyday words need other words to be found at all (ALIASES). When nothing in
 * the answer is the food, the line counts as not matched rather than as
 * something else.
 *
 * Tried on 330 real answers (2026-12-24); scripts/usda-pick.test.ts keeps some.
 */

/** What the search answers, as much of it as is read here. */
export interface UsdaFood {
  fdcId: number;
  description: string;
  foodCategory?: string;
  foodNutrients?: Array<{ nutrientName?: string; value?: number; unitName?: string }>;
}

export interface Macros {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

const IRREGULAR: Record<string, string> = { leaves: "leaf", loaves: "loaf", halves: "half" };

function singular(w: string): string {
  if (IRREGULAR[w]) return IRREGULAR[w]!;
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && /(?:ch|sh|x|ss|[^aeiou]o)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !/(?:ss|us|is)$/.test(w)) return w.slice(0, -1);
  return w;
}
/** "jalapeño" is "jalapeno": USDA writes no accents. */
const plainText = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
const wordsOf = (s: string): string[] => (plainText(s).match(/[a-z]+/g) ?? []).map(singular);

/** Said about a food without making it another one: left out of the search. */
const PREP = new Set(
  ("fresh freshly frozen chopped diced sliced minced grated shredded crushed cubed halved quartered peeled seeded pitted cored trimmed " +
    "drained rinsed divided softened melted packed lightly finely thinly coarsely roughly beaten toasted boneless skinless optional organic " +
    "ripe raw small medium large extra jumbo heaping level about can cans canned tin tins tinned jar jars package packages packet bag box " +
    "cooked uncooked dried dry ground fillet fillets slice slices block bunch stalk stalks head piece pieces floret florets leaf leaves chunk chunks cube cubes inch rack sheet wedge wedges pinch dash handful knob stick sticks of the a an your favorite favourite good quality plus more for serving garnish taste")
    .split(" "),
);

/** The words USDA files an everyday food under. Keys are singular, with PREP left out. */
const ALIASES: Record<string, string> = {
  milk: "milk whole 3.25% milkfat",
  "whole milk": "milk whole 3.25% milkfat",
  "skim milk": "milk nonfat fluid skim",
  "nonfat milk": "milk nonfat fluid skim",
  "fat free milk": "milk nonfat fluid skim",
  "low fat milk": "milk reduced fat fluid 2% milkfat",
  "lowfat milk": "milk reduced fat fluid 2% milkfat",
  "reduced fat milk": "milk reduced fat fluid 2% milkfat",
  bacon: "pork cured bacon unprepared",
  rice: "rice white long-grain regular raw enriched",
  "white rice": "rice white long-grain regular raw enriched",
  "long grain rice": "rice white long-grain regular raw enriched",
  "chicken broth": "soup chicken broth ready-to-serve",
  "chicken stock": "soup chicken broth ready-to-serve",
  "beef broth": "soup beef broth ready-to-serve",
  "beef stock": "soup beef broth ready-to-serve",
  "vegetable broth": "soup vegetable broth ready to serve",
  "vegetable stock": "soup vegetable broth ready to serve",
  broth: "soup chicken broth ready-to-serve",
  stock: "soup chicken broth ready-to-serve",
  "chocolate chip": "candies semisweet chocolate",
  "semi sweet chocolate chip": "candies semisweet chocolate",
  "semisweet chocolate chip": "candies semisweet chocolate",
  chocolate: "candies semisweet chocolate",
  bread: "bread white commercially prepared",
  breadcrumb: "bread crumbs dry grated plain",
  "bread crumb": "bread crumbs dry grated plain",
  panko: "bread crumbs dry grated plain",
  "panko breadcrumb": "bread crumbs dry grated plain",
  "baking powder": "leavening agents baking powder double-acting",
  yeast: "leavening agents yeast baker's active dry",
  "active yeast": "leavening agents yeast baker's active dry",
  pepper: "spices pepper black",
  "black pepper": "spices pepper black",
  "red pepper flake": "spices pepper red or cayenne",
  "chili flake": "spices pepper red or cayenne",
  scallion: "onions spring or scallions",
  "green onion": "onions spring or scallions",
  "spring onion": "onions spring or scallions",
  ginger: "ginger root raw",
  potato: "potatoes flesh and skin raw",
  pasta: "pasta dry enriched",
  spaghetti: "pasta dry enriched",
  macaroni: "pasta dry enriched",
  penne: "pasta dry enriched",
  linguine: "pasta dry enriched",
  fettuccine: "pasta dry enriched",
  "tomato sauce": "tomato sauce canned",
  "cherry tomato": "tomatoes grape raw",
  salsa: "salsa ready-to-serve",
  "soy sauce": "soy sauce shoyu",
  "lite soy sauce": "soy sauce shoyu",
  "light soy sauce": "soy sauce shoyu",
  "low sodium soy sauce": "soy sauce shoyu",
  "reduced sodium soy sauce": "soy sauce shoyu",
  mint: "spearmint fresh",
  "bbq sauce": "sauce barbecue",
  "red wine": "alcoholic beverage wine table red",
  "white wine": "alcoholic beverage wine table white",
  wine: "alcoholic beverage wine table red",
  tortilla: "tortillas flour ready-to-bake",
  "flour tortilla": "tortillas flour ready-to-bake",
  mayonnaise: "salad dressing mayonnaise regular",
  mayo: "salad dressing mayonnaise regular",
  "orange juice": "orange juice raw",
  "olive oil": "oil olive salad or cooking",
  "extra virgin olive oil": "oil olive salad or cooking",
  "virgin olive oil": "oil olive salad or cooking",
  oil: "oil vegetable soybean refined",
  "cooking oil": "oil vegetable soybean refined",
  flour: "flour wheat all-purpose enriched bleached",
  "plain flour": "flour wheat all-purpose enriched bleached",
  sugar: "sugars granulated",
  cheese: "cheese cheddar",
  yogurt: "yogurt plain whole milk",
  "clove garlic": "garlic raw",
  "garlic clove": "garlic raw",
  beef: "beef ground 80% lean meat 20% fat raw",
  "lean beef": "beef ground 90% lean meat 10% fat raw",
  "beef stew meat": "beef chuck for stew raw",
  "stew beef": "beef chuck for stew raw",
  "stewing beef": "beef chuck for stew raw",
  "whole chicken": "chicken broilers or fryers meat and skin raw",
  chicken: "chicken broilers or fryers meat and skin raw",
  "snow pea": "peas edible-podded raw",
  "flax seed": "seeds flaxseed",
  polenta: "cornmeal degermed yellow",
  "coconut sugar": "sugars brown",
  "corn starch": "cornstarch",
  "pumpkin puree": "pumpkin canned without salt",
  "graham cracker crumb": "graham crackers",
  "graham cracker": "graham crackers",
  "hamburger bun": "rolls hamburger or hotdog plain",
  "burger bun": "rolls hamburger or hotdog plain",
  "creme fraiche": "cream sour cultured",
  bay: "spices bay leaf",
  ice: "water",
  "ice water": "water",
  "warm water": "water",
  "hot water": "water",
  "boiling water": "water",
  "cold water": "water",
  "cooked rice": "rice white long-grain regular enriched cooked",
  "cooked white rice": "rice white long-grain regular enriched cooked",
  "cooked pasta": "pasta cooked enriched without added salt",
  "cooked spaghetti": "pasta cooked enriched without added salt",
  "cooked chicken": "chicken broilers or fryers meat only cooked roasted",
};

/** Said before a food, and none of it alone: in "chicken or vegetable broth" the chicken is broth. */
const MODIFIERS = new Set(
  ("chicken turkey pork lamb vegetable beef olive canola peanut corn sunflower white brown red yellow green black dark light whole plain heavy low fat reduced " +
    "free skim nonfat lowfat regular salted unsalted sweet smoked hot mild lean sodium")
    .split(" "),
);
/** Those of them that are no food by themselves, so the food comes after the comma. */
const DESCRIBES = new Set("light low fat reduced free skim nonfat lowfat regular salted unsalted plain lean sodium".split(" "));
const isPercent = (w: string): boolean => /^\d+pc$/.test(w);
const isFood = (w: string): boolean => !PREP.has(w) && !isPercent(w);

/**
 * The words of an ingredient's name that say which food it is, with what was
 * said of it before: "6 large, fresh eggs" is eggs, "vegetable or chicken stock"
 * is vegetable stock. `said` is everything up to there, for "cooked, shredded
 * chicken". No food at all ("boneless") is no words.
 */
export function foodWords(name: string): { said: string[]; food: string[] } {
  const said: string[] = [];
  let described: string[] = []; // "fat-free, vanilla yogurt": the first part only describes
  const text = plainText(name).replace(/\([^)]*\)/g, " ").replace(/(\d+) ?%/g, " $1pc ");
  for (const part of text.split(/,| for | such as /)) {
    const [first = [], second = []] = part.split(/ or /).map((p): string[] => p.match(/\d+pc|[a-z]+/g) ?? []);
    said.push(...first);
    const food = first.filter(isFood);
    if (second.length && food.every((w) => MODIFIERS.has(w))) {
      const rest = second.filter(isFood);
      while (rest.length && MODIFIERS.has(rest[0]!)) rest.shift();
      food.push(...rest);
    }
    if (food.some((w) => !DESCRIBES.has(w))) return { said, food };
    if (!described.length) described = food;
  }
  return { said, food: described };
}

/**
 * The words to search for, from an ingredient's food name as the line wrote it
 * ("ground beef", "canned black beans", "cooked rice"). A state that changes the
 * food per gram (cooked, tinned, dried) is kept; how it was cut is not. Empty
 * when the line names no food. `byVolume`: the amount was a cup or a spoon.
 */
export function usdaQuery(name: string, byVolume = false): string {
  const { said, food } = foodWords(name);
  if (!food.length) return "";
  const percent = said.find(isPercent);
  const key = food.map(singular).join(" ");
  if (key === "milk" && percent) return percent === "1pc" ? "milk lowfat fluid 1% milkfat" : percent === "2pc" ? ALIASES["lowfat milk"]! : ALIASES.milk!;
  const has = (...w: string[]): boolean => w.some((x) => said.includes(x));
  const pulse = /\b(?:bean|chickpea|lentil|pea)$/.test(key);
  // "1 cup rice, cooked" is cooked rice; "8 oz spaghetti, cooked" and "1 lb beef, cooked" were weighed before.
  const measuredCooked = byVolume && /,.*\bcooked\b/.test(name.toLowerCase()) && (pulse || /\b(?:rice|pasta|macaroni|spaghetti|noodle|quinoa|couscous|barley)$/.test(key));
  if (has("cooked") || measuredCooked) return ALIASES[`cooked ${key}`] ?? `cooked ${food.join(" ")}`;
  if (has("can", "cans", "canned", "tin", "tins", "tinned") && (pulse || /\b(?:tuna|salmon|corn|coconut milk|tomato|peach|pineapple)$/.test(key))) return `canned ${food.join(" ")}`;
  if (has("dried") && !pulse && !/\b(?:pasta|noodle|spaghetti)$/.test(key)) return `dried ${food.join(" ")}`;
  if (has("ground") && /\b(?:chicken|turkey|pork|lamb)$/.test(key)) return `ground ${food.join(" ")}`;
  return ALIASES[key] ?? food.join(" ");
}

/** Written on a food without changing what it is per gram, or not by much. */
const PLAIN = new Set(
  ("raw whole fluid fresh dry plain large mature seed all commercial variety enriched unenriched red ripe year round average regular white long " +
    "grain with and or added vitamin a d milkfat in of flesh grade without salt granulated table spice ground purpose uncooked include usda s " +
    "commodity food meat only boneless skinless unprepared sweet yellow green garbanzo bean bengal gram edible portion lean separable trimmed to " +
    "choice select broiler fryer roaster")
    .split(" "),
);

/** Another food, or another number per gram, unless the ingredient says it too. */
const CHANGED = new Set(
  ("dried dehydrated powder powdered flour juice oil canned cooked boiled roasted fried baked smoked freeze concentrate substitute imitation " +
    "meatless mix dessert cracker cake candy spread nugget breaded toasted pickled syrup sauce paste puree skin liver giblet gizzard feet fat yolk " +
    "bran protein chip evaporated condensed goat sheep buffalo human lowfat low reduced nonfat free light frozen sweetened puffed fermented " +
    "sprouted soup bread roll stewed braised grilled whey butter buttermilk seasoned flavored rotisserie peel")
    .split(" "),
);

/** The word USDA files a food under before naming it: "Fish, salmon, ...". */
const SHELVES = new Set("fish spice nut seed bean crustacean oil squash pepper cereal melon vinegar cabbage".split(" "));

const PREPARED = new Set([
  "Baby Foods", "Snacks", "Fast Foods", "Restaurant Foods", "Baked Products", "Meals, Entrees, and Side Dishes",
  "American Indian/Alaska Native Foods", "Breakfast Cereals", "Soups, Sauces, and Gravies", "Sausages and Luncheon Meats", "Sweets", "Beverages",
]);

/** A food's numbers per 100 g, or null when the entry has none. */
export function macrosOf(food: UsdaFood): Macros | null {
  const get = (name: string, unit?: string): number | undefined => {
    const n = (food.foodNutrients ?? []).find((x) => x.nutrientName === name && (!unit || (x.unitName ?? unit).toUpperCase() === unit));
    return typeof n?.value === "number" ? n.value : undefined;
  };
  const protein = get("Protein"), fat = get("Total lipid (fat)"), carbs = get("Carbohydrate, by difference");
  // Many of the newer entries give their energy only by the Atwater factors, and some none at all.
  const kj = get("Energy", "KJ");
  const kcal =
    get("Energy", "KCAL") ?? get("Energy (Atwater Specific Factors)") ?? get("Energy (Atwater General Factors)") ?? (kj === undefined ? undefined : kj / 4.184);
  if (kcal === undefined && protein === undefined && fat === undefined && carbs === undefined) return null;
  const p = protein ?? 0, f = fat ?? 0, c = carbs ?? 0;
  return { kcal: kcal ?? 4 * p + 9 * f + 4 * c, protein: p, fat: f, carbs: c };
}

function score(query: string[], food: UsdaFood): number {
  const said = wordsOf(food.description);
  const parts = food.description.split(",").map(wordsOf);
  const head = parts[0] ?? [];
  let s = -40 * query.filter((w) => !said.includes(w)).length;
  if (head.length && head.every((w) => query.includes(w))) s += 30;
  else if (head.length === 1 && SHELVES.has(head[0]!) && parts[1]?.some((w) => query.includes(w))) s += 24;
  else if (head.at(-1) === query.at(-1)) s += 10;
  else if (query.includes(head[0] ?? "")) s += 5;
  for (const w of new Set(said)) if (!query.includes(w)) s -= CHANGED.has(w) ? 12 : PLAIN.has(w) ? 0 : 2;
  if (PREPARED.has(food.foodCategory ?? "")) s -= 8;
  if (said.includes("raw")) s += 8;
  if (said.includes("whole")) s += 3;
  return s;
}

/** Too wide a word to be the food by itself: breadfruit seeds are not flax seeds. */
const GENERIC = new Set("seed sauce oil seasoning powder juice nut flour bean milk cheese vinegar syrup butter broth stock puree leaf cube chip crumb starch bun roll bread cracker cream soup mix paste extract".split(" "));

/** The hit that is the food searched for, or null when none of them is. */
export function pickFood(query: string, foods: UsdaFood[]): (Macros & { fdcId: number; description: string }) | null {
  const words = wordsOf(query);
  const named = words.filter((w) => !["cooked", "canned", "dried", "ground"].includes(w));
  const noun = named.at(-1);
  const others = noun && GENERIC.has(noun) ? named.slice(0, -1) : [];
  let best: { s: number; food: UsdaFood; macros: Macros } | null = null;
  for (const food of foods) {
    const macros = macrosOf(food);
    const said = wordsOf(food.description);
    if (!macros || (noun && !said.includes(noun)) || (others.length > 0 && !others.some((w) => said.includes(w)))) continue;
    const s = score(words, food);
    if (!best || s > best.s) best = { s, food, macros };
  }
  return best && { fdcId: best.food.fdcId, description: best.food.description, ...best.macros };
}
