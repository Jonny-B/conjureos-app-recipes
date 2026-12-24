/**
 * What the app asks and tells recipes-db about a recipe's photo (bug hunt D8
 * R1, R4, R11, R14 and review M2). The buttons themselves are in screens.browser.test.ts.
 * Plain tsx; the bridge is stubbed.
 */
import { addRecipe, publishChefRecipe, setOwnRecipeImage, updateRecipe } from "../src/bridge/recipesApi";
import { registerActions } from "../src/bridge/actions";
import { generateRecipePhoto, isAiPhotoUrl } from "../src/features/aiPhoto";

let failures = 0;
const ok = (cond: boolean, what: string, got: unknown = ""): void => {
  if (cond) return;
  failures++;
  console.error(`  FAIL  ${what}`, got);
};

const g = globalThis as unknown as Record<string, unknown>;
g.window = g;
const IMG = "https://x.supabase.co/storage/v1/object/public/recipe-images/u1/";
const recipe = { title: "Soup", difficulty: "easy" as const, cookTime: 10, servings: 2, ingredients: ["water"], instructions: ["Boil."] };
let calls: { action: string; recipe?: Record<string, unknown> }[] = [];
let room: () => unknown = () => ({ room: true });
let made = 0;
let handlers: Record<string, (p?: unknown) => Promise<unknown>> = {};
g.__conjureos = {
  ai: { image: { generate: async () => ({ path: `/out-${++made}.png`, mediaType: "image/png", bytes: 1, credits: 8 }) } },
  actions: {
    register: async (h: typeof handlers) => void (handlers = h),
    invoke: async (_a: string, _n: string, p: { action: string; recipe?: Record<string, unknown> }) => {
      calls.push(p);
      if (p.action === "imageRoom") return room();
      const row = { id: "r1", ...recipe, imageUrl: `${IMG}ai-1.jpg`, imageAi: true, imageOriginal: `${IMG}mine.jpg`, createdAt: "2026-12-01" };
      return p.action === "list" ? { recipes: [row] } : { recipe: row };
    },
  },
};
g.__vfs = { exists: async () => true };

const said = async (p: Promise<unknown>): Promise<string> => p.then(() => "ok", (e: Error) => e.message);

async function main(): Promise<void> {
  // R14: an AI image is told by its key, wherever it is served from.
  ok(isAiPhotoUrl(`${IMG}ai-1.jpg`) && isAiPhotoUrl(`${IMG}ai-1.jpg?v=2`), "an ai- key is an AI image");
  ok(!isAiPhotoUrl(`${IMG}mine.jpg`) && !isAiPhotoUrl(`${IMG}mine.jpg?ai-1`) && !isAiPhotoUrl(undefined), "a photo is not");

  // R4: no room means nothing is paid for; a server that cannot say does not stand in the way.
  room = () => ({ room: false });
  ok(/photo limit/.test(await said(generateRecipePhoto(recipe))) && made === 0, "no room, nothing paid for", made);
  room = () => {
    throw new Error("Remote action failed (HTTP 503): {}");
  };
  ok((await said(generateRecipePhoto(recipe))) !== "ok" && made === 0, "room unknown because the server is down, nothing paid for", made);
  room = () => {
    throw new Error('Remote action failed (HTTP 400): {"error":"unknown_action"}');
  };
  ok((await said(generateRecipePhoto(recipe))) === "ok" && made === 1, "an older recipes-db without the question still makes photos", made);

  // R1: the original travels with the first save, and only when there is one.
  calls = [];
  const saved = await addRecipe({ ...recipe, imageUrl: `${IMG}ai-1.jpg`, imageOriginal: `${IMG}mine.jpg` });
  await addRecipe({ ...recipe, imageUrl: `${IMG}mine.jpg` });
  ok(calls[0]!.recipe!.imageOriginal === `${IMG}mine.jpg` && !("imageOriginal" in calls[1]!.recipe!), "the original is named on save", calls);
  ok(saved.imageOriginal === `${IMG}mine.jpg`, "and read back");

  // R11: an update says so when the photo was taken off, and nothing when it was not touched.
  calls = [];
  await setOwnRecipeImage("r1", recipe, { url: null, was: `${IMG}mine.jpg` });
  ok(calls[0]!.recipe!.imageUrl === null && calls[0]!.recipe!.imageWas === `${IMG}mine.jpg`, "taking a photo off names the one meant", calls);

  // Review M2: a screen that changed only the words says nothing about the photo it happens to hold.
  calls = [];
  const holding = { ...recipe, imageUrl: `${IMG}old.jpg`, imageOriginal: `${IMG}older.jpg` };
  await updateRecipe("r1", holding);
  await publishChefRecipe(holding, "r1");
  ok(calls.every((c) => !("imageUrl" in c.recipe!) && !("imageOriginal" in c.recipe!)), "M2 a save of the words leaves the photo out", calls);
  calls = [];
  const change = { url: `${IMG}ai-2.jpg`, original: `${IMG}mine.jpg`, was: undefined };
  await updateRecipe("r1", holding, change);
  await publishChefRecipe(holding, "r1", change);
  await publishChefRecipe(holding);
  ok(
    calls.slice(0, 2).every((c) => c.recipe!.imageUrl === change.url && c.recipe!.imageOriginal === change.original && c.recipe!.imageWas === ""),
    "M2 a changed photo goes with the one it replaces", calls,
  );
  ok(calls[2]!.recipe!.imageUrl === holding.imageUrl && calls[2]!.recipe!.imageOriginal === holding.imageOriginal, "a new post has its photo", calls[2]);

  // The kept photo is this person's, not something to hand to other apps.
  await registerActions();
  const { recipe: given } = (await handlers.getRecipe!({ slug: "r1" })) as { recipe: Record<string, unknown> };
  ok(given.imageUrl === `${IMG}ai-1.jpg` && !("imageOriginal" in given), "getRecipe leaves the original out", given);

  if (failures) process.exit(1);
  console.log("photos.test: ok");
}
void main();
