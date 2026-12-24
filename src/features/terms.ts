/**
 * The Recipes terms for content people add, and the gate that asks for them.
 *
 * Owner decision (2026-09-23): users KEEP ownership of what they upload and
 * grant ConjureOS LLC a broad licence — not a transfer of ownership, which is
 * harder to enforce and impossible for recipes a user copied from somewhere
 * else. Decision (2026-10-01): the licence ends when the content or account is
 * deleted, with three stated exceptions, instead of surviving deletion, which
 * sat badly with GDPR/CCPA deletion rights. Bump TERMS_VERSION whenever the
 * text changes: the app asks again whenever the version a user accepted is
 * older.
 *
 * Enforcement is server-side too: recipes-db refuses `add` / `update` /
 * `chefUpsert` / `uploadImage` until the caller has accepted SOME version
 * (migration 153). This module is the friendly half — it asks before the
 * write instead of letting the write fail.
 */

export const TERMS_VERSION = "2026-12-23";

export const TERMS_TITLE = "Recipes terms for your content";

/** Paragraphs, rendered in order. Plain text only. */
export const TERMS_BODY: string[] = [
  "These terms cover anything you add to Recipes: recipes you write, photograph, describe or edit, their text, and any photo or image attached to them (\"your content\"). They sit alongside the ConjureOS Terms of Service and Privacy Policy (www.conjureos.com/terms.html and www.conjureos.com/privacy.html).",
  "You keep ownership of your content. By adding it to Recipes you grant ConjureOS LLC a worldwide, royalty-free, non-exclusive licence to host, store, copy, use, adapt, edit, translate, publish, display and distribute it, and to create derivative works from it, in any media, and to sublicense these rights to others, including to operate, promote and improve ConjureOS and its apps.",
  "The licence lasts until you delete the content or your ConjureOS account. When you do, we stop using and showing it, except for copies other people saved before you deleted it, copies in our backups until they are overwritten (up to 7 days), and anything the law requires us to keep.",
  "You confirm that you have the right to grant this licence: the content is yours, or you have permission to share it, and it doesn't infringe anyone else's rights. Don't upload recipes or photos copied from cookbooks, websites or other people unless you're allowed to. That includes a recipe you import by photographing a page: keep it private unless it is yours to share.",
  "AI-generated images are marked \"AI-generated\" on the image itself. Don't remove or hide that mark, and don't present an AI image as a real photograph of your cooking.",
  "Don't add anything unlawful, hateful, harassing, sexually explicit, dangerous (including unsafe food-handling advice), or that impersonates someone else.",
  "ConjureOS LLC may review, edit, hide or remove any content, and may suspend or remove your access to Recipes, at any time and for any reason, including a breach of these terms. Removing your access to Recipes does not affect the rest of your ConjureOS account.",
  "When you use an AI feature, what you give it is sent through ConjureOS to an AI provider. Making or improving a photo goes to OpenAI: your image prompts, and any image you ask to edit. Every other AI feature, such as turning text or photos into a recipe or checking a recipe, goes to Anthropic, or to your own AI provider if you have added a key in ConjureOS Settings. Anthropic does not train its models on it.",
  "Recipes and nutrition information are provided for general information only, and anything the AI writes or estimates, including nutrition figures, can be wrong. Check ingredients for allergies and cook food safely; ConjureOS LLC is not responsible for the outcome of any recipe.",
  "To report content that breaks these terms or infringes your rights, use Report in ConjureOS or email abuse@conjureos.com. Copyright notices follow the ConjureOS DMCA policy (www.conjureos.com/dmca.html).",
  "We may update these terms. If we do, Recipes will ask you to accept the new version before you add more content.",
];

// ── the gate ────────────────────────────────────────────────────────────

let acceptedVersion: string | null = null;
let known = false;
/** Set by App: shows the terms sheet, resolves true on accept, false on decline. */
let opener: (() => Promise<boolean>) | null = null;
/** Set by recipesApi: what the server says this person accepted. Throws when it cannot say. */
let lookup: (() => Promise<string | null>) | null = null;
/** The question on screen, so a second write waits for the same answer. */
let asking: Promise<boolean> | null = null;

/** What the server says the user accepted (from `myRole`). */
export function setAcceptedTermsVersion(version: string | null): void {
  acceptedVersion = version;
  known = true;
}

export function registerTermsOpener(fn: (() => Promise<boolean>) | null): void {
  opener = fn;
}

export function registerTermsLookup(fn: () => Promise<string | null>): void {
  lookup = fn;
}

export function hasAcceptedCurrentTerms(): boolean {
  return acceptedVersion === TERMS_VERSION;
}

/** They said yes to an earlier version, so this is a change to them, not the first time. */
export function hasAcceptedOlderTerms(): boolean {
  return !!acceptedVersion && !hasAcceptedCurrentTerms();
}

export class TermsDeclinedError extends Error {
  constructor() {
    super("You need to accept the Recipes terms before adding recipes or photos.");
    this.name = "TermsDeclinedError";
  }
}

/**
 * Whether the current terms are accepted, asking the server again unless the
 * answer is already yes: the role check at startup may have failed, or they
 * may have been accepted on another device since.
 */
async function accepted(): Promise<boolean> {
  if (!hasAcceptedCurrentTerms() && lookup) {
    try {
      setAcceptedTermsVersion(await lookup());
    } catch (e) {
      if (!known) throw e;
    }
  }
  return hasAcceptedCurrentTerms();
}

function ask(): Promise<boolean> {
  asking ??= opener!().finally(() => (asking = null));
  return asking;
}

/**
 * Before any write that adds content: make sure the current terms are
 * accepted, asking if they aren't. Resolves when they are; throws
 * TermsDeclinedError if the user says no. Outside ConjureOS (no opener) it
 * does nothing — the dev server has no backend to refuse.
 */
export async function ensureTermsAccepted(): Promise<void> {
  if (!opener || (await accepted())) return;
  if (!(await ask())) throw new TermsDeclinedError();
}

/** ConjureOS stops waiting for an action after 30 seconds; the answer has to be out before that. */
const REQUEST_WAIT_MS = 20_000;

/**
 * The same, for something another app or Chat asked for: called before any AI
 * is paid for. Recipes may be running where nobody can see it, so there it
 * says what to do at once. The sheet is left open for when Recipes is opened.
 */
export async function termsForRequest(actionName: string): Promise<void> {
  if (!opener || (await accepted())) return;
  const answer = ask();
  const said = (await onScreen())
    ? await Promise.race([answer, callerGone(actionName), new Promise<null>((r) => setTimeout(() => r(null), REQUEST_WAIT_MS))])
    : null;
  if (said === false) throw new TermsDeclinedError();
  if (!said) throw new Error("Open Recipes, choose Recipe terms under the cog and accept, then ask again.");
}

/**
 * Answers null once ConjureOS says the app that asked has stopped waiting. It has
 * been told "timed out" by then, so a yes to the terms after that must not save
 * the recipe: it asks again, and the person had it twice (live test D8, N7).
 */
function callerGone(actionName: string): Promise<null> {
  return new Promise((resolve) => {
    window.addEventListener("message", function heard(e: MessageEvent) {
      const m = e.data as { type?: unknown; actionName?: unknown } | null;
      if (e.source !== window.parent || m?.type !== "actions.dispatch.expired" || m.actionName !== actionName) return;
      window.removeEventListener("message", heard);
      resolve(null);
    });
  });
}

/**
 * Whether this app can be seen. ConjureOS runs an app another app asks for in
 * a frame parked beside the page, where an observer never sees it cross. The
 * phone parks it in a way that cannot be told from inside.
 */
function onScreen(): Promise<boolean> {
  if (typeof IntersectionObserver === "undefined") return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (seen: boolean) => {
      clearTimeout(late);
      watch.disconnect();
      resolve(seen);
    };
    const watch = new IntersectionObserver((e) => done(e.some((x) => x.isIntersecting)));
    // A page that is not drawn at all (display: none) never hears back.
    const late = setTimeout(() => done(false), 500);
    watch.observe(document.documentElement);
  });
}
