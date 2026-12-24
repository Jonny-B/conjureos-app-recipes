/**
 * Per-recipe nutrition estimate via USDA FoodData Central.
 *
 * Pipeline: ingredient text → {quantity, unit, name, grams} → cached USDA
 * lookup → per-100g macros × grams. Sum across ingredients, divide by
 * servings, round, return a NutritionStrip. Best-effort — flags missing
 * matches in the strip so the UI can show "rough" instead of "est." when
 * coverage is poor.
 *
 * API: USDA FoodData Central `/foods/search` — free, but requires an
 * api_key. We DON'T call it directly anymore: the key would have to be
 * baked into this client bundle (a `VITE_*` var compiles into the shipped
 * JS, so it's publicly extractable). Instead we route through the ConjureOS
 * `usda-proxy` Supabase edge function, which holds the key as a server-side
 * secret and forwards the search. The browser never sees a key. The proxy
 * uses USDA's `DEMO_KEY` (30/hr shared) until its `USDA_API_KEY` secret is
 * set, then a signup key (1000/hr); it tells us which via response headers
 * so the UI can show the right limit. Heavy caching to
 * `/apps/<slug>/nutrition-cache.json` means most users never see a request
 * after the first ~50 unique ingredients — every saved recipe shares its
 * core ingredients with everything else the user cooks.
 *
 * Accuracy: ~±25-40% on totals. The big sources of error are
 * (a) ambiguous quantity strings ("a pinch", "to taste") which we skip;
 * (b) USDA matching imperfection (usdaPick.ts chooses among 25 hits); (c) cooking-method effects (a stir-fry adds oil we
 * didn't model). For "should I cook this?" this is fine; for medical-grade
 * macro tracking, route through Phase 12b's calorie tracker instead.
 */

import { vfs } from "../bridge/vfs";
import type { NutritionStrip, Recipe } from "../types";
import { secondAmount, withPlainNumber } from "./scaling";
import { foodWords, pickFood, usdaQuery, type UsdaFood } from "./usdaPick";

/** Dev-project usda-proxy — the runtime default until the host advertises one. */
const DEV_PROXY_URL = "https://mqpvjlsywrptefgwuztn.supabase.co/functions/v1/usda-proxy";

/**
 * USDA lookups route through the ConjureOS `usda-proxy` edge function. As a
 * store app we ship ONE artifact that runs in both dev and prod, so the proxy
 * URL is resolved at RUNTIME, not baked in at build time:
 *
 *   1. If the ConjureOS host advertises a usda-proxy URL on the bridge
 *      (`window.__conjureos.env.usdaProxyUrl`), use it — that's the URL for
 *      whichever project the app is actually running in. (Bridge field is
 *      additive/future; absent today.)
 *   2. Otherwise fall back to the dev project's usda-proxy. It's a read-only
 *      nutrition lookup, so dev-vs-prod cross-talk is harmless data-wise.
 *
 * TODO(backend): deploy `usda-proxy` to prod and expose `env.usdaProxyUrl` on
 * the host bridge so prod installs hit the prod proxy automatically.
 */
function resolveProxyUrl(): string | null {
  const fromHost = (
    globalThis as { __conjureos?: { env?: { usdaProxyUrl?: string } } }
  ).__conjureos?.env?.usdaProxyUrl;
  return fromHost || DEV_PROXY_URL;
}
const PROXY_URL = resolveProxyUrl();
const CACHE_PATH = "nutrition-cache.json";
const SEARCH_CONCURRENCY = 3;

/**
 * Which key tier the proxy is serving, learned from the X-USDA-Tier /
 * X-USDA-Limit headers on each live response. We can't know this at load
 * time anymore (the key lives server-side), so we start pessimistic —
 * assume the shared DEMO_KEY 30/hr ceiling — and upgrade the instant the
 * first response says the proxy has a real signup key. These back the
 * Info popover copy + limit; both are module-mutable on purpose.
 *
 * Exported as a live getter (not a const) so importers like RecipesScreen
 * see the upgraded value once a fetch has happened, rather than the
 * load-time pessimistic default.
 */
let usingDemoKey = true;
let usdaHourlyLimit = 30;
// Have we actually heard back from the proxy yet? Until the first response,
// `usingDemoKey`/`usdaHourlyLimit` are pessimistic guesses, not facts — so the
// Info popover shouldn't assert a tier/limit before a lookup has happened.
let tierKnown = false;
export const isUsingDemoKey = (): boolean => usingDemoKey;
/** Session-wide rate-limit short-circuit. When this is in the future, USDA
 *  calls return immediately with rateLimited:true and never touch the network.
 *  Set to now + 1h on the first 429 we see; cleared by the next session.
 *  Prevents the user's recipe batch from burning through all 8 ingredients
 *  with a fresh 429 each. */
let rateLimitedUntil = 0;

/** Sliding-window timestamps (ms) of USDA fetches that actually went out
 *  to the network this session. Cached lookups don't count (they don't
 *  consume rate quota). 429s DO count — the request still hit USDA's
 *  metered endpoint even though it bounced. Trimmed to the last hour on
 *  every read, so the array stays small. */
const recentFetchTimestamps: number[] = [];
const FETCH_WINDOW_MS = 60 * 60 * 1000;

/** Snapshot of USDA quota state for the Info popover. Returned values
 *  are "approximate" — the real ceiling is enforced server-side and
 *  shared across other clients on the same IP if the user's on
 *  DEMO_KEY. The UI labels this caveat. */
export interface USDAUsageSnapshot {
  /** Fetches we sent in the last rolling hour. */
  recentInLastHour: number;
  /** Approximate per-hour ceiling (30 for DEMO_KEY, 1000 for signup key). */
  approxLimit: number;
  /** Approximate remaining. Clamped to 0. */
  approxRemaining: number;
  /** True when we've seen a 429 and are short-circuiting. */
  rateLimited: boolean;
  /** ms timestamp the rate-limit short-circuit clears at (0 if not active). */
  rateLimitedUntil: number;
  /** Are we on DEMO_KEY (vs. a registered key)? Determines the limit + the help copy. */
  usingDemoKey: boolean;
  /** True once the proxy has reported its tier (i.e. a lookup has happened).
   *  Before this, usingDemoKey/approxLimit are pessimistic guesses. */
  tierKnown: boolean;
}

export function getUSDAUsage(): USDAUsageSnapshot {
  const now = Date.now();
  const cutoff = now - FETCH_WINDOW_MS;
  // Drop expired entries from the front of the array (cheap because
  // timestamps are appended in order). Splice from the first index
  // that's still within the window.
  let firstFresh = 0;
  while (
    firstFresh < recentFetchTimestamps.length &&
    recentFetchTimestamps[firstFresh]! < cutoff
  ) {
    firstFresh++;
  }
  if (firstFresh > 0) recentFetchTimestamps.splice(0, firstFresh);
  const recent = recentFetchTimestamps.length;
  return {
    recentInLastHour: recent,
    approxLimit: usdaHourlyLimit,
    approxRemaining: Math.max(0, usdaHourlyLimit - recent),
    rateLimited: rateLimitedUntil > now,
    rateLimitedUntil,
    usingDemoKey,
    tierKnown,
  };
}

/** Per-100g macros from USDA. All values are floats; rounding happens at the strip level. */
interface FoodMacros {
  /** USDA fdcId of the hit we resolved. Stored for debugging / re-resolution. */
  fdcId: number;
  /** USDA `description` field. Helps explain weird matches when the user reads the JSON cache. */
  description: string;
  /** Calories per 100g. */
  kcal: number;
  /** Grams of protein per 100g of the food. */
  protein: number;
  /** Grams of fat per 100g. */
  fat: number;
  /** Grams of carbohydrate per 100g. */
  carbs: number;
}

/** `v: 1` held USDA's first hit for every food (milk was milk crackers), so it is read no more.
 *  Raise it again whenever usdaPick.ts picks differently for the same search. */
interface CacheShape {
  v: 2;
  entries: Record<string, FoodMacros | null>; // null = lookup ran and failed, don't retry every time
}

let cache: CacheShape | null = null;
let cacheLoaded = false;

async function loadCache(): Promise<CacheShape> {
  if (cacheLoaded && cache) return cache;
  try {
    const text = await vfs.read(CACHE_PATH);
    const parsed = JSON.parse(text);
    if (parsed && parsed.v === 2 && typeof parsed.entries === "object") {
      cache = parsed as CacheShape;
      cacheLoaded = true;
      return cache;
    }
  } catch {
    /* no cache yet */
  }
  cache = { v: 2, entries: {} };
  cacheLoaded = true;
  return cache;
}

async function persistCache(): Promise<void> {
  if (!cache) return;
  try {
    await vfs.write(CACHE_PATH, JSON.stringify(cache));
  } catch {
    /* cache persistence is best-effort */
  }
}

// ── Quantity parsing ───────────────────────────────────────────────────

const UNIT_TO_GRAMS: Record<string, number> = {
  // "gr" is how much of Europe writes grams. Every word the servings stepper
  // knows (scaling.ts KNOWN_UNITS) has its grams here; amounts.test.ts holds them together.
  g: 1, gr: 1, gm: 1, gram: 1, grams: 1, gramme: 1,
  kg: 1000, kilogram: 1000, kilograms: 1000, kilogramme: 1000, kilo: 1000, kilos: 1000,
  mg: 0.001, milligram: 0.001, milligrams: 0.001,
  oz: 28.35, ounce: 28.35, ounces: 28.35,
  lb: 453.6, pound: 453.6, pounds: 453.6,
  // Volume → grams (approximated as if mostly water; good enough for typical foods,
  // wildly off for oils which are ~0.92 g/ml — close enough for ±30% targets)
  ml: 1, milliliter: 1, milliliters: 1, millilitre: 1,
  cl: 10, centiliter: 10, centilitre: 10,
  dl: 100, deciliter: 100, decilitre: 100,
  l: 1000, liter: 1000, liters: 1000, litre: 1000, litres: 1000,
  tsp: 5, teaspoon: 5, teaspoons: 5,
  tbsp: 15, tbs: 15, tablespoon: 15, tablespoons: 15,
  cup: 240, cups: 240, c: 240,
  pint: 473, pints: 473, pt: 473,
  quart: 946, quarts: 946, qt: 946,
  gallon: 3785, gal: 3785,
  // A dash of pepper was 50 g of it, and two sprays of oil were 100 g.
  dash: 0.6, dashe: 0.6, pinch: 0.4, pinche: 0.4, sprig: 1, spray: 0.3,
  fl: 30, // "fl oz" — handled below
};


/** The units above that measure space, not weight. Singular, as they are looked up. */
const VOLUME_UNITS = new Set(["cup", "c", "tbsp", "tb", "tbs", "tablespoon", "tsp", "teaspoon", "pint", "pt", "quart", "qt", "ml", "cl", "dl", "l", "liter", "litre"]);

/**
 * Rewrite the catalog's dominant ingredient format so the normal parser can
 * read it: `1 (14.5 ounce) can diced tomatoes` -> `14.5 ounce diced tomatoes`.
 *
 * The old parenthetical stripper was anchored to `$`, so it only removed
 * TRAILING asides. On this format the parenthetical survived into the name,
 * which cost twice: grams fell through to the 50g "couldn't quantify" guess
 * instead of ~411g, and the USDA query became the literal string
 * "(14.5 ounce) can diced tomatoes", which matches nothing — so the line
 * counted toward the strip's total but never its matched count, dragging every
 * such recipe's coverage under the 0.7 threshold and labelling it "rough".
 *
 * The parenthetical is not noise here, it is the can size, so it is multiplied
 * through rather than discarded: outer count x inner amount, in the inner unit.
 * The container noun is dropped — "can" is packaging, not food, and USDA
 * matches "diced tomatoes" far better than "can diced tomatoes".
 */
const CONTAINER_NOUNS =
  "cans?|tins?|jars?|packages?|packs?|pkgs?|bags?|boxes|box|containers?|bottles?|tubs?|packets?|envelopes?|cartons?";

// The size is written "(14.5 ounce)", "(28-ounce)" or, without brackets,
// "15-ounce can": the hyphenated forms fell through to a 50 g per-line guess.
const SIZED_PAREN = new RegExp(
  "^(\\d+(?:\\.\\d+)?)?\\s*\\(\\s*(\\d+(?:\\.\\d+)?)[\\s-]*([a-z.]+)\\s*\\)\\s*(?:" +
    CONTAINER_NOUNS +
    ")?\\s*(.+)$",
);
const SIZED_HYPHEN = new RegExp(
  "^(?:(\\d+(?:\\.\\d+)?)\\s+)?(\\d+(?:\\.\\d+)?)-([a-z.]+)\\s+(?:" + CONTAINER_NOUNS + ")\\s+(.+)$",
);

// ...and bare, "1 14 oz can tomatoes": a count, then the size.
const SIZED_BARE = new RegExp(
  "^(\\d+)\\s+(\\d+(?:\\.\\d+)?)\\s*([a-z.]+)\\s+(?:" + CONTAINER_NOUNS + ")\\s+(.+)$",
);

// ...and after the container, "1 can (15.5 ounces) beans".
const SIZED_AFTER = new RegExp(
  "^(\\d+(?:\\.\\d+)?)?\\s*(?:" + CONTAINER_NOUNS + ")\\s*\\(\\s*(\\d+(?:\\.\\d+)?)[\\s-]*([a-z.]+)\\s*\\)\\s*(.+)$",
);

function normalizeSizedContainer(text: string): string {
  const m = text.match(SIZED_PAREN) ?? text.match(SIZED_AFTER) ?? text.match(SIZED_HYPHEN) ?? text.match(SIZED_BARE);
  if (!m) return text;
  const count = m[1] ? Number(m[1]) : 1;
  const amount = Number(m[2]);
  const unit = (m[3] ?? "").replace(/\.$/, "");
  const rest = (m[4] ?? "").trim();
  // Only rewrite when the inner unit is one we can actually weigh; otherwise
  // leave the line alone rather than inventing a quantity.
  if (!rest || !Number.isFinite(count) || !Number.isFinite(amount)) return text;
  if (UNIT_TO_GRAMS[unit] === undefined) return text;
  return `${round2(count * amount)} ${unit} ${rest}`;
}

/**
 * Other ways one amount is written, turned into the one the parser reads:
 * "2 x 400 g cans tomatoes" is 800 g, "1 kg/2 lb chicken" says the same thing
 * twice, a dozen is twelve, and "2 x eggs" is 2 eggs.
 */
const TIMES = new RegExp(
  "^(\\d+(?:\\.\\d+)?)\\s*[x\\u00d7]\\s*(\\d+(?:[.,]\\d+)?)[\\s-]*([a-z]+)\\.?\\s+(?:(?:" + CONTAINER_NOUNS + ")\\s+)?(.+)$",
);
function oneAmount(text: string): string {
  const m = text.match(TIMES);
  if (m && weighs(m[3]!)) return `${round2(Number(m[1]) * Number(m[2]!.replace(",", ".")))} ${m[3]} ${m[4]}`;
  return text
    .replace(/^([\d.]+)\s*[x\u00d7]\s+(?=[a-z])/, "$1 ")
    .replace(/^([\d.]+ ([a-z]+)\.?)\s*\/\s*\d[\d\s.,/]*([a-z]+)\.?\s+/, (all, first, unit, other) => (weighs(unit) && weighs(other) ? `${first} ` : all))
    .replace(/^([\d.]+)\s+dozens?\s+(?:of\s+)?/, (_all, n) => `${round2(Number(n) * 12)} `)
    .replace(/^([\d.]+)\s+(?:us\s+)?fluid\s+ounces?\b/, "$1 fl oz");
}
const weighs = (unit: string): boolean => UNIT_TO_GRAMS[unit] !== undefined || UNIT_TO_GRAMS[unit.replace(/s$/, "")] !== undefined;

/** More of something than this, by a word nobody listed, is not a count of 50 g pieces: it is not read. */
const MOST_UNKNOWN_PIECES = 20;

const round2 = (n: number): number => Math.round(n * 100) / 100;
/** Size adjectives that must not block a PER_PIECE_GRAMS lookup. */
const SIZE_WORDS = new Set(["small", "medium", "large", "extra", "jumbo", "baby"]);

const PER_PIECE_GRAMS: Record<string, number> = {
  egg: 50, eggs: 50,
  clove: 3, cloves: 3,
  onion: 150, onions: 150,
  potato: 213, potatoes: 213,
  tomato: 123, tomatoes: 123,
  apple: 182, apples: 182,
  banana: 118, bananas: 118,
  orange: 131, oranges: 131,
  carrot: 61, carrots: 61,
  pepper: 119, peppers: 119, "bell pepper": 119, "red bell pepper": 119, "green bell pepper": 119,
  lemon: 84, lemons: 84,
  lime: 67, limes: 67,
  avocado: 200, avocados: 200,
  cucumber: 301, cucumbers: 301,
  zucchini: 196, zucchinis: 196,
  // common pluralized canned/packaged units — fall back to a single "can"
  can: 400, cans: 400,
  jar: 350, jars: 350,
  package: 250, packages: 250,
  slice: 25, slices: 25,
  strip: 20, strips: 20,
  "chicken breast": 174, "chicken breasts": 174, "chicken thigh": 110, "chicken thighs": 110, fillet: 150, fillets: 150,
  "sweet potato": 130, "sweet potatoes": 130, pear: 178, pears: 178, peach: 150, peaches: 150,
  "green onion": 15, "green onions": 15, scallion: 15, scallions: 15, shallot: 30, shallots: 30, jalapeno: 14, jalapenos: 14,
  "bay leaf": 0.2, "bay leaves": 0.2, "cinnamon stick": 3, "cinnamon sticks": 3, "vanilla bean": 3, "vanilla beans": 3, cube: 4, cubes: 4,
  "chili pepper": 45, "chili peppers": 45, "cherry tomatoes": 17, "grape tomatoes": 17, bun: 45, buns: 45, roll: 45, rolls: 45,
  "garlic clove": 3, "garlic cloves": 3, garlic: 40, broccoli: 500, cauliflower: 600, cabbage: 900, lettuce: 500, eggplant: 458, eggplants: 458,
  "bunch kale": 200, "bunch spinach": 250, "bunch asparagus": 350, mango: 207, mangoes: 207, "butternut squash": 1000, "acorn squash": 430,
  "pie crust": 180, "puff pastry": 245, "baby back ribs": 680, "chicken drumsticks": 90, "chicken drumstick": 90, drumsticks: 90,
  "whole chicken": 1300, "rotisserie chicken": 900,
  "egg white": 33, "egg whites": 33, "egg yolk": 17, "egg yolks": 17,
  stalk: 40, stalks: 40, block: 400, bunch: 60, handful: 30, packet: 7, tortilla: 45, tortillas: 45, "flour tortillas": 45, "corn tortillas": 26,
};

const TRACE_INGREDIENTS = new Set([
  "salt", "pepper", "black pepper", "white pepper", "salt and pepper",
  "salt + pepper", "salt & pepper",
  "water", "ice", "ice water",
  "garnish", "to taste",
]);

interface ParsedIngredient {
  /** Lowercased food name, e.g. "olive oil". */
  name: string;
  /** The same food with the words that say its state ("cooked rice", "ground beef"), for the USDA search. */
  food: string;
  /** Best-effort grams. 0 means we couldn't parse a quantity. */
  grams: number;
  /** `grams` came from a volume, at the density of water. */
  byVolume: boolean;
  /** Original line text, for debugging the cache file by eye. */
  raw: string;
}

/** A line nobody weighs ("salt and pepper to taste"): it is not one the estimate failed to read. */
const isTrace = (line: string): boolean => {
  const said = line.trim().toLowerCase().replace(/,?\s+(?:or\s+)?to taste$/, "");
  return TRACE_INGREDIENTS.has(said.replace(/^(?:(?:freshly|ground|kosher|sea|coarse|fine) )+/, "")) || said.endsWith(":") || /^(?:non-?stick )?(?:vegetable )?cooking spray\b/.test(said);
};

export function parseIngredient(line: string): ParsedIngredient | null {
  const lower = line.trim().toLowerCase();
  if (!lower) return null;
  if (isTrace(lower)) return null;

  // Strip leading list marker / parenthetical asides at the end. ASCII
  // markers only (- and *); Unicode bullet stripped from the class for
  // the same encoding-safety reason as the fraction parser above.
  // The amount is read the way the servings stepper reads it, so "400g",
  // "1,5 kg" and "2 or 3" are amounts here too, not a 30 g handful.
  const trimmed = normalizeSizedContainer(
    oneAmount(withPlainNumber(lower.replace(/^[-*]\s*/, "").replace(/\s*\([^)]*\)\s*$/, ""))),
  ).replace(/^([\d.]+)-(?=([a-z]+)\b)/, (all, n, unit) => (UNIT_TO_GRAMS[unit] === undefined ? all : `${n} `));
  const tokens = trimmed.split(/\s+/);
  if (tokens.length === 0) return null;

  // One number, whatever it was written as. Only the first: "1 14 oz can" is
  // not 15 oz.
  const quantity = /^\d+(?:\.\d+)?$/.test(tokens[0]!) ? Number(tokens[0]) : null;

  // Find the unit (next token, possibly two for "fl oz")
  let grams = 0;
  let byVolume = false;
  let nameTokens = tokens.slice(quantity === null ? 0 : 1);

  if (quantity !== null && nameTokens.length > 0) {
    const t0 = nameTokens[0]!.replace(/\.$/, "");
    const t0Stripped = t0.replace(/s$/, ""); // crude singularize
    const fluidOunces = t0 === "fl" && nameTokens[1]?.replace(/\.$/, "").replace(/s$/, "") === "oz";
    byVolume = fluidOunces || VOLUME_UNITS.has(t0Stripped);
    if (fluidOunces) {
      grams = quantity * 30;
      nameTokens = nameTokens.slice(2);
    } else if (UNIT_TO_GRAMS[t0] !== undefined) {
      grams = quantity * UNIT_TO_GRAMS[t0]!;
      nameTokens = nameTokens.slice(1);
    } else if (UNIT_TO_GRAMS[t0Stripped] !== undefined) {
      grams = quantity * UNIT_TO_GRAMS[t0Stripped]!;
      nameTokens = nameTokens.slice(1);
    } else {
      // No unit. Try per-piece against the full remaining name.
      // The size adjectives are dropped FIRST: PER_PIECE_GRAMS is keyed on
      // "onion"/"potato", but the lookup used to run against tokens that still
      // carried a leading "large"/"medium"/"small" (those are only stripped
      // further down, for the USDA query). So "2 large onions" missed the table
      // and fell to the 50g guess — 100g instead of 300g — and the same wrong
      // grams drove "running low: need ~Xg" and the "scale to my ingredients"
      // factor, which was off by 3-4x on any adjective-carrying line.
      // "1 onion, chopped" is one onion: what is said after the comma is not its name.
      const named = nameTokens.join(" ").split(",")[0]!.split(" ");
      const sized = named.filter((t) => !SIZE_WORDS.has(t));
      const food = foodWords(nameTokens.join(" ")).food;
      const s0 = sized[0]?.replace(/\.$/, "") ?? "";
      const fullName = named.join(" ");
      const perPiece =
        (t0Stripped === "stick" && /\b(?:butter|margarine)\b/.test(fullName) ? 113 : undefined) ??
        (/\blea(?:f|ves)\b/.test(fullName) && !/\bbay\b/.test(fullName) ? 10 : undefined) ??
        (t0Stripped === "can" && /\btuna\b/.test(fullName) ? 145 : undefined) ??
        PER_PIECE_GRAMS[fullName] ??
        PER_PIECE_GRAMS[sized.join(" ")] ??
        PER_PIECE_GRAMS[t0] ??
        PER_PIECE_GRAMS[t0Stripped] ??
        PER_PIECE_GRAMS[s0] ??
        PER_PIECE_GRAMS[s0.replace(/s$/, "")] ??
        // "2 ripe avocados", "4 boneless, skinless chicken breasts", "3 garlic cloves".
        PER_PIECE_GRAMS[food.join(" ")] ??
        PER_PIECE_GRAMS[food.slice(-2).join(" ")] ??
        PER_PIECE_GRAMS[named.at(-1)!] ??
        PER_PIECE_GRAMS[food.at(-1) ?? ""];
      if (perPiece !== undefined) {
        grams = quantity * perPiece;
        // Keep the full name for the USDA search — "eggs" is a better query than "".
      } else {
        // Couldn't quantify. Assume average ~50g of whatever it is so the strip isn't
        // wildly skewed by a missing line; flag downstream that match was uncertain.
        // Not for "48 grapes" or a unit nobody listed: that made flour weigh 12.5 kg
        // and still said every line had been read.
        grams = quantity > MOST_UNKNOWN_PIECES ? 0 : quantity * 50;
      }
    }
    // "1 lb. 4 oz. mushrooms" and "1 cup plus 2 tbsp flour" are one amount in two parts.
    const second = nameTokens.length < tokens.length - 1 ? secondAmount(t0, nameTokens.join(" ")) : null;
    const per = second && UNIT_TO_GRAMS[second.unit!.toLowerCase().replace(/s$/, "")];
    if (per) {
      grams += second!.count! * per;
      nameTokens = second!.rest.split(/\s+/);
    }
  } else if (quantity === null) {
    // No leading quantity. Treat as a small handful (~30g) so trace items don't dominate.
    grams = 30;
  }

  const food = `${/\b(?:cans?|canned|tins?|tinned)\b/.test(lower) ? "canned " : ""}${nameTokens.join(" ")}`;

  // Drop common modifiers from the front of the name ("fresh", "chopped", etc.) —
  // USDA matches better against the base food.
  const STOPWORDS = new Set([
    "fresh", "frozen", "dried", "chopped", "diced", "sliced", "minced",
    "grated", "shredded", "crushed", "ground", "raw", "cooked",
    "of", "small", "medium", "large", "extra", "whole", "halved",
  ]);
  while (nameTokens.length > 0 && STOPWORDS.has(nameTokens[0]!)) {
    nameTokens.shift();
  }
  // Trailing modifiers ("to taste", ", divided") — strip after the first comma.
  // "500 g (1 lb) beef" says its weight twice; the food is beef.
  const joined = nameTokens.join(" ").replace(/^\([^)]*\)\s*(?=\S)/, "");
  const commaIdx = joined.indexOf(",");
  const name = (commaIdx === -1 ? joined : joined.slice(0, commaIdx)).trim();
  if (!name) return null;

  return { name, food, grams: Math.max(0, grams), byVolume, raw: line };
}

/** What a cup of a food weighs when it is far from a cup of water's 240 g. The first that fits, so flour made of almonds comes first. */
const CUP_GRAMS: [RegExp, number][] = [
  [/almond flour|coconut flour/, 105],
  [/peanut butter|almond butter|honey|syrup|molasses/, 300],
  [/\boil\b|\bbutter\b(?! (?:bean|lettuce))|margarine|shortening|\blard\b/, 220],
  [/\bmilk\b|cream|vinegar|juice|broth|stock|sauce/, 240],
  [/panko/, 55],
  [/cereal|cornflake|corn flake/, 35],
  [/flour|powdered sugar|confectioner|icing sugar|breadcrumb|bread crumb|cornstarch|corn starch/, 120],
  [/oregano|italian seasoning|dried (?:basil|thyme|parsley|rosemary|dill|sage|mint)/, 55],
  [/cumin|paprika|cinnamon|turmeric|nutmeg|(?:chili|chile|curry|garlic|onion) powder|(?:black|cayenne|ground) pepper/, 115],
  [/chicken|turkey|\bham\b/, 140],
  [/graham/, 100],
  [/sugar|\brice\b|quinoa|couscous|lentil|barley/, 190],
  [/rolled oat|\boats?\b|oatmeal|cocoa|coconut/, 85],
  [/cooked (?:pasta|macaroni|spaghetti)/, 140],
  [/pasta|macaroni|noodle|penne/, 100],
  [/cottage cheese|cream cheese|ricotta/, 235],
  [/parmesan/, 90],
  [/cheese|cheddar|mozzarella/, 113],
  [/spinach|kale|lettuce|arugula|basil|parsley|cilantro|coriander|\bmint\b|\bdill\b/, 28],
  [/walnut|pecan|almond|cashew|peanut|\bnuts?\b|raisin|cranberr|chocolate chip/, 125],
  [/mushroom|broccoli|cauliflower|cabbage/, 85],
  [/onion|celery|carrot|pepper|corn\b|\bpeas\b|berries|blueberr|strawberr|raspberr|pineapple|mango/, 145],
  [/\bsalt\b/, 290],
];

/** The grams to count for a line: a cup of flour is 120 g, not a cup of water. */
export function gramsOf(p: Pick<ParsedIngredient, "food" | "grams" | "byVolume">): number {
  if (!p.byVolume) return p.grams;
  const cup = CUP_GRAMS.find(([is]) => is.test(p.food))?.[1] ?? 240;
  return (p.grams * cup) / 240;
}

// ── USDA API ──────────────────────────────────────────────────────────

/**
 * Outcome of a single USDA call. Distinguishes "ingredient genuinely not
 * in the database" (cache it as null forever) from "we got rate-limited"
 * (don't cache; the cap resets in an hour). The UI separates them too so
 * the user sees the right "why is this missing" message.
 */
type USDAFetchResult =
  | { kind: "hit"; food: FoodMacros }
  | { kind: "miss" } // 200 OK and none of the hits is the food
  | { kind: "rate-limited" } // 429 — cap reached
  | { kind: "error" }; // network / 500 / unexpected — transient

async function searchUSDA(query: string, signal?: AbortSignal): Promise<USDAFetchResult> {
  if (rateLimitedUntil > Date.now()) return { kind: "rate-limited" };
  // No proxy configured — a production build that didn't set
  // VITE_USDA_PROXY_URL. Fail soft: nutrition stays blank, recipes still
  // generate. resolveProxyUrl already logged the why at module load.
  if (!PROXY_URL) return { kind: "error" };

  // Hit the proxy, not USDA directly. The api_key is injected server-side
  // by usda-proxy; we just pass the search params it forwards.
  const url = new URL(PROXY_URL);
  url.searchParams.set("query", query);
  url.searchParams.set("pageSize", "25"); // the food is seldom the first hit: usdaPick.ts chooses
  url.searchParams.set("slim", "1"); // only the nutrients read here; a relay that does not know it sends them all
  url.searchParams.set("dataType", "Foundation,SR Legacy");
  let resp: Response;
  // Stamp the timestamp BEFORE the await so the count reflects "fetch
  // attempted" rather than "fetch returned". A user firing many
  // requests in a tight loop sees the counter climb live, which is
  // closer to what they care about than "successful responses".
  recentFetchTimestamps.push(Date.now());
  try {
    resp = await fetch(url.toString(), { signal });
  } catch {
    return { kind: "error" };
  }
  // Learn the proxy's key tier from its headers (present on every proxy
  // response, including errors). This is what flips the Info popover from
  // the pessimistic DEMO_KEY default to the real signup limit once we've
  // actually heard back. Missing headers leave the prior values untouched.
  const tierHeader = resp.headers.get("X-USDA-Tier");
  if (tierHeader) {
    usingDemoKey = tierHeader === "demo";
    tierKnown = true;
  }
  const limitHeader = resp.headers.get("X-USDA-Limit");
  if (limitHeader) {
    const parsedLimit = Number(limitHeader);
    if (Number.isFinite(parsedLimit) && parsedLimit > 0) usdaHourlyLimit = parsedLimit;
  }
  if (resp.status === 429) {
    rateLimitedUntil = Date.now() + 60 * 60 * 1000;
    return { kind: "rate-limited" };
  }
  if (!resp.ok) return { kind: "error" };
  // A 200 with a body that isn't JSON (a proxy error page, a truncated reply)
  // is one failed lookup, not a throw that sinks the whole recipe's estimate.
  let parsed: unknown;
  try {
    parsed = await resp.json();
  } catch {
    return { kind: "error" };
  }
  if (!parsed || typeof parsed !== "object") return { kind: "error" };
  const foods = (parsed as { foods?: UsdaFood[] }).foods;
  const food = pickFood(query, Array.isArray(foods) ? foods : []);
  return food ? { kind: "hit", food } : { kind: "miss" };
}

/**
 * Resolve a search (`usdaQuery`) to its USDA macros. Cache-first; falls through to a
 * single live search. Caches successes + DB misses forever (the entry won't
 * appear by retrying); does NOT cache rate-limits or transient errors (those
 * are time-bound).
 */
async function resolveFood(
  name: string,
  signal?: AbortSignal,
): Promise<{ macros: FoodMacros | null; rateLimited: boolean }> {
  const key = name.toLowerCase().trim();
  if (!key) return { macros: null, rateLimited: false };
  const c = await loadCache();
  if (Object.prototype.hasOwnProperty.call(c.entries, key)) {
    return { macros: c.entries[key] ?? null, rateLimited: false };
  }
  const result = await searchUSDA(key, signal);
  switch (result.kind) {
    case "hit":
      c.entries[key] = result.food;
      await persistCache();
      return { macros: result.food, rateLimited: false };
    case "miss":
      c.entries[key] = null;
      await persistCache();
      return { macros: null, rateLimited: false };
    case "rate-limited":
      return { macros: null, rateLimited: true };
    case "error":
      return { macros: null, rateLimited: false };
  }
}

// ── Aggregation ────────────────────────────────────────────────────────

/**
 * Result of running the nutrition pipeline for one recipe.
 *
 * Two failure axes are deliberately separated:
 *   - `strip` null + rateLimited false → either zero ingredients parsed, or
 *     USDA genuinely had no match for any of them (permanent miss; will not
 *     improve on retry).
 *   - `strip` null + rateLimited true → cap on USDA lookups; the proxy's
 *     key has hit its hourly ceiling (30/hr if it's still on the shared
 *     DEMO_KEY, 1000/hr on a signup key). Resolves on its own in <1h, or
 *     when the operator sets the proxy's USDA_API_KEY secret.
 *   - `strip` non-null + rateLimited true → some ingredients hit USDA before
 *     the 429, others didn't. The strip is partial; the UI flags it
 *     "rough" and shows the rate-limit context separately so the user
 *     understands why it's incomplete.
 */
export interface NutritionResult {
  strip: NutritionStrip | null;
  /** True if any USDA lookup in this recipe hit a 429. Implies further
   *  ingredients (and likely the rest of this batch of recipes) won't be
   *  looked up — the session-wide short-circuit is now active. */
  rateLimited: boolean;
  /** Count of ingredients we couldn't look up because of the rate limit
   *  (not because they're missing from USDA). For the user message. */
  missedDueToRateLimit: number;
}

/**
 * Run the lookup pipeline for a recipe.
 */
export async function computeNutrition(
  recipe: Recipe,
  signal?: AbortSignal,
): Promise<NutritionResult> {
  const parsed = recipe.ingredients
    .map(parseIngredient)
    .filter((p): p is ParsedIngredient => p !== null && p.grams > 0);
  if (parsed.length === 0) {
    return { strip: null, rateLimited: false, missedDueToRateLimit: 0 };
  }

  // Bounded concurrency — DEMO_KEY rate limit is tight, and recipes are small
  // enough that 3-in-flight is plenty.
  const results: Array<{ p: ParsedIngredient; macros: FoodMacros | null; rateLimited: boolean }> = [];
  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < parsed.length) {
      const idx = cursor++;
      const p = parsed[idx]!;
      const { macros, rateLimited } = await resolveFood(usdaQuery(p.food, p.byVolume), signal);
      results.push({ p, macros, rateLimited });
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(SEARCH_CONCURRENCY, parsed.length) }, () => worker()),
  );

  let kcal = 0, protein = 0, fat = 0, carbs = 0;
  let matched = 0;
  let missedDueToRateLimit = 0;
  let anyRateLimited = false;
  for (const r of results) {
    if (r.macros) {
      const factor = gramsOf(r.p) / 100;
      kcal += r.macros.kcal * factor;
      protein += r.macros.protein * factor;
      fat += r.macros.fat * factor;
      carbs += r.macros.carbs * factor;
      matched += 1;
    } else if (r.rateLimited) {
      missedDueToRateLimit += 1;
      anyRateLimited = true;
    }
  }
  if (matched === 0) {
    return { strip: null, rateLimited: anyRateLimited, missedDueToRateLimit };
  }

  const servings = Math.max(1, recipe.servings);
  return {
    strip: {
      calories: Math.round(kcal / servings),
      protein: Math.round(protein / servings),
      fat: Math.round(fat / servings),
      carbs: Math.round(carbs / servings),
      matched,
      total: recipe.ingredients.filter((l) => !isTrace(l)).length,
      est: true,
    },
    rateLimited: anyRateLimited,
    missedDueToRateLimit,
  };
}

/** When session-wide short-circuit will reset, or null if not active. */
export function rateLimitResetsAt(): Date | null {
  if (rateLimitedUntil <= Date.now()) return null;
  return new Date(rateLimitedUntil);
}

/**
 * Render a strip as a short string. Caller picks where to display it.
 * Format: "~520 cal · 32g P · 18g F · 48g C per serving · est."
 */
export function formatStrip(s: NutritionStrip): string {
  // total === 0 means "we never measured coverage", not "coverage was bad".
  // The catalog list endpoint returns rows with ingredients forced to [], so
  // every catalog strip arrived as matched:0/total:0 and printed "rough" over
  // hand-curated database values. Absent evidence is not evidence of a problem.
  const flag = s.total === 0 ? "est." : s.matched / s.total >= 0.7 ? "est." : "rough";
  return `~${s.calories} cal · ${s.protein}g P · ${s.fat}g F · ${s.carbs}g C · per serving · ${flag}`;
}
