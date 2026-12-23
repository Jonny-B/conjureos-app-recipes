/**
 * Every `capable` or `epic` AI call leaves room to think (bug hunt D8 R5), as
 * Conjure Health and Conjure Fitness hold theirs. Reads each `complete({ ... })`
 * in the source, so a new call cannot ship sized for its answer alone. Plain tsx.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CAPABLE_MIN_MAX_TOKENS } from "../src/bridge/ai";

const SRC = fileURLToPath(new URL("../src", import.meta.url));
const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));

/** The object literal passed to each `complete(` call, braces balanced. */
function requests(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\bcomplete\(\s*\{/g)) {
    const start = m.index! + m[0].length - 1;
    let depth = 0;
    for (let i = start; i < text.length; i++) {
      if (text[i] === "{") depth++;
      else if (text[i] === "}" && --depth === 0) {
        out.push(text.slice(start, i + 1));
        break;
      }
    }
  }
  return out;
}

const calls: string[] = [];
const short: string[] = [];
for (const f of files) {
  for (const req of requests(readFileSync(join(SRC, f), "utf8"))) {
    if (!/\btier:\s*["'](capable|epic)["']/.test(req)) continue;
    calls.push(f);
    // A plain number only: a cap worked out at run time cannot be checked here.
    const cap = /\bmaxTokens:\s*([\d_]+)\s*,/.exec(req)?.[1];
    if (!cap || Number(cap.replace(/_/g, "")) < CAPABLE_MIN_MAX_TOKENS) short.push(`${f}: ${/\bmaxTokens:[^\n]*/.exec(req)?.[0] ?? "no maxTokens"}`);
  }
}

if (!(CAPABLE_MIN_MAX_TOKENS >= 3000)) short.push(`CAPABLE_MIN_MAX_TOKENS is ${CAPABLE_MIN_MAX_TOKENS}`);
// Write it, tidy it, snap it, describe a dish, ask the chef.
if (calls.length !== 5) short.push(`expected 5 capable calls to guard, found ${calls.length}: ${calls.join(", ")}`);
if (short.length) {
  console.error("FAIL capable calls without room to think:\n  " + short.join("\n  "));
  process.exit(1);
}
console.log("ai-caps.test: ok");
