/**
 * Opens the store build (dist/recipes.html) in Chromium against a pretend
 * ConjureOS and a pretend recipes-db, so a test can press the real buttons.
 * Used by screens.browser.test.ts. Nothing here reaches the network: React
 * comes from node_modules under the CDN addresses the build imports it from.
 *
 * Playwright is not a dependency of this repo, so a test that gets null from
 * `launch()` says SKIP and passes. Where it is installed globally:
 *   NODE_PATH=$(npm root -g) npm run test:browser
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { build } from "esbuild-wasm";
import { TERMS_VERSION } from "../src/features/terms";

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const HTML = `${ROOT}dist/recipes.html`;

/** Playwright's types are not installed here either. */
type Any = any;

export async function launch(): Promise<Any | null> {
  if (!existsSync(HTML)) {
    console.error("dist/recipes.html is missing: run npm run build first.");
    process.exit(1);
  }
  let chromium: Any;
  try {
    ({ chromium } = require("playwright"));
  } catch {
    console.log("SKIP: playwright is not installed");
    return null;
  }
  return chromium.launch().catch((e: unknown) => {
    console.log(`SKIP: no Chromium to launch (${String(e).split("\n")[0]})`);
    return null;
  });
}

// ── React, one copy, under the CDN's addresses ─────────────────────────────

const CDN = "https://ga.jspm.io/";
const SHARED = `${CDN}shared-react.js`;
let modules: Record<string, string> | null = null;
async function cdnModules(): Promise<Record<string, string>> {
  if (modules) return modules;
  const shared = await build({
    stdin: {
      contents: `import * as React from "react"; import * as Dom from "react-dom";
        import * as Client from "react-dom/client"; import * as Jsx from "react/jsx-runtime";
        export default { React, Dom, Client, Jsx };`,
      resolveDir: ROOT,
    },
    bundle: true,
    format: "esm",
    write: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const part = (name: string, pkg: string) =>
    `import D from "${SHARED}"; const m = D.${name}; export default m.default ?? m;\n` +
    Object.keys(require(pkg))
      .filter((k) => /^[A-Za-z_$][\w$]*$/.test(k))
      .map((k) => `export const ${k} = m.${k};`)
      .join("\n");
  modules = {
    [SHARED]: shared.outputFiles[0]!.text,
    [`${CDN}npm:react@18.3.1/index.js`]: part("React", "react"),
    [`${CDN}npm:react@18.3.1/jsx-runtime.js`]: part("Jsx", "react/jsx-runtime"),
    [`${CDN}npm:react-dom@18.3.1/index.js`]: part("Dom", "react-dom"),
    [`${CDN}npm:react-dom@18.3.1/client.js`]: part("Client", "react-dom/client"),
  };
  return modules;
}

// ── the pretend server ─────────────────────────────────────────────────────

export const API = "https://recipes.test/functions/v1/recipes-db";
const IMAGES = "https://recipes.test/storage/v1/object/public/recipe-images/";
export const ME = "me";

export interface Row {
  id: string;
  title: string;
  ingredients: string[];
  instructions: string[];
  category: string;
  servings: number;
  imageUrl: string | null;
  imageOriginal: string | null;
  owner: string;
  [k: string]: unknown;
}

const isAi = (url: string | null) => !!url && /\/ai-[^/]+$/.test(url);
const refusal = (status: number, error: string) => new Error(`Remote action failed (HTTP ${status}): {"error":"${error}"}`);

/** What recipes-db refuses for a recipe kept for a report; favourites and cooking it still go through. */
const CHANGES = ["update", "chefUpsert", "delete", "adminDeleteRecipe", "adminSetRecipeImage", "adminRemoveRecipeImage"];

/** What ConjureOS says itself, before anything is sent: its sentence and its code. */
export const kernelError = (code: string, message: string) => Object.assign(new Error(message), { code });

/** Keeps the rules recipes-db keeps about whose photo is held and which are deleted. */
export class FakeServer {
  rows: Row[] = [];
  /** Every picture still in storage. */
  images = new Set<string>();
  /** What the app asked for, in order. */
  log: { action: string; params: Any }[] = [];
  aiCalls: string[] = [];
  /** The last request for text. */
  asked: { system?: string } = {};
  terms: string | null = TERMS_VERSION;
  role = "user";
  room = true;
  /** Ids of recipes kept for a report. */
  held = new Set<string>();
  /** Whether imageRoom looks at the recipe it is asked for; the first recipes-db with holds does not. */
  roomKnowsHeld = true;
  /** Accounts that have opened Recipes, newest first; test accounts are left out of what an admin sees. */
  users: { userId: string; test?: boolean }[] = [];
  signedIn = true;
  /** ConjureOS's own answer to every action, when it lets none of them out. */
  refused: Error | null = null;
  /** Actions that fail, by name, with the error to throw. */
  failing = new Map<string, Error>();
  /** The AI waits for this before it answers. */
  aiGate: Promise<void> = Promise.resolve();
  aiAnswer: unknown = {};
  private n = 0;

  row(over: Partial<Row> & { title: string }): Row {
    const row: Row = {
      id: `r${++this.n}`, ingredients: ["2 cups flour"], instructions: ["Mix it."], category: "Dinner", servings: 4,
      imageUrl: null, imageOriginal: null, owner: ME, difficulty: "easy", cookTime: 20, summary: null, blog: null, tokens: ["flour"],
      tags: [], nutrition: null, chefFeatured: false, favorite: false, sourceUrl: null, visibility: "private", shareToken: "t",
      madeCount: 0, lastMadeAt: null, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", ...over,
    };
    for (const u of [row.imageUrl, row.imageOriginal]) if (u) this.images.add(u);
    this.rows.push(row);
    return row;
  }
  photo(name: string): string {
    const url = `${IMAGES}${ME}/${name}`;
    this.images.add(url);
    return url;
  }
  private api(r: Row) {
    const mine = r.owner === ME;
    return { ...r, mine, imageAi: isAi(r.imageUrl), imageCredit: null, imageOriginal: mine ? r.imageOriginal : undefined };
  }
  /** Also what a second device does. `was` is the photo a removal means to take off. */
  setPhoto(r: Row, next: string | null, claimed: string | null = null, was?: string) {
    const current = r.imageUrl;
    const held = r.imageOriginal;
    const gone = (u: string | null) => !!u && u !== current && u !== held && !this.images.has(u);
    if ((next === current && !claimed) || gone(next)) return;
    if (!next && current && was !== undefined && was !== current) return;
    if (gone(claimed)) claimed = null;
    const original = next && next !== held && isAi(next) ? claimed ?? held ?? (isAi(current) ? null : current) : null;
    r.imageUrl = next;
    r.imageOriginal = original;
    for (const u of [current, held]) if (u && u !== next && u !== original) this.images.delete(u);
  }

  async invoke(name: string, params: Any): Promise<unknown> {
    if (name !== "recipesDb") throw new Error(`no such action ${name}`);
    const action = String(params.action);
    this.log.push({ action, params });
    const bad = this.refused ?? this.failing.get(action);
    if (bad) throw bad;
    const gated = ["add", "update", "chefUpsert", "uploadImage"];
    if (gated.includes(action) && !this.terms) throw refusal(403, "terms_required");
    if (this.held.has(params.id) && (CHANGES.includes(action) || (action === "imageRoom" && this.roomKnowsHeld))) {
      throw refusal(409, this.rows.find((r) => r.id === params.id)!.owner === ME ? "recipe_locked" : "recipe_held");
    }
    const one = () => {
      const r = this.rows.find((x) => x.id === params.id && x.owner === ME);
      if (!r) throw refusal(404, "not_found_or_not_owner");
      return r;
    };
    const put = (r: Row) => {
      const { imageUrl, imageOriginal, imageWas, ...rest } = params.recipe;
      Object.assign(r, rest);
      if (imageUrl !== undefined) this.setPhoto(r, imageUrl || null, imageOriginal ?? null, imageWas);
      return { recipe: this.api(r) };
    };
    switch (action) {
      case "myRole":
        return { role: this.role, email: "me@test", banned: false, termsVersion: this.terms };
      case "acceptTerms":
        this.terms = params.version;
        return { accepted: true };
      case "list":
        return { recipes: this.rows.filter((r) => r.owner === ME && !r.chefFeatured).map((r) => this.api(r)) };
      case "chefFeed":
        return { recipes: this.rows.filter((r) => r.chefFeatured).map((r) => this.api(r)) };
      case "add":
        return put(this.row({ title: params.recipe.title }));
      case "chefUpsert":
        return put(params.id ? one() : this.row({ title: params.recipe.title, chefFeatured: true }));
      case "update":
        return put(one());
      case "imageRoom":
        return { room: this.room };
      case "uploadImage":
        return { url: this.photo(`${params.ai ? "ai-" : ""}${++this.n}.jpg`) };
      case "adminListUsers": {
        const page = this.users.slice(params.offset, params.offset + params.limit);
        const users = page.filter((u) => !u.test).map((u) => ({
          ...u, email: `${u.userId}@test`, displayName: `Person ${u.userId}`, role: "user", createdAt: "2026-12-01", lastSeenAt: "2026-12-01",
        }));
        const total = this.users.length - (page.length - users.length);
        return { users, total, nextOffset: page.length < params.limit ? null : params.offset + page.length };
      }
      case "adminListRecipes": {
        const rows = this.rows.filter((r) => r.owner !== "catalog");
        return { recipes: rows.map((r) => ({ ...this.api(r), imageOriginal: r.imageOriginal, creatorId: r.owner, creatorEmail: "someone@test" })), total: rows.length };
      }
      case "adminSetRecipeImage": {
        const r = this.rows.find((x) => x.id === params.id)!;
        this.setPhoto(r, params.url, null);
        return { recipe: { ...this.api(r), imageOriginal: r.imageOriginal } };
      }
      case "adminRemoveRecipeImage": {
        const r = this.rows.find((x) => x.id === params.id)!;
        this.setPhoto(r, null, null, params.imageWas);
        return { recipe: { ...this.api(r), imageOriginal: r.imageOriginal } };
      }
      case "delete":
      case "adminDeleteRecipe":
        this.rows = this.rows.filter((r) => r.id !== params.id);
        return { deleted: true };
      case "setFavorite":
        return { recipe: this.api(Object.assign(one(), { favorite: params.favorite })) };
      case "adminPurgeUserContent":
        return { recipesDeleted: 0, imagesRemoved: 4, imagesKept: 2, ...(this.held.size ? { recipesHeld: this.held.size } : {}) };
      case "markCooked":
        return { recipe: this.api(Object.assign(one(), { madeCount: one().madeCount as number + 1, lastMadeAt: "2026-12-02T00:00:00Z" })) };
      case "listBlocked":
        return { blocked: [] };
      default:
        throw refusal(400, "unknown_action");
    }
  }

  catalog(body: Any): { status: number; json: unknown } {
    const rows = this.rows.filter((r) => r.owner === "catalog");
    if (body.action === "catalog") {
      const slim = rows.map((r) => ({ ...this.api(r), ingredients: [], instructions: [] }));
      return { status: 200, json: { recipes: slim.slice(body.offset, body.offset + body.limit), total: slim.length } };
    }
    const bad = this.failing.get(body.action);
    if (bad) return { status: 503, json: {} };
    if (body.action === "catalogGet") {
      const r = rows.find((x) => x.id === body.id);
      return r ? { status: 200, json: { recipe: this.api(r) } } : { status: 404, json: {} };
    }
    return { status: 400, json: { error: "unknown_action" } };
  }
}

/** A 16x16 PNG of one colour, base64; alpha 0 is see-through. */
export function png([r, g, b, a]: number[]): string {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.from([0, 0, 0, 16, 0, 0, 0, 16, 8, 6, 0, 0, 0]);
  const line = Buffer.concat([Buffer.from([0]), Buffer.concat(Array(16).fill(Buffer.from([r!, g!, b!, a!])))]);
  const rows = deflateSync(Buffer.concat(Array(16).fill(line)));
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([sig, chunk("IHDR", head), chunk("IDAT", rows), chunk("IEND", Buffer.alloc(0))]).toString("base64");
}
const PNG = png([180, 90, 40, 255]);

const PAGE = `
  const call = async (op, ...args) => {
    const r = await window.__host(op, args);
    if (r && r.failed) throw Object.assign(new Error(r.failed), r.code ? { code: r.code } : {});
    return r ? r.value : undefined;
  };
  const files = new Map(JSON.parse(sessionStorage.files || "[]"));
  window.__files = files;
  window.__vfs = {
    read: async (p) => { if (!files.has(p)) throw new Error("ENOENT " + p); return files.get(p); },
    write: async (p, c) => void files.set(p, c),
    exists: async (p) => files.has(p) || p.endsWith(".migrated-to-db"),
    ls: async () => [], mkdir: async () => {}, rm: async (p) => void files.delete(p),
  };
  const image = (kind) => async (o) => {
    await call("ai", kind);
    const path = "/apps/recipes/out-" + Math.random() + ".png";
    files.set(path, "${PNG}");
    return { path, mediaType: "image/png", bytes: 90, credits: 8 };
  };
  window.__conjureos = {
    env: { recipesApiUrl: "${API}" },
    auth: { whoami: () => call("whoami") },
    actions: {
      invoke: (path, name, params) => call("invoke", name, params),
      register: async (handlers) => { window.__handlers = handlers; },
    },
    ai: {
      complete: async (req) => ({ content: JSON.stringify(await call("ai", "complete", req)) }),
      capabilities: async () => ["image.generate", "image.edit"].map((capability) => (
        { capability, available: true, options: [{ id: "high", credits: 8 }] })),
      image: { generate: image("generate"), edit: image("edit") },
    },
  };
`;

export interface OpenOptions {
  width?: number;
  height?: number;
  dark?: boolean;
}

/** The app in a frame ConjureOS parks beside its page, as it runs one that another app asked for. */
export async function openParked(browser: Any, server: FakeServer): Promise<Any> {
  const page = await context(browser, server, {}).then((c: Any) => c.newPage());
  await page.goto("https://shell.test/");
  const frame = page.frames()[1];
  await frame.waitForFunction("window.__handlers", null, { timeout: 20_000 });
  return { page, frame };
}

/** A page with the app open and its splash gone. */
export async function open(browser: Any, server: FakeServer, options: OpenOptions = {}): Promise<Any> {
  const page = await (await context(browser, server, options)).newPage();
  page.setDefaultTimeout(8000);
  page.errors = [];
  page.on("pageerror", (e: unknown) => page.errors.push(String(e)));
  await page.goto("https://recipes.test/app");
  await page.waitForFunction("document.querySelector('.topbar') && !document.querySelector('.splash')", null, { timeout: 20_000 });
  return page;
}

async function context(browser: Any, server: FakeServer, { width = 390, height = 844, dark = false }: OpenOptions): Promise<Any> {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: dark ? "dark" : "light",
    ...(width < 800 ? { isMobile: true, hasTouch: true } : {}),
  });
  await context.exposeBinding("__host", async (_: unknown, op: string, args: Any[]) => {
    try {
      if (op === "whoami") return { value: { signedIn: server.signedIn } };
      if (op === "invoke") return { value: await server.invoke(args[0], args[1]) };
      server.aiCalls.push(args[0]);
      if (args[1]) server.asked = args[1];
      await server.aiGate;
      const bad = server.failing.get(`ai:${args[0]}`);
      if (bad) throw bad;
      return { value: server.aiAnswer };
    } catch (e) {
      return { failed: (e as Error).message, code: (e as { code?: string }).code };
    }
  });
  await context.addInitScript({ content: PAGE });
  const cdn = await cdnModules();
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  await context.route("**/*", (route: Any) => {
    const url: string = route.request().url();
    if (url === "https://shell.test/") {
      const body = `<div style="position:fixed;left:-99999px;top:0;width:1024px;height:768px;opacity:0">
        <iframe src="https://recipes.test/app" style="width:100%;height:100%"></iframe></div>`;
      return route.fulfill({ status: 200, contentType: "text/html", body });
    }
    if (url.startsWith("https://recipes.test/app")) {
      return route.fulfill({ status: 200, contentType: "text/html", body: readFileSync(HTML, "utf8") });
    }
    if (cdn[url] !== undefined) return route.fulfill({ status: 200, contentType: "text/javascript", body: cdn[url], headers: cors });
    if (url === API) {
      const a = server.catalog(JSON.parse(route.request().postData() ?? "{}"));
      return route.fulfill({ status: a.status, contentType: "application/json", body: JSON.stringify(a.json), headers: cors });
    }
    if (url.startsWith(IMAGES)) {
      return server.images.has(url)
        ? route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from(PNG, "base64"), headers: cors })
        : route.fulfill({ status: 404, body: "" });
    }
    return route.abort();
  });
  return context;
}
