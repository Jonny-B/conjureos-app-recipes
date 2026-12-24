/**
 * The catalog's canonical ingredient names that lost the food (bug hunt D8 R2):
 * the list of fixes, and fix-catalog-tokens.mjs run against a stand-in for the
 * project. Plain tsx.
 */
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { FIXES, fixedTokens } from "./token-fixes.mjs";

let failures = 0;
const ok = (cond: boolean, what: string, got: unknown = ""): void => {
  if (cond) return;
  failures++;
  console.error(`  FAIL  ${what}`, got);
};

type Row = { id: string; title: string; source: string; provenance: string; ingredients: string[]; tokens: string[] };

for (const f of FIXES) {
  const words = f.tokens.flatMap((t: string) => t.split(" "));
  if (f.title !== "Cinnamon-Raisin Breakfast Mix") {
    ok(words.every((w: string) => f.line.toLowerCase().includes(w)), `every name is on the line it came from: ${f.title}`, f.tokens);
  }
}

// The NHLBI importer writes its own file's tokens, so the file has to be right too.
const { recipes } = JSON.parse(readFileSync(new URL("./nhlbi-recipes.json", import.meta.url), "utf8")) as { recipes: Row[] };
for (const f of FIXES.filter((x: { provenance: string }) => x.provenance === "nhlbi")) {
  const r = recipes.find((x) => x.title === f.title);
  ok(!!r && r.ingredients.includes(f.line) && fixedTokens(r, f) === r.tokens, `nhlbi-recipes.json names the food: ${f.title}`, r?.tokens);
}

const salad = ["3 carrots", "1/4 cup unsalted, dry-roasted peanuts (chopped)"];
const rows: Row[] = [
  { id: "1", title: "Garden Orchard Salad", source: "catalog", provenance: "usda-myplate", ingredients: salad, tokens: ["carrots", "unsalted"] },
  { id: "2", title: "Garden Orchard Salad", source: "user", provenance: "user", ingredients: salad, tokens: ["carrots", "unsalted"] },
  { id: "3", title: "Fish Veronique", source: "catalog", provenance: "nhlbi", ingredients: ["1 pound white fish", "3/4 cup low-fat (1 percent) or fat-free milk", "2 tablespoons flour"], tokens: ["white fish", "flour"] },
  { id: "4", title: "Lentil Soup", source: "catalog", provenance: "usda-myplate", ingredients: ["2 red onions"], tokens: ["red"] },
];
const writes: string[] = [];
const server = createServer((req, res) => {
  const q = new URL(req.url!, "http://x").searchParams;
  const hit = rows.filter((r) => ["id", "title", "source", "provenance"].every((k) => !q.has(k) || q.get(k) === `eq.${r[k as keyof Row]}`));
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    if (req.method === "PATCH") {
      for (const r of hit) Object.assign(r, JSON.parse(body));
      writes.push(...hit.map((r) => r.id));
    }
    res.end(JSON.stringify(hit));
  });
});

const run = (...args: string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    const { port } = server.address() as { port: number };
    const env = { ...process.env, SUPABASE_URL: `http://127.0.0.1:${port}`, SUPABASE_SERVICE_ROLE_KEY: "test" };
    const script = fileURLToPath(new URL("./fix-catalog-tokens.mjs", import.meta.url));
    execFile(process.execPath, [script, ...args], { env }, (e, out, err) => (e ? reject(new Error(err)) : resolve(out)));
  });

async function main(): Promise<void> {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const dry = await run("--dry-run");
  ok(writes.length === 0 && /Would change 2,/.test(dry), "a dry run writes nothing", dry);
  await run();
  ok(rows[0]!.tokens.join() === "carrots,peanuts", "the peanuts are named", rows[0]);
  ok(rows[2]!.tokens.join() === "white fish,milk,flour", "a line that had no name gets one, in its place", rows[2]);
  ok(rows[1]!.tokens.join() === "carrots,unsalted", "a person's own recipe is not touched", rows[1]);
  ok(rows[3]!.tokens.join() === "red", "nor a recipe that no longer has the line", rows[3]);
  const again = await run();
  ok(writes.length === 2 && /Changed 0, already right 2,/.test(again), "a second run changes nothing", again);
  server.close();
  if (failures) process.exit(1);
  console.log("token-fixes.test: ok");
}
void main();
