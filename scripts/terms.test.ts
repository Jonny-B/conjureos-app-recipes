/**
 * The Recipes terms, asked before anything is saved or paid for (bug hunt D8
 * R10, R18). Plain tsx; the bridge and the observer that says whether this app
 * can be seen are stubbed.
 */
import { addRecipe } from "../src/bridge/recipesApi";
import { registerActions } from "../src/bridge/actions";
import { TERMS_VERSION, registerTermsOpener, setAcceptedTermsVersion } from "../src/features/terms";

let failures = 0;
const ok = (cond: boolean, what: string, got: unknown = ""): void => {
  if (cond) return;
  failures++;
  console.error(`  FAIL  ${what}`, got);
};

const g = globalThis as unknown as Record<string, unknown>;
g.window = g;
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
registerTermsOpener(async () => {
  asked++;
  if (press === null) return new Promise<boolean>(() => {});
  if (press) {
    serverTerms = TERMS_VERSION;
    setAcceptedTermsVersion(TERMS_VERSION);
  }
  return press;
});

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

  // R10: asked by Chat while running out of sight.
  press = null;
  seen(false);
  writes.length = 0;
  const first = "Open Recipes and accept its terms first, then ask again.";
  const read = await quick(handlers.importRecipeFromImage!(photo));
  ok(read === first, "R10 a photo from Chat is answered at once, in words", read);
  ok(aiCalls === 0, "R10 and is not read, so nothing is charged", aiCalls);
  const added = await quick(handlers.addRecipe!(recipe));
  ok(added === first && writes.length === 0, "R10 so is a recipe from another app", added);

  console.warn = warn;
  if (!failures) console.log("terms.test: ok");
  process.exit(failures ? 1 : 0);
}
void main();
