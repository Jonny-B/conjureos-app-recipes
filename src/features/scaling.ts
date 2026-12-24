/**
 * Recipe scaling — proportional rescaling of ingredient quantities and
 * nutrition by a factor, driven by the servings stepper on a recipe card:
 * factor = newServings / originalServings.
 *
 * THE OTHER HALF OF THIS FILE IS GONE. It carried "scale to my ingredients"
 * and the coverage engine behind it — availability matching, ingredient-name
 * normalisation, have/short/missing counts, roughly five hundred lines that
 * answered "do I have enough of this?". That is Conjure Pantry's question
 * now, and it went there with the pantry rather than being left here with no
 * caller. If a recipe screen ever wants to ask it again, the answer is to ASK
 * PANTRY through the action bridge, not to grow a second copy of the matcher.
 *
 * The numeric parsing is conceptually shared with nutrition.ts's per-100g
 * pipeline but kept separate, so this module stays focused on the literal-text
 * scaling the UI shows (we want "1 egg", not "50g of eggs", after halving).
 */

import type { Recipe, NutritionStrip } from "../types";

// ── Quantity parsing for display ──────────────────────────────────────

/**
 * This SOURCE is ASCII-only (see nutrition.ts): fraction characters written
 * as literals corrupted in some ZIP-import pipelines, producing iframe-fatal
 * "Invalid regular expression" errors. People do write them, so they are
 * matched by escape and turned into "1/2" before anything is parsed.
 */
const FRACTION_SIGN = "[\\u00BC-\\u00BE\\u2150-\\u215E]";
/** "2", "1.5", "1/2" or "1 1/2". */
const AMOUNT = "\\d+\\s+\\d+\\/\\d+|\\d+(?:\\.\\d+)?(?:\\/\\d+)?";
const RANGE_MARK = "\\s*(?:-|\\u2013|\\u2014|to|or)\\s*";
/** Every way an amount is written, "1,000 g" and the decimal comma of "1,5 kg". */
const WRITTEN = `(?:\\d+-\\d+\\/\\d+|\\d*\\s*${FRACTION_SIGN}|\\d{1,3}(?:,\\d{3})+(?![\\d,])|\\d+,\\d{1,2}(?![\\d,])|${AMOUNT})`;
const LEADING = new RegExp(`^\\s*${WRITTEN}(?:${RANGE_MARK}${WRITTEN})?`);
const FRACTION_SIGNS = new RegExp(`\\s*${FRACTION_SIGN}`, "g");

/**
 * The amount a line starts with, written one way instead of several: a
 * fraction sign becomes "1/2", "1-1/2" becomes "1 1/2", "1,000 g" loses its
 * comma, "1,5 kg" becomes "1.5 kg", ".5 kg" "0.5 kg", and "400g" is parted from
 * its unit.
 * Everything after it stays as the person wrote it.
 */
function plainAmount(raw: string): string {
  const line = raw.replace(/(\d)\u2044(?=\d)/g, "$1/").replace(/^(\s*)\.(?=\d)/, "$10.");
  const lead = line.match(LEADING)?.[0];
  if (lead === undefined) return line;
  const rest = line.slice(lead.length);
  const glued = rest.match(/^[a-z]+/i)?.[0].toLowerCase();
  const amount = lead
    .replace(FRACTION_SIGNS, (c) => ` ${c.trim().normalize("NFKD").replace("\u2044", "/")}`)
    .replace(/(^|[^\d/.])(\d+)-(\d+)\/(\d+)/g, (all, before, whole, num, den) =>
      Number(num) < Number(den) ? `${before}${whole} ${num}/${den}` : all,
    )
    .replace(/,(\d{1,2})(?!\d)/g, ".$1")
    .replace(/,/g, "");
  return `${amount}${glued && KNOWN_UNITS.has(glued) ? " " : ""}${rest}`;
}

interface DisplayQuantity {
  /** Numeric coefficient, or null if the line carries no quantity. */
  count: number | null;
  /** Unit token as-written (e.g. "tbsp", "cup", "g"), or null if no unit. */
  unit: string | null;
  /** The rest of the line — the food name + any modifiers. */
  rest: string;
}

export const KNOWN_UNITS: ReadonlySet<string> = new Set([
  "g", "gr", "gm", "gms", "gram", "grams", "gramme", "grammes",
  "kg", "kgs", "kilogram", "kilograms", "kilogramme", "kilogrammes", "kilo", "kilos",
  "mg", "milligram", "milligrams",
  "oz", "ounce", "ounces",
  "lb", "lbs", "pound", "pounds",
  "ml", "mls", "milliliter", "milliliters", "millilitre", "millilitres",
  "cl", "centiliter", "centiliters", "centilitre", "centilitres",
  "dl", "deciliter", "deciliters", "decilitre", "decilitres",
  "l", "liter", "liters", "litre", "litres",
  "tsp", "teaspoon", "teaspoons",
  "tbsp", "tbs", "tablespoon", "tablespoons",
  "cup", "cups", "c",
  "pint", "pints", "pt",
  "quart", "quarts", "qt",
  "gallon", "gallons", "gal",
]);

/** How many of a smaller unit make one of the bigger, for "1 lb. 4 oz.": the pairs people write together. */
const SUBUNITS: Record<string, Record<string, number>> = {
  lb: { oz: 16 },
  pound: { oz: 16, ounce: 16 },
  kg: { g: 1000 },
  l: { ml: 1000 },
  cup: { tbsp: 16, tablespoon: 16, tsp: 48, teaspoon: 48 },
  tbsp: { tsp: 3 },
  tablespoon: { tsp: 3, teaspoon: 3 },
};
const unitKey = (u: string | null): string => (u ?? "").toLowerCase().replace(/s$/, "");

/**
 * Parse a recipe ingredient line into its scalable parts. Free-form lines
 * without a numeric quantity (e.g. "salt and pepper", "a handful of basil")
 * return count: null — the caller should leave those unchanged when scaling.
 */
export function parseDisplayQuantity(raw: string): DisplayQuantity {
  const line = plainAmount(raw);
  const tokens = line.trim().split(/\s+/);
  if (tokens.length === 0) return { count: null, unit: null, rest: line };

  // The leading quantity: "2", "1.5", "1/2", or a whole number followed by a
  // proper fraction, "1 1/2". Nothing more: summing every leading number read
  // "1 14 oz can tomatoes" as 15 and scaled the can size with it.
  let i = 0;
  let count: number | null = null;
  const first = tokens[0] ? parseNumericToken(tokens[0]) : null;
  if (first !== null) {
    count = first;
    i = 1;
    // "1 1/2", and "1 and 1/2" the way people also write it.
    const withAnd = tokens[1]?.toLowerCase() === "and";
    const second = tokens[withAnd ? 2 : 1];
    if (/^\d+$/.test(tokens[0]!) && second && /^\d+\/\d+$/.test(second)) {
      const frac = parseNumericToken(second);
      if (frac !== null && frac < 1) {
        count += frac;
        i = withAnd ? 3 : 2;
      }
    }
  }

  if (count === null) {
    return { count: null, unit: null, rest: line.trim() };
  }

  // Unit detection: next token, possibly two for "fl oz". Case-insensitive.
  let unit: string | null = null;
  let restTokens = tokens.slice(i);
  if (restTokens.length > 0) {
    const t0 = restTokens[0]!.replace(/\.$/, "");
    const t0Lower = t0.toLowerCase();
    if (
      t0Lower === "fl" &&
      restTokens[1] &&
      restTokens[1].replace(/\.$/, "").toLowerCase().replace(/s$/, "") === "oz"
    ) {
      unit = "fl oz";
      restTokens = restTokens.slice(2);
    } else if (KNOWN_UNITS.has(t0Lower) || KNOWN_UNITS.has(t0Lower.replace(/s$/, ""))) {
      unit = t0;
      restTokens = restTokens.slice(1);
    }
  }

  return { count, unit, rest: restTokens.join(" ").trim() };
}

function parseNumericToken(token: string): number | null {
  if (/^\d+$/.test(token)) return Number(token);
  if (/^\d+\.\d+$/.test(token)) return Number(token);
  const m = token.match(/^(\d+)\/(\d+)$/);
  if (m) {
    const num = Number(m[1]);
    const den = Number(m[2]);
    if (den !== 0) return num / den;
  }
  return null;
}

const RANGE = new RegExp(`^\\s*(${AMOUNT})${RANGE_MARK}(${AMOUNT})\\b\\s*(.*)$`);

function parseAmount(text: string): number | null {
  const parts = text.split(/\s+/).map(parseNumericToken);
  return parts.some((n) => n === null) ? null : parts.reduce<number>((sum, n) => sum + n!, 0);
}

/**
 * The line with the amount it starts with as one plain number, for sums rather
 * than for show: "1 1/2 cups" is "1.5 cups", "2-3 carrots" (or "2 or 3") is
 * "2.5 carrots", "1,5 kg" is "1.5 kg". A line with no amount comes back as it was.
 */
export function withPlainNumber(raw: string): string {
  const line = plainAmount(raw.trim()).trim();
  const range = line.match(RANGE);
  const lo = range && parseAmount(range[1]!);
  const hi = range && parseAmount(range[2]!);
  const whole = range && lo && hi && hi > lo
    ? { count: (lo + hi) / 2, rest: range[3]! }
    : (() => {
        const m = line.match(new RegExp(`^(\\d+\\s+and\\s+\\d+\\/\\d+|${AMOUNT})(?![\\d/]|\\.(?:\\s|$))`));
        const count = m && parseAmount(m[0].replace(/\s+and\s+/, " "));
        return m && count ? { count, rest: line.slice(m[0].length) } : null;
      })();
  if (!whole) return line;
  // "3-pound" is 3 pounds; "15-ounce" of a can keeps its hyphen, which says it is a size.
  const rest = /^[\s-]/.test(whole.rest) || !whole.rest ? whole.rest : ` ${whole.rest}`;
  return `${Math.round(whole.count * 1000) / 1000}${rest}`;
}

/** What follows a first amount in `unit` when it is the rest of the same amount: "4 oz. beef" after "1 lb.", "plus 2 tbsp flour" after "1 cup". */
export function secondAmount(unit: string, rest: string): DisplayQuantity | null {
  const joined = rest.replace(/^(?:\+|plus|and)\s+(?=\d)/, "");
  const second = parseDisplayQuantity(joined);
  if (second.count === null || !second.unit) return null;
  return joined !== rest || SUBUNITS[unitKey(unit)]?.[unitKey(second.unit)] ? second : null;
}

// ── Scaled-line formatting ────────────────────────────────────────────

/**
 * Format a numeric quantity back to a readable string. Picks fractions
 * over decimals for the common cookbook values (halves, thirds, quarters,
 * eighths) so "1.5 cups" reads as "1 1/2 cups" not "1.5 cups".
 */
/**
 * The smallest amount this formatter can render as a fraction. Anything
 * positive below it has no honest numeric form here — see `scaleLine`, which
 * words it instead of printing a number that means "none".
 */
export const SMALLEST_RENDERABLE = 1 / 16;

export function formatScaledNumber(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  // Round to the nearest 1/8 to surface clean fractions, but only when
  // the result is within 1% of the rounded value (otherwise show decimal).
  const candidates: Array<[number, string]> = [
    [1 / 8, "1/8"], [1 / 4, "1/4"], [1 / 3, "1/3"],
    [1 / 2, "1/2"], [2 / 3, "2/3"], [3 / 4, "3/4"],
  ];
  const whole = Math.floor(n);
  const frac = n - whole;
  for (const [v, label] of candidates) {
    if (Math.abs(frac - v) < 0.04) {
      if (whole === 0) return label;
      return `${whole} ${label}`;
    }
  }
  if (Math.abs(frac) < 0.02) return `${whole}`;
  if (Math.abs(n - SMALLEST_RENDERABLE) < 0.005) return "1/16";
  // Fall back to short decimal. Trim trailing zero so "0.50" → "0.5".
  return n.toFixed(2).replace(/\.?0+$/, "");
}

/**
 * Scale a single ingredient line by a numeric factor. If the line has
 * no parseable quantity ("salt and pepper"), it passes through unchanged.
 */
export function scaleLine(raw: string, factor: number): string {
  if (factor === 1 || !Number.isFinite(factor) || factor <= 0) return raw;
  const line = plainAmount(raw);
  // "1,000 g" comes back as "2,000 g", the way it was written.
  const grouped = /\d,\d{3}/.test(raw.match(LEADING)?.[0] ?? "");
  const amount = (n: number): string => {
    const text = formatScaledNumber(n);
    return grouped ? text.replace(/^\d+/, (w) => w.replace(/\B(?=(?:\d{3})+$)/g, ",")) : text;
  };
  // A range, "2-3 cups" or "2 to 3 cups": both ends scale. It used to parse as
  // no quantity at all and pass through unscaled.
  const range = line.match(RANGE);
  if (range) {
    const lo = parseAmount(range[1]!);
    const hi = parseAmount(range[2]!);
    if (lo !== null && hi !== null && hi > lo) {
      const tail = range[3]!.trim();
      return `${amount(lo * factor)}-${amount(hi * factor)}${tail ? ` ${tail}` : ""}`;
    }
  }
  // A compound amount, "1 cup + 2 tbsp flour" or "1 cup plus 2 tbsp": the
  // second amount scales too, or the proportions come out wrong.
  const compound = line.match(/^(.*?\S)\s+(\+|plus|and)\s+(\d.*)$/);
  if (compound && parseDisplayQuantity(compound[1]!).count !== null && parseDisplayQuantity(compound[1]!).unit) {
    const tail = compound[3]!;
    const tq = parseDisplayQuantity(tail);
    if (tq.count !== null && tq.unit) {
      return `${scaleLine(compound[1]!, factor)} ${compound[2]} ${scaleLine(tail, factor)}`;
    }
  }
  const parsed = parseDisplayQuantity(line);
  if (parsed.count === null) return raw;
  const scaled = parsed.count * factor;
  // "1 lb. 4 oz. beef" is one amount in two units, so both scale. When the
  // bigger one gets too small to say, it is carried into the smaller.
  const second = parseDisplayQuantity(parsed.rest);
  const per = second.count !== null ? SUBUNITS[unitKey(parsed.unit)]?.[unitKey(second.unit)] : undefined;
  if (per) {
    if (scaled >= SMALLEST_RENDERABLE) return `${amount(scaled)} ${parsed.unit} ${scaleLine(parsed.rest, factor)}`;
    const together = parsed.count * per + second.count!;
    return scaleLine(`${together} ${second.unit} ${second.rest}`.trim(), factor);
  }
  // A REQUIRED ingredient must never scale down to the word "0".
  //
  // formatScaledNumber falls through to `${Math.floor(n)}` once the fraction
  // is under 0.02, and to a "0.00"-trimmed decimal below that — so scaling a
  // 40-serving recipe to 1 turned "1 tsp baking powder" into "0 tsp baking
  // powder". The guided cook renders that as a step, and a cook following it
  // adds no leavening at all. Reachable from the stepper mid-cook and from
  // scale-to-my-ingredients, and the wrong line is what gets saved.
  //
  // "less than 1/16" is the honest statement: too little to measure, not zero.
  // Left as a phrase rather than a number so no downstream parser mistakes it
  // for an amount.
  if (scaled > 0 && scaled < SMALLEST_RENDERABLE) {
    // The unit is dropped, not kept: at this size it carries no information
    // ("a trace of tsp baking powder" is not a sentence), and the ingredient
    // name alone is what the cook needs to see on the line.
    const what = parsed.rest || parsed.unit;
    return what ? `a trace of ${what}` : raw;
  }
  const parts: string[] = [amount(scaled)];
  if (parsed.unit) parts.push(parsed.unit);
  if (parsed.rest) parts.push(parsed.rest);
  return parts.join(" ");
}

// ── Scale a whole recipe ──────────────────────────────────────────────

/**
 * Apply a scaling factor to a recipe — ingredients, servings, and nutrition.
 * Returns a new Recipe; the original is not mutated. cookTime is NOT scaled
 * because cooking time doesn't change linearly with quantity (a 2× batch of
 * stew doesn't take 2× as long).
 */
export function scaleRecipe(recipe: Recipe, factor: number): Recipe {
  if (factor === 1 || !Number.isFinite(factor) || factor <= 0) return recipe;
  const servings = Math.max(1, Math.round(recipe.servings * factor));
  const ingredients = recipe.ingredients.map((line) => scaleLine(line, factor));
  // Nutrition is per-serving, and per-serving composition IS invariant under
  // scaling — but only while the yield scales exactly. It doesn't: servings is
  // rounded to an integer above, so the food is divided among a different
  // number of plates than the factor implies, and the leftover lands in each
  // serving.
  //
  //   4 servings at 600 cal, factor 0.3 -> 1.2 servings rounds to 1 plate,
  //   which now holds 4 x 0.3 x 600 = 720 cal, not 600.
  //
  // Reachable from "scale to my ingredients" (RecipesScreen) and the guided
  // cook's scale-to-pantry, both of which set arbitrary fractional factors —
  // and the wrong value was then PERSISTED to the user's library on save.
  // Correct for the rounding: the batch total is invariant, the per-plate share
  // is not.
  const exactServings = recipe.servings * factor;
  const rounding = exactServings > 0 ? exactServings / servings : 1;
  return {
    ...recipe,
    servings,
    ingredients,
    ...(recipe.nutrition && rounding !== 1
      ? { nutrition: scaleStripPerServing(recipe.nutrition, rounding) }
      : {}),
  };
}

/**
 * The same food, said to make a different number: the amounts stay and the
 * macros are divided again.
 */
export function withServings(recipe: Recipe, servings: number): Recipe {
  const was = Math.max(1, recipe.servings);
  return {
    ...recipe,
    servings,
    ...(recipe.nutrition ? { nutrition: scaleStripPerServing(recipe.nutrition, was / servings) } : {}),
  };
}

/** Re-divide per-serving macros after the yield was rounded to whole plates. */
function scaleStripPerServing(n: NutritionStrip, k: number): NutritionStrip {
  return {
    ...n,
    calories: Math.round(n.calories * k),
    protein: Math.round(n.protein * k),
    fat: Math.round(n.fat * k),
    carbs: Math.round(n.carbs * k),
  };
}
