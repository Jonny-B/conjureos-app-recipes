/**
 * The Recipes terms, asked before anything is saved or paid for (bug hunt D8
 * R10, R18, L7 and review S4). Plain tsx; the bridge and the observer that says whether this app
 * can be seen are stubbed.
 */
import { addRecipe } from "../src/bridge/recipesApi";
import { registerActions } from "../src/bridge/actions";
import { TERMS_BODY, TERMS_VERSION, registerTermsOpener, setAcceptedTermsVersion } from "../src/features/terms";

let failures = 0;
const ok = (cond: boolean, what: string, got: unknown = ""): void => {
  if (cond) return;
  failures++;
  console.error(`  FAIL  ${what}`, got);
};

const g = globalThis as unknown as Record<string, unknown>;
g.window = g;
g.parent = g;
const hearing = new Set<(e: unknown) => void>();
g.addEventListener = (_type: string, f: (e: unknown) => void) => void hearing.add(f);
g.removeEventListener = (_type: string, f: (e: unknown) => void) => void hearing.delete(f);
/** ConjureOS posting to this app's window. */
const tell = (data: unknown): void => hearing.forEach((f) => f({ source: g, data }));
let serverTerms: string | null = null;
let roleDown = false;
let aiCalls = 0;
const writes: string[] = [];
let handlers: Record<string, (p?: unknown) => Promise<unknown>> = {};
const recipe = { title: "Soup", difficulty: "easy", cookTime: 10, servings: 2, ingredients: ["water"], instructions: ["Boil."] };
g.__conjureos = {
  ai: {
    complete: async () => {
      aiCalls++;
      return { content: JSON.stringify(recipe) };
    },
  },
  actions: {
    register: async (h: typeof handlers) => void (handlers = h),
    invoke: async (_app: string, _name: string, p: { action: string }) => {
      if (p.action === "myRole") {
        if (roleDown) throw new Error("Remote action failed (HTTP 503): {}");
        return { role: "user", termsVersion: serverTerms };
      }
      if (!serverTerms) throw new Error('Remote action failed (HTTP 403): {"error":"terms_required"}');
      writes.push(p.action);
      return { recipe: { id: "1", ...recipe } };
    },
  },
};

/** The sheet: what the person presses, or null when nobody can see it. */
let press: boolean | null = true;
let asked = 0;
const sheet = async (): Promise<boolean> => {
  asked++;
  if (press === null) return new Promise<boolean>(() => {});
  if (press) {
    serverTerms = TERMS_VERSION;
    setAcceptedTermsVersion(TERMS_VERSION);
  }
  return press;
};
registerTermsOpener(sheet);

/** Whether the window this app runs in can be seen. */
function seen(visible: boolean): void {
  g.document = { documentElement: {} };
  g.IntersectionObserver = class {
    constructor(private tell: (e: { isIntersecting: boolean }[]) => void) {}
    observe() {
      setTimeout(() => this.tell([{ isIntersecting: visible }]), 1);
    }
    disconnect() {}
  };
}

const said = async (p: Promise<unknown>): Promise<string> => p.then(() => "ok", (e: Error) => e.message);
const quick = async (p: Promise<unknown>): Promise<string> =>
  said(Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error("still waiting")), 1500))]));
const photo = { images: [{ mediaType: "image/jpeg", data: "QUJD" }] };

async function main(): Promise<void> {
  const warn = console.warn;
  console.warn = () => {};
  await registerActions();

  // R18: the role check at startup failed, so what was accepted is not known.
  roleDown = true;
  const down = await said(addRecipe(recipe as never));
  ok(asked === 0 && writes.length === 0 && down !== "ok", "with the server down, nothing is asked or saved", down);
  roleDown = false;
  ok((await said(addRecipe(recipe as never))) === "ok" && asked === 1, "R18 a save asks for the terms the server says are missing, then saves", asked);
  ok(writes.join() === "add", "R18 and it saved once", writes);

  const forget = () => {
    serverTerms = null;
    setAcceptedTermsVersion(null);
  };

  // In sight, a request asks here and carries on with the answer.
  forget();
  seen(true);
  ok((await quick(handlers.addRecipe!(recipe))) === "ok", "in sight, a request waits for the answer and saves");
  forget();
  press = false;
  ok(/need to accept/.test(await quick(handlers.importRecipeFromImage!(photo))) && aiCalls === 0, "a no stops it before the photo is read");

  // Live test D8 N7: ConjureOS stopped waiting, so the app that asked was told no; a yes after that saved the recipe anyway.
  forget();
  writes.length = 0;
  let yes: (v: boolean) => void = () => {};
  registerTermsOpener(() => new Promise<boolean>((r) => (yes = r)));
  const waiting = said(handlers.addRecipe!(recipe));
  await new Promise((r) => setTimeout(r, 30));
  tell({ type: "actions.dispatch.expired", actionName: "importRecipeFromImage" });
  ok((await Promise.race([waiting, new Promise((r) => setTimeout(() => r("waiting"), 30))])) === "waiting", "N7 another request running out does not end this one");
  tell({ type: "actions.dispatch.expired", actionName: "addRecipe" });
  ok(/ask again/.test(await waiting), "N7 a request whose caller stopped waiting ends", await waiting);
  serverTerms = TERMS_VERSION;
  setAcceptedTermsVersion(TERMS_VERSION);
  yes(true);
  await new Promise((r) => setTimeout(r, 30));
  ok(writes.length === 0, "N7 and saves nothing when the terms are accepted later", writes);
  registerTermsOpener(sheet);

  // R10: asked by Chat while running out of sight.
  forget();
  press = false;
  press = null;
  seen(false);
  writes.length = 0;
  const first = "Open Recipes, choose Recipe terms under the cog and accept, then ask again.";
  const read = await quick(handlers.importRecipeFromImage!(photo));
  ok(read === first, "R10 a photo from Chat is answered at once, in words", read);
  ok(aiCalls === 0, "R10 and is not read, so nothing is charged", aiCalls);
  const added = await quick(handlers.addRecipe!(recipe));
  ok(added === first && writes.length === 0, "R10 so is a recipe from another app", added);

  // Review S4: accepted since, on another device. The copy out of sight asks the server again.
  serverTerms = TERMS_VERSION;
  const later = await quick(handlers.addRecipe!(recipe));
  ok(later === "ok" && writes.length === 1, "S4 terms accepted elsewhere are found", later);
  // An older version is not this one, and a server that cannot say does not count as a yes.
  setAcceptedTermsVersion("2026-09-23");
  roleDown = true;
  const stale = await quick(handlers.addRecipe!(recipe));
  ok(stale === first && writes.length === 1, "S4 with the server down the older answer stands", stale);
  roleDown = false;

  // L7: who does what, in the privacy policy's words.
  const ai = TERMS_BODY.filter((p) => /AI provider/.test(p));
  ok(TERMS_BODY.length === 11 && ai.length === 1, "one paragraph says where AI input goes", ai.length);
  ok(/photo[^.]*goes to OpenAI: your image prompts, and any image you ask to edit\./.test(ai[0]!), "L7 photos go to OpenAI", ai[0]);
  ok(/goes to Anthropic, or to your own AI provider/.test(ai[0]!), "L7 and the rest to Anthropic", ai[0]);

  console.warn = warn;
  if (!failures) console.log("terms.test: ok");
  process.exit(failures ? 1 : 0);
}
void main();
