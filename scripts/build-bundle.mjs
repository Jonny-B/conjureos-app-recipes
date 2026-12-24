/**
 * build-bundle.mjs: build this app into the single store-ready HTML using
 * ConjureOS's real @bundle pipeline (esbuild + jspm importmap, via
 * @conjureos/pack), the EXACT path the App Store publish uses.
 *
 * `conj-pack dev` is an esbuild dev server with NO bridge emulation at all (no
 * injected shim: ai.complete, actions.*, auth.whoami, notify and the VFS are
 * absent locally -- ConjureOS #722). It also does NOT exercise this pipeline,
 * so bundle-time / runtime differences (loader-map gaps, encoding,
 * externalized deps, srcdoc execution) slip past it. This build is the gate:
 *
 *   npm run build          # must succeed; bundle() throws on a real error
 *   then optionally open dist/recipes.html and check the console
 *     (that proves it BUNDLES, not that it WORKS)
 *
 * Mirrors ConjureOS scripts/bundle-app.ts so local output matches CI output --
 * but only while this repo's @conjureos/pack stays on the 0.4.x line CI uses.
 * CI installs its own copy from ConjureOS scripts/; see CLAUDE.md.
 */
import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join, relative, sep, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@conjureos/pack/node";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const OUT = join(ROOT, "dist", "recipes.html");

const STRIP = new Set(["node_modules", "dist", ".git", ".github", ".vscode", ".cache", ".devserve"]);
const BINARY = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff", ".woff2", ".ttf", ".eot",
]);

function walk(root, dir, files) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const rel = relative(root, abs).split(sep).join("/");
    if (rel.split("/").some((s) => STRIP.has(s))) continue;
    if (name.endsWith(".conj")) continue;
    const st = statSync(abs);
    if (st.isDirectory()) {
      walk(root, abs, files);
      continue;
    }
    const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
    files[rel] = BINARY.has(ext)
      ? new Uint8Array(readFileSync(abs))
      : readFileSync(abs, "utf8");
  }
}

const files = {};
walk(ROOT, ROOT, files);
console.log(`[build] ${Object.keys(files).length} source files`);
const result = await bundle(files, { projectName: "Recipes" });
const said = result.warnings ?? [];
for (const w of said) {
  if (w.level === "error") console.error(`[build] error: ${w.text}`);
  else console.warn(`[build] warning: ${w.text}`);
}
// An error here means the page is broken (a script left out), and the publish
// stops on it (ConjureOS scripts/bundle-app.ts).
if (said.some((w) => w.level === "error")) {
  console.error("[build] FAILED: the bundler reported an error (see above).");
  process.exit(1);
}
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, result.html);
console.log(`[build] wrote ${OUT} (${(result.html.length / 1024 / 1024).toFixed(2)} MB)`);
