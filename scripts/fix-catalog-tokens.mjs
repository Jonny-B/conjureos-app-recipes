/**
 * fix-catalog-tokens.mjs: put the food back into the catalog's canonical
 * ingredient names that lost it ("unsalted" for unsalted peanuts), which hid
 * allergens from Conjure Pantry and other apps (bug hunt D8 R2).
 *
 * Changes exactly the recipes scripts/token-fixes.mjs lists, only their
 * `tokens`, and only catalog rows (`source = 'catalog'`, by provenance and
 * title, and only while the recipe still has the ingredient line the fix is
 * for). Never touches a person's recipe. Idempotent: a second run changes 0.
 *
 *   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
 *     node scripts/fix-catalog-tokens.mjs --dry-run
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/fix-catalog-tokens.mjs
 *
 * The service-role key comes from the environment; never commit it or paste it
 * anywhere. Run once per project.
 */
import { FIXES, fixedTokens } from "./token-fixes.mjs";

const DRY = process.argv.includes("--dry-run");
const URL_BASE = (process.env.SUPABASE_URL || "").replace(/\/+$/, "");
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
if (!URL_BASE || !KEY) {
  console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (see the header of this file).");
  process.exit(1);
}

async function rest(query, init = {}) {
  const res = await fetch(`${URL_BASE}/rest/v1/recipes?${query}`, {
    ...init,
    headers: { Authorization: `Bearer ${KEY}`, apikey: KEY, "Content-Type": "application/json", Prefer: "return=representation" },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method || "GET"} recipes ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

const recipes = new Map();
for (const f of FIXES) {
  const key = `${f.provenance}|${f.title}`;
  recipes.set(key, [...(recipes.get(key) ?? []), f]);
}
console.log(`${recipes.size} catalog recipes to check in ${URL_BASE}${DRY ? " (dry run)" : ""}`);

let changed = 0;
let right = 0;
let notFound = 0;
for (const fixes of recipes.values()) {
  const { provenance, title } = fixes[0];
  const where = `source=eq.catalog&provenance=eq.${provenance}`;
  const rows = await rest(`select=id,ingredients,tokens&${where}&title=eq.${encodeURIComponent(title)}`);
  const row = rows.find((r) => fixes.every((f) => r.ingredients.includes(f.line)));
  if (!row) {
    console.log(`  not found, left alone: ${title}`);
    notFound++;
    continue;
  }
  const before = row.tokens ?? [];
  const tokens = fixes.reduce((t, f) => fixedTokens({ ingredients: row.ingredients, tokens: t }, f), before);
  if (tokens === before) {
    right++;
    continue;
  }
  const gone = before.filter((t) => !tokens.includes(t));
  console.log(`  ${title}: ${gone.map((t) => `"${t}"`).join(", ") || "(nothing)"} -> ${tokens.filter((t) => !before.includes(t)).map((t) => `"${t}"`).join(", ")}`);
  if (!DRY) await rest(`${where}&id=eq.${row.id}`, { method: "PATCH", body: JSON.stringify({ tokens }) });
  changed++;
}
console.log(`${DRY ? "Would change" : "Changed"} ${changed}, already right ${right}, not found ${notFound}.`);
