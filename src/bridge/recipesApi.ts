/**
 * recipesApi: client for the `recipes-db` backend (the all-in-DB recipe store).
 *
 * Two access paths, matching the backend:
 *   - PUBLIC reads (catalog browse, share-link resolve): a plain fetch to the
 *     per-env URL the kernel injects at window.__conjureos.env.recipesApiUrl
 *     (falls back to the dev project, like nutrition.ts). No auth.
 *   - PER-USER ops (list/add/update/delete/setVisibility/setFavorite/markCooked):
 *     a Phase 16c remote action. We invoke our OWN "recipesDb" remote action;
 *     the kernel mints a short-lived identity token, attaches it, and POSTs to
 *     the manifest URL. The backend derives the owner from the token.
 *
 * DB rows are mapped here into the app's existing CatalogRecipe / SavedRecipe
 * shapes so the screens barely change. A saved recipe's `path` is `db:<id>`
 * (the old VFS markdown path is gone); use recipeIdFromPath() to recover the id.
 */
import type { CatalogRecipe, Difficulty, NutritionStrip, Recipe, SavedRecipe } from "../types";
import { ensureTermsAccepted, registerTermsLookup } from "../features/terms";
import { blockErrorLine, isKeptAsIs, refusalFrom, reportErrorLine, serverErrorCode } from "../features/refusal";
import type { ReportCategory } from "../features/report";
import { getWhoami } from "./whoami";

/** Dev project recipes-db, used when the host has not injected a URL (conj-pack dev). */
const DEV_RECIPES_URL = "https://mqpvjlsywrptefgwuztn.supabase.co/functions/v1/recipes-db";
/**
 * The app's OWN kernel path, derived from its per-app origin rather than
 * hardcoded — desktop serves each app from `<slug>.conjureos.app`, mobile from
 * `<slug>.mobile.conjureos.app`. A self-invoke must target the ACTUAL install
 * slug: mobile's install-time collision avoidance (appStore `pickSlug`) can
 * land the app at `/apps/recipes-2`, and a hardcoded `/apps/recipes` then fails
 * to resolve (`target app not installed`), silently breaking every per-user
 * backend call. Falls back to `/apps/recipes` off-origin (dev / standalone).
 */
function selfAppPath(): string {
  try {
    const host = (globalThis as { location?: { hostname?: string } }).location?.hostname ?? "";
    if (host.endsWith(".conjureos.app")) {
      const slug = host.split(".")[0] ?? "";
      if (/^[a-z0-9][a-z0-9-]*$/.test(slug)) return `/apps/${slug}`;
    }
  } catch {
    /* ignore — fall back below */
  }
  return "/apps/recipes";
}
const APP_PATH = selfAppPath();
const REMOTE_ACTION = "recipesDb";

interface Bridge {
  actions?: { invoke: (appPath: string, action: string, params: unknown) => Promise<unknown> };
  env?: { recipesApiUrl?: string };
}
const cjs = (): Bridge => (globalThis as { __conjureos?: Bridge }).__conjureos ?? {};
const apiUrl = (): string => cjs().env?.recipesApiUrl || DEV_RECIPES_URL;

/** True when the per-user backend is reachable (we're inside ConjureOS). */
/** The host refused the call because nobody is signed in (no identity token to send). */
function isSignedOutError(msg: string): boolean {
  return /HTTP 40[13]|not signed in|sign(ed)?[- ]?in/i.test(msg);
}

export function isBackendAvailable(): boolean {
  return typeof cjs().actions?.invoke === "function";
}

interface DbRecipe {
  id: string;
  title: string;
  category: string;
  difficulty: string;
  cookTime: number;
  servings: number;
  ingredients: string[];
  instructions: string[];
  tokens: string[];
  nutrition: { calories: number; protein: number; fat: number; carbs: number } | null;
  summary: string | null;
  blog: string | null;
  imageUrl: string | null;
  /** True when the photo is AI-generated (server-derived, migration 157). */
  imageAi?: boolean;
  /** The photo kept under an AI version of it; only for its owner. */
  imageOriginal?: string | null;
  /** Who the photo is credited to (server-derived, migration 190). */
  imageCredit?: string | null;
  chefFeatured: boolean;
  favorite: boolean;
  tags: string[];
  sourceUrl: string | null;
  visibility: string;
  shareToken: string;
  madeCount: number;
  lastMadeAt: string | null;
  createdAt: string;
  updatedAt: string;
  mine: boolean;
}

function toStrip(n: DbRecipe["nutrition"], total: number): NutritionStrip | null {
  if (!n) return null;
  return {
    calories: n.calories,
    protein: n.protein,
    fat: n.fat,
    carbs: n.carbs,
    matched: total,
    total,
    est: true,
  };
}

export function toCatalogRecipe(r: DbRecipe): CatalogRecipe {
  return {
    id: r.id,
    title: r.title,
    category: r.category,
    difficulty: r.difficulty as Difficulty,
    cookTime: r.cookTime,
    servings: r.servings,
    ingredients: r.ingredients,
    instructions: r.instructions,
    summary: r.summary ?? undefined,
    nutrition: toStrip(r.nutrition, r.ingredients.length),
    blog: r.blog ?? undefined,
    imageUrl: r.imageUrl ?? undefined,
    imageAi: !!r.imageAi,
    imageOriginal: r.imageOriginal ?? undefined,
    imageCredit: r.imageCredit ?? undefined,
    chefFeatured: r.chefFeatured,
    mine: !!r.mine,
    tags: r.tags,
    sourceUrl: r.sourceUrl ?? "",
    tokens: r.tokens,
  };
}

export function toSavedRecipe(r: DbRecipe): SavedRecipe {
  return {
    title: r.title,
    difficulty: r.difficulty as Difficulty,
    cookTime: r.cookTime,
    servings: r.servings,
    ingredients: r.ingredients,
    instructions: r.instructions,
    summary: r.summary ?? undefined,
    nutrition: toStrip(r.nutrition, r.ingredients.length),
    blog: r.blog ?? undefined,
    imageUrl: r.imageUrl ?? undefined,
    imageAi: !!r.imageAi,
    imageOriginal: r.imageOriginal ?? undefined,
    imageCredit: r.imageCredit ?? undefined,
    chefFeatured: r.chefFeatured,
    path: `db:${r.id}`,
    slug: r.id,
    savedAt: r.createdAt,
    madeCount: r.madeCount,
    lastMadeAt: r.lastMadeAt,
    favorite: r.favorite,
  };
}

/** Recover the DB id from a saved recipe's `db:<id>` path. */
export function recipeIdFromPath(path: string): string {
  return path.startsWith("db:") ? path.slice(3) : path;
}

/** Map an app Recipe (plus optional catalog metadata) to the backend payload. */
function toPayload(
  recipe: Recipe & {
    category?: string;
    tags?: string[];
    tokens?: string[];
    sourceUrl?: string;
    visibility?: string;
  },
): Record<string, unknown> {
  return {
    title: recipe.title,
    category: recipe.category ?? "Dinner",
    difficulty: recipe.difficulty,
    cookTime: recipe.cookTime,
    servings: recipe.servings,
    ingredients: recipe.ingredients,
    instructions: recipe.instructions,
    summary: recipe.summary ?? null,
    blog: recipe.blog ?? null,
    imageUrl: recipe.imageUrl ?? null,
    ...(recipe.imageOriginal ? { imageOriginal: recipe.imageOriginal } : {}),
    tokens: recipe.tokens ?? [],
    tags: recipe.tags ?? [],
    sourceUrl: recipe.sourceUrl ?? null,
    visibility: recipe.visibility ?? "private",
    nutrition: recipe.nutrition
      ? {
          calories: recipe.nutrition.calories,
          protein: recipe.nutrition.protein,
          fat: recipe.nutrition.fat,
          carbs: recipe.nutrition.carbs,
        }
      : null,
  };
}

// ── public reads (no auth) ──────────────────────────────────────────────

/**
 * The whole public catalog, PAGED. recipes-db clamps `limit` server-side (it
 * was 200 for a long time, and older deploys still are), so a single big
 * request silently truncates — which used to leave the app showing 200 recipes
 * while REPLACING the ~1.2k bundled ones. We page until a short page comes back
 * instead of trusting one call, so the client is correct against any cap.
 */
const CATALOG_PAGE = 500;
const CATALOG_MAX_PAGES = 100; // hard stop (50k) so a misbehaving server can't spin us

const CATALOG_PAGE_ATTEMPTS = 3;

/**
 * All or nothing (ConjureOS #535). A page that failed used to end the loop and
 * return what had arrived so far, which the caller then latched as "the
 * catalog is loaded" for the rest of the session. The list is sorted by title,
 * so what the user saw was the top of the alphabet: the recipes starting with a
 * number or "A", and nothing after. Each page gets a few tries; if one still
 * fails, this throws, and the caller keeps whatever it already had and retries
 * later rather than presenting a slice as the whole thing.
 */
export async function fetchCatalog(): Promise<CatalogRecipe[]> {
  let rows = await fetchCatalogPass();
  // The server orders by title, and titles repeat, so a row can in principle
  // slip between two pages. If the pass came back short of the server's own
  // count, one more pass; after that, take what arrived, since every page did.
  if (rows.total !== null && rows.recipes.length < rows.total) {
    const again = await fetchCatalogPass();
    if (again.recipes.length > rows.recipes.length) rows = again;
  }
  return rows.recipes.map(toCatalogRecipe);
}

async function fetchCatalogPass(): Promise<{ recipes: DbRecipe[]; total: number | null }> {
  const byId = new Map<string, DbRecipe>();
  let total: number | null = null;
  let offset = 0;
  // The server's effective page size — it may clamp our `limit` down, so we
  // learn it from the first full page rather than assuming CATALOG_PAGE.
  let pageSize = 0;
  for (let page = 0; page < CATALOG_MAX_PAGES; page++) {
    const j = await fetchCatalogPage(offset);
    const batch = j.recipes ?? [];
    if (typeof j.total === "number") total = j.total;
    for (const r of batch) byId.set(r.id, r);
    if (batch.length === 0) break;
    pageSize = Math.max(pageSize, batch.length);
    if (batch.length < pageSize) break; // short page = last page
    offset += batch.length;
  }
  return { recipes: [...byId.values()], total };
}

async function fetchCatalogPage(offset: number): Promise<{ recipes?: DbRecipe[]; total?: number }> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < CATALOG_PAGE_ATTEMPTS; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * attempt));
    try {
      const res = await fetch(apiUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "catalog", limit: CATALOG_PAGE, offset }),
      });
      if (res.ok) return (await res.json()) as { recipes?: DbRecipe[]; total?: number };
      lastError = new Error(`catalog ${res.status}`);
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("catalog fetch failed");
}

const linesById = new Map<string, string[]>();

/**
 * The full ingredient lines of catalog recipes, by id. The catalog in memory
 * carries canonical names only. Anything it could not get is left out.
 */
export async function fetchCatalogLines(ids: string[]): Promise<Map<string, string[]>> {
  const missing = ids.filter((id) => !linesById.has(id));
  if (missing.length) {
    try {
      const res = await fetch(apiUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "catalogLines", ids: missing }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`catalogLines ${res.status}`);
      const { lines } = (await res.json()) as { lines?: Record<string, string[]> };
      for (const [id, l] of Object.entries(lines ?? {})) linesById.set(id, l);
    } catch (e) {
      console.warn("[recipes] ingredient lines not loaded:", e);
    }
  }
  return linesById;
}

/** One full catalog recipe (ingredients + instructions), fetched when opened. */
export async function fetchCatalogRecipe(id: string): Promise<CatalogRecipe | null> {
  const res = await fetch(apiUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "catalogGet", id }),
  });
  // Only a 404 means "no such recipe". Anything else is the backend being
  // unreachable, and answering null would tell a cross-app caller (the
  // getCatalogRecipe action) that the recipe doesn't exist.
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`catalogGet ${res.status}`);
  const j = (await res.json()) as { recipe?: DbRecipe };
  return j.recipe ? toCatalogRecipe(j.recipe) : null;
}

/** Category + tag counts for the browse filters (computed server-side). */
export async function fetchCatalogFacets(): Promise<{
  total: number;
  categories: { name: string; count: number }[];
  tags: { name: string; count: number }[];
}> {
  const res = await fetch(apiUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "catalogFacets" }),
  });
  if (!res.ok) throw new Error(`facets ${res.status}`);
  return res.json();
}

export async function fetchShared(shareToken: string): Promise<CatalogRecipe | null> {
  // Signed in, the call carries the minted token, so a recipe by an author the
  // caller blocked answers 404. Signed out, the plain read still works and
  // shows everything; any other failure is thrown rather than read unfiltered.
  if (isBackendAvailable()) {
    try {
      const j = await invokeRaw<{ recipe?: DbRecipe }>("getShared", { shareToken });
      return j.recipe ? toCatalogRecipe(j.recipe) : null;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/HTTP 404/.test(msg)) return null;
      // Only a signed-out reader takes the plain read. Any other failure must
      // not reopen the recipes of an author this person blocked.
      if (!isSignedOutError(msg)) throw e;
    }
  }
  const res = await fetch(apiUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "getShared", shareToken }),
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`getShared ${res.status}`);
  const j = (await res.json()) as { recipe?: DbRecipe };
  return j.recipe ? toCatalogRecipe(j.recipe) : null;
}

// ── per-user ops (remote action, minted identity token) ─────────────────

function invoke(action: string, params?: Record<string, unknown>): Promise<{ recipes?: DbRecipe[]; recipe?: DbRecipe }> {
  return invokeRaw(action, params);
}

export async function listMine(): Promise<SavedRecipe[]> {
  const r = await invoke("list");
  return (r.recipes ?? []).map(toSavedRecipe);
}

/** Writes that add content need the Recipes terms accepted — ask first. */
async function beforeContentWrite(): Promise<void> {
  if (isBackendAvailable()) await ensureTermsAccepted();
}

export async function addRecipe(
  recipe: Recipe & { category?: string; tags?: string[]; tokens?: string[]; sourceUrl?: string; visibility?: string },
): Promise<SavedRecipe> {
  await beforeContentWrite();
  const r = await invoke("add", { recipe: toPayload(recipe) });
  if (!r.recipe) throw new Error("add failed");
  return toSavedRecipe(r.recipe);
}

/**
 * The update payload: only what the caller actually has. recipes-db's `update`
 * merges only the fields a payload mentions, but `toPayload` fills EVERY field
 * with a default — `visibility: "private"`, `category: "Dinner"`, null blog /
 * photo / source — so updating a public recipe (the macros backfill does) made
 * it private and could wipe its category, blog and photo. Undefined fields are
 * left out, so the server keeps what it has. Title, ingredients and
 * instructions always go: the server requires them. The photo never does: a
 * screen that is behind would put back, or take off, one it only happens to
 * hold. A photo change is its own argument (`PhotoChange`).
 */
function toUpdatePayload(recipe: Recipe & { category?: string; tags?: string[]; tokens?: string[]; sourceUrl?: string; visibility?: string }): Record<string, unknown> {
  const full = toPayload(recipe);
  const src = recipe as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {
    title: full.title,
    ingredients: full.ingredients,
    instructions: full.instructions,
  };
  for (const key of Object.keys(full)) {
    if (key in out || key === "imageUrl" || key === "imageOriginal") continue;
    if (src[key] !== undefined) out[key] = full[key];
  }
  return out;
}

/** A photo changed on this screen, and the one it was showing before. */
export interface PhotoChange {
  /** Null takes the photo off. */
  url: string | null | undefined;
  /** The real photo to keep under an AI one. */
  original?: string;
  was: string | null | undefined;
}

/**
 * recipes-db leaves the photo alone when what is asked no longer fits, because
 * another screen changed it since (`was`), and answers with the one it has.
 */
const photoPayload = (p: PhotoChange) => ({
  imageUrl: p.url ?? null,
  imageWas: p.was ?? "",
  ...(p.original ? { imageOriginal: p.original } : {}),
});

/** What to say when that happens. */
export const PHOTO_MOVED = "This recipe's photo was changed on another screen, so it was left as it is now.";

export async function updateRecipe(id: string, recipe: Recipe, photo?: PhotoChange): Promise<SavedRecipe> {
  await beforeContentWrite();
  const r = await invoke("update", { id, recipe: { ...toUpdatePayload(recipe), ...(photo ? photoPayload(photo) : {}) } });
  if (!r.recipe) throw new Error("update failed");
  return toSavedRecipe(r.recipe);
}

/**
 * Change ONLY the photo on one of your own recipes. `update` merges only the
 * fields a payload mentions, so this sends the three the server always needs
 * plus the photo — never `toPayload`'s defaults, whose `visibility:
 * "private"` would quietly unpublish a public recipe.
 */
export async function setOwnRecipeImage(
  id: string,
  recipe: Pick<Recipe, "title" | "ingredients" | "instructions">,
  photo: PhotoChange,
): Promise<SavedRecipe> {
  await beforeContentWrite();
  const r = await invoke("update", {
    id,
    recipe: { title: recipe.title, ingredients: recipe.ingredients, instructions: recipe.instructions, ...photoPayload(photo) },
  });
  if (!r.recipe) throw new Error("update failed");
  return toSavedRecipe(r.recipe);
}

export async function deleteRecipe(id: string): Promise<void> {
  await invoke("delete", { id });
}

export async function markCooked(id: string): Promise<SavedRecipe> {
  const r = await invoke("markCooked", { id });
  if (!r.recipe) throw new Error("markCooked failed");
  return toSavedRecipe(r.recipe);
}

/**
 * Undo a "made this". `lastMadeAt` is the value the caller held BEFORE the
 * mark — the server keeps a timestamp, not a history, so it cannot recover the
 * previous one on its own. Pass null and it clears.
 */
export async function unmarkCooked(id: string, lastMadeAt: string | null): Promise<SavedRecipe> {
  const r = await invoke("unmarkCooked", { id, ...(lastMadeAt ? { lastMadeAt } : {}) });
  if (!r.recipe) throw new Error("unmarkCooked failed");
  return toSavedRecipe(r.recipe);
}

export async function setFavorite(id: string, favorite: boolean): Promise<SavedRecipe> {
  const r = await invoke("setFavorite", { id, favorite });
  if (!r.recipe) throw new Error("setFavorite failed");
  return toSavedRecipe(r.recipe);
}

export async function setVisibility(id: string, visibility: "public" | "unlisted" | "private"): Promise<SavedRecipe> {
  const r = await invoke("setVisibility", { id, visibility });
  if (!r.recipe) throw new Error("setVisibility failed");
  return toSavedRecipe(r.recipe);
}

// ── Chef Payson ─────────────────────────────────────────────────────────

/**
 * Create or update a promoted "Chef Payson" recipe (with optional blog). The
 * backend re-verifies the chef role from the minted token; a non-chef caller
 * gets a 403 here. Chef posts are forced public + chef_featured server-side.
 * On an update the photo is only sent when this screen changed it (`photo`).
 */
export async function publishChefRecipe(
  recipe: Recipe & { category?: string; tags?: string[]; sourceUrl?: string; blog?: string },
  id?: string,
  photo?: PhotoChange,
): Promise<SavedRecipe> {
  await beforeContentWrite();
  const { imageUrl, imageOriginal, ...words } = toPayload(recipe);
  const first = { imageUrl, ...(imageOriginal ? { imageOriginal } : {}) };
  const r = await invoke("chefUpsert", id
    ? { id, recipe: { ...words, ...(photo ? photoPayload(photo) : {}) } }
    : { recipe: { ...words, ...first } });
  if (!r.recipe) throw new Error("publish failed");
  return toSavedRecipe(r.recipe);
}

/**
 * Public feed of promoted chef recipes, newest first (no auth). Returned as
 * CatalogRecipe (read-only public shape, carries blog + chefFeatured) so both
 * the home promo and the Studio list reuse the existing catalog detail path.
 */
export async function fetchChefLatest(limit = 12): Promise<CatalogRecipe[]> {
  // Through invoke when signed in: the minted token is what lets the server
  // leave out authors this person blocked. The plain read is the fallback.
  if (isBackendAvailable()) {
    try {
      const j = await invokeRaw<{ recipes?: DbRecipe[] }>("chefFeed", { limit });
      return (j.recipes ?? []).map(toCatalogRecipe);
    } catch (e) {
      // Only a signed-out reader takes the plain read; any other failure must
      // not bring back authors this person blocked.
      if (!isSignedOutError(e instanceof Error ? e.message : String(e))) throw e;
    }
  }
  const res = await fetch(apiUrl(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "chefFeed", limit }),
  });
  if (!res.ok) throw new Error(`chefFeed ${res.status}`);
  const j = (await res.json()) as { recipes?: DbRecipe[] };
  return (j.recipes ?? []).map(toCatalogRecipe);
}

// ── report and block (safety actions: signed in, not behind the terms) ──

/** Report another person's public recipe. Throws an Error whose message is a plain line. */
export async function reportRecipe(recipeId: string, category: ReportCategory, details?: string): Promise<void> {
  await sendReport("reportRecipe", recipeId, category, details);
}

/** Report the chef who wrote a recipe (the server resolves the author). */
export async function reportChef(recipeId: string, category: ReportCategory, details?: string): Promise<void> {
  await sendReport("reportChef", recipeId, category, details);
}

async function sendReport(action: string, recipeId: string, category: ReportCategory, details?: string): Promise<void> {
  try {
    await invokeRaw(action, { recipeId, category, ...(details?.trim() ? { details: details.trim() } : {}) });
  } catch (e) {
    throw serverErrorCode(e) ? new Error(reportErrorLine(e)) : e;
  }
}

/** Block the author of a recipe. Idempotent. */
export async function blockAuthor(recipeId: string): Promise<void> {
  try {
    await invokeRaw("blockAuthor", { recipeId });
  } catch (e) {
    throw serverErrorCode(e) ? new Error(blockErrorLine(e)) : e;
  }
}

export async function unblockAuthor(userId: string): Promise<void> {
  try {
    await invokeRaw("unblockAuthor", { userId });
  } catch (e) {
    throw serverErrorCode(e) ? new Error(blockErrorLine(e)) : e;
  }
}

export interface BlockedAuthor {
  userId: string;
  /** Their handle; null when they have none. */
  username: string | null;
}

export async function listBlocked(): Promise<BlockedAuthor[]> {
  const r = await invokeRaw<{ blocked?: BlockedAuthor[] }>("listBlocked");
  return r.blocked ?? [];
}

/** Write a username (the backend checks it against the name filter). Throws a RecipeRefusal on a hit. */
export async function setUsername(username: string): Promise<string> {
  await beforeContentWrite();
  const r = await invokeRaw<{ username?: string }>("setUsername", { username });
  return r.username ?? username;
}

// ── image upload ──────────────────────────────────────────────────────────

/**
 * Whether another photo would be taken: asked before an AI photo is paid for.
 * Throws when the recipe it is for is one recipes-db keeps as it is: said by
 * the server, or by an older one, which ignores `id`, to a change (`keptAsIs`).
 */
export async function imageRoom(recipeId?: string): Promise<boolean> {
  if (!isBackendAvailable()) return true;
  let room = true;
  try {
    room = (await invokeRaw<{ room?: boolean }>("imageRoom", recipeId ? { id: recipeId } : {})).room !== false;
  } catch (e) {
    // A recipes-db from before this question; the upload still checks.
    if (!/unknown_action/.test(e instanceof Error ? e.message : String(e))) throw e;
  }
  if (recipeId && keptAsIs.has(recipeId)) throw keptAsIs.get(recipeId);
  return room;
}

/**
 * Upload one image (a recipe photo, or a chef post's blog header) and get back
 * a public URL to store on the recipe. The app holds no Supabase session and
 * has no storage capability, so the bytes ride as base64 over the minted-token
 * `uploadImage` action, which service-role-uploads them to the public
 * `recipe-images` bucket. `base64` is the raw payload (no `data:` prefix).
 * Under `npm run dev` (no backend) we echo a local data URL so the picker +
 * preview stay iterable without a live upload.
 */
export async function uploadRecipeImage(
  mediaType: string,
  base64: string,
  opts: { ai?: boolean } = {},
): Promise<string> {
  if (!isBackendAvailable()) return `data:${mediaType};base64,${base64}`;
  await beforeContentWrite();
  // `ai` files it under an `ai-` key, which is how the server marks a recipe's
  // photo as AI-generated. The pixels already carry the stamp (aiPhoto.ts).
  const r = await invokeRaw<{ url?: string }>("uploadImage", {
    image: { mediaType, data: base64 },
    ...(opts.ai ? { ai: true } : {}),
  });
  if (!r.url) throw new Error("image upload failed");
  return r.url;
}

// ── roles + admin console ────────────────────────────────────────────────

export type AppRole = "user" | "chef" | "admin";

export interface AppUser {
  userId: string;
  email: string | null;
  displayName: string | null;
  role: AppRole;
  createdAt: string;
  lastSeenAt: string;
  /** Set while banned from Recipes (Recipes only — not their ConjureOS account). */
  bannedAt?: string | null;
  banReason?: string | null;
}

/** Recipes the server refused to change, by id, with what it said, until a change
 *  goes through. Not kept where `imageRoom` says so itself: it is asked each time,
 *  and knows when the recipe can be changed again. */
const keptAsIs = new Map<string, unknown>();
const CHANGES = new Set(["update", "chefUpsert", "adminSetRecipeImage"]);

/** The one call to the "recipesDb" remote action. */
async function invokeRaw<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const actions = cjs().actions;
  if (!actions?.invoke) throw new Error("Recipes backend is unavailable (open this inside ConjureOS).");
  const id = typeof params.id === "string" ? params.id : null;
  try {
    const r = (await actions.invoke(APP_PATH, REMOTE_ACTION, { action, ...params })) as T;
    if (id && CHANGES.has(action)) keptAsIs.delete(id);
    return r;
  } catch (e) {
    if (id && action !== "imageRoom" && isKeptAsIs(e)) {
      keptAsIs.set(id, e);
      void invokeRaw("imageRoom", { id }).catch((said) => isKeptAsIs(said) && keptAsIs.delete(id));
    }
    // ConjureOS says "Sign in" offline too, so plainError has to know whether somebody is.
    if (isSignedOutError(e instanceof Error ? e.message : String(e))) await getWhoami();
    // A 422 from the content filter becomes a RecipeRefusal that names its field.
    throw refusalFrom(e) ?? e;
  }
}

/**
 * The signed-in user's role. Drives which surfaces the app reveals (chef →
 * Studio, admin → Admin console). Server-authoritative: derived from the
 * minted identity token in recipes-db, never trusted from the client.
 * Dev mock poses as admin so both gated surfaces are iterable under `npm run dev`.
 */
export interface MyRole {
  role: AppRole;
  email: string | null;
  err: string | null;
  /** Banned from Recipes by an admin. */
  banned: boolean;
  /** The Recipes terms version this user accepted, or null. */
  termsVersion: string | null;
}

export async function getMyRole(): Promise<MyRole> {
  if (!isBackendAvailable()) return { role: "admin", email: "dev@local", err: null, banned: false, termsVersion: null };
  try {
    const r = await invokeRaw<{ role?: AppRole; email?: string | null; banned?: boolean; termsVersion?: string | null }>(
      "myRole",
    );
    return {
      role: r.role ?? "user",
      email: r.email ?? null,
      err: null,
      banned: !!r.banned,
      termsVersion: r.termsVersion ?? null,
    };
  } catch (e) {
    // Surface the reason (REQUIRES_AUTH / blocked consent / HTTP 4xx) so the
    // footer can show why the identity call didn't land, on-device.
    return { role: "user", email: null, err: e instanceof Error ? e.message : String(e), banned: false, termsVersion: null };
  }
}

registerTermsLookup(async () => {
  const r = await getMyRole();
  if (r.err) throw new Error(r.err);
  return r.termsVersion;
});

/** Record acceptance of the Recipes terms (features/terms.ts). */
export async function acceptTerms(version: string): Promise<void> {
  if (!isBackendAvailable()) return;
  try {
    await invokeRaw("acceptTerms", { version });
  } catch (e) {
    // A recipes-db from before migration 153 doesn't know this action and
    // doesn't gate writes either, so there is nothing to record yet. Letting
    // it through means the app can ship ahead of the backend without every
    // save stalling on a terms prompt that can't be answered.
    if (!/unknown_action/.test(e instanceof Error ? e.message : String(e))) throw e;
  }
}

/** Admin-only: search the user directory (by email / display name). */
export async function adminListUsers(
  query = "",
  limit = 50,
  offset = 0,
): Promise<{ users: AppUser[]; total: number; nextOffset: number | null }> {
  if (!isBackendAvailable()) return { users: MOCK_USERS, total: MOCK_USERS.length, nextOffset: null };
  const r = await invokeRaw<{ users?: AppUser[]; total?: number; nextOffset?: number | null }>("adminListUsers", { query, limit, offset });
  const users = r.users ?? [];
  const total = r.total ?? 0;
  const shown = offset + users.length;
  // The server says where the next page starts, since it leaves test accounts
  // out of a page. An older one does not say.
  return { users, total, nextOffset: r.nextOffset !== undefined ? r.nextOffset : shown < total ? shown : null };
}

/** Admin-only: set a user's role. */
export async function adminSetRole(userId: string, role: AppRole): Promise<AppUser> {
  if (!isBackendAvailable()) {
    const u = MOCK_USERS.find((m) => m.userId === userId);
    if (u) u.role = role;
    return u ?? { userId, email: null, displayName: null, role, createdAt: "", lastSeenAt: "" };
  }
  const r = await invokeRaw<{ user?: AppUser }>("adminSetRole", { userId, role });
  if (!r.user) throw new Error("role change failed");
  return r.user;
}

const MOCK_USERS: AppUser[] = [
  { userId: "u-1", email: "you@dev.local", displayName: "You", role: "admin", createdAt: "2026-05-28T00:00:00Z", lastSeenAt: "2026-07-20T12:00:00Z" },
  { userId: "u-2", email: "uncle@dev.local", displayName: "Uncle (Chef)", role: "chef", createdAt: "2026-06-01T00:00:00Z", lastSeenAt: "2026-07-19T09:00:00Z" },
  { userId: "u-3", email: "tester@dev.local", displayName: "Tester", role: "user", createdAt: "2026-06-10T00:00:00Z", lastSeenAt: "2026-07-18T20:00:00Z" },
];

// ── moderation (admin only; every call re-checked server-side) ───────────

export interface ModRecipe {
  id: string;
  title: string;
  category: string | null;
  /** For an admin generating an AI photo from the list (the prompt names them). */
  ingredients: string[];
  creatorId: string;
  creatorEmail: string | null;
  visibility: string;
  imageUrl: string | null;
  imageAi: boolean;
  /** The person's own photo, kept under an AI version of it. */
  imageOriginal?: string | null;
  imageCredit?: string | null;
  chefFeatured: boolean;
  createdAt: string;
}

/** What went when a person's content was deleted. A photo a kept recipe or someone else's also shows is kept. */
export interface Purged {
  recipesDeleted: number;
  /** Kept for a report under a legal hold. An older recipes-db does not say. */
  recipesHeld: number;
  imagesRemoved: number;
  imagesKept: number;
}
const purged = (r: Partial<Purged>): Purged => ({
  recipesDeleted: r.recipesDeleted ?? 0,
  recipesHeld: r.recipesHeld ?? 0,
  imagesRemoved: r.imagesRemoved ?? 0,
  imagesKept: r.imagesKept ?? 0,
});

/**
 * Ban a user from Recipes (never their ConjureOS account), optionally deleting
 * their recipes and/or their images in the same step.
 */
export async function adminBanUser(
  userId: string,
  opts: { reason?: string; deleteRecipes?: boolean; deleteImages?: boolean } = {},
): Promise<{ user: AppUser } & Purged> {
  const r = await invokeRaw<{ user?: AppUser } & Partial<Purged>>("adminBanUser", {
    userId,
    ...opts,
  });
  if (!r.user) throw new Error("ban failed");
  return { user: r.user, ...purged(r) };
}

export async function adminUnbanUser(userId: string): Promise<AppUser> {
  const r = await invokeRaw<{ user?: AppUser }>("adminUnbanUser", { userId });
  if (!r.user) throw new Error("unban failed");
  return r.user;
}

/** Delete a user's recipes and/or images without banning them. */
export async function adminPurgeUserContent(
  userId: string,
  what: { recipes?: boolean; images?: boolean },
): Promise<Purged> {
  return purged(await invokeRaw<Partial<Purged>>("adminPurgeUserContent", { userId, ...what }));
}

/** Every user-added recipe (not the catalog), newest first; or one user's. */
export async function adminListRecipes(
  opts: { query?: string; userId?: string; onlyAi?: boolean; limit?: number; offset?: number } = {},
): Promise<{ recipes: ModRecipe[]; total: number }> {
  if (!isBackendAvailable()) return { recipes: [], total: 0 };
  const r = await invokeRaw<{ recipes?: ModRecipe[]; total?: number }>("adminListRecipes", opts);
  return { recipes: r.recipes ?? [], total: r.total ?? 0 };
}

export async function adminDeleteRecipe(id: string): Promise<void> {
  await invokeRaw("adminDeleteRecipe", { id });
}

type RecipePhoto = Pick<ModRecipe, "imageUrl" | "imageAi" | "imageOriginal" | "imageCredit">;
const photoOf = (r: Partial<RecipePhoto> | undefined): RecipePhoto => ({
  imageUrl: r?.imageUrl ?? null,
  imageAi: !!r?.imageAi,
  imageOriginal: r?.imageOriginal ?? null,
  imageCredit: r?.imageCredit ?? null,
});

/** Take the photo this admin was looking at off a recipe. Returns the photo it has now. */
export async function adminRemoveRecipeImage(id: string, was: string | null | undefined): Promise<RecipePhoto> {
  return photoOf((await invokeRaw<{ recipe?: Partial<RecipePhoto> }>("adminRemoveRecipeImage", { id, imageWas: was ?? "" })).recipe);
}

/**
 * Put an image on ANY recipe, catalog rows included: one the admin just
 * uploaded, or the photo kept under an AI version. Returns the photo it has now.
 */
export async function adminSetRecipeImage(id: string, url: string): Promise<RecipePhoto> {
  return photoOf((await invokeRaw<{ recipe?: Partial<RecipePhoto> }>("adminSetRecipeImage", { id, url })).recipe);
}
