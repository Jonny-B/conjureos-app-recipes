import { isSignedIn } from "../bridge/whoami";
import { serverErrorCode } from "./refusal";

/**
 * What a person reads when something failed. The kernel carries a remote
 * action's non-2xx body inside the Error message ("Remote action failed
 * (HTTP 413): {"error":"image_quota_exceeded"}"), which is for the console,
 * not the screen. Our own sentences (no status, no JSON) pass through as they
 * are; the raw text goes to the console.
 */
export const PHOTO_LIMIT = "You have reached your photo limit. Remove a photo or try again later.";

const BY_CODE: Record<string, string> = {
  banned: "Your access to Recipes has been removed.",
  image_quota_exceeded: PHOTO_LIMIT,
  terms_required: "Accept the Recipes terms first, then try again.",
  not_your_upload: "This recipe's photo was changed on another screen. Open the recipe again, then try once more.",
  not_found: "That recipe is not available any more.",
  recipe_locked: "This recipe can't be changed right now.",
  recipe_held: "This recipe is kept for a report under a legal hold. It is already out of sight, and nothing here can change or delete it.",
  rate_limited: "That was too many tries in a short time. Try again in a minute.",
  too_many_reports: "You have sent a lot of reports in a short time. Try again later.",
  too_many_blocked: "Your block list is full. Unblock someone first.",
};

const GENERIC = "Something went wrong. Try again.";
const UNREACHABLE = "Could not reach Recipes. Check your connection and try again.";
export const SIGNED_OUT = "You are not signed in to ConjureOS. Sign in, then try again.";

/**
 * What ConjureOS says when it will not tell recipes-db who the person is, in
 * this app's words (ConjureOS's name the server's address). Null for anything else.
 */
function identityError(raw: string): string | null {
  if (/^You (chose "Don't allow" for|blocked) sending/.test(raw)) {
    const where = /open (Settings.*?)\.?$/.exec(raw)?.[1] ?? "Settings, Apps, App permissions";
    return `You chose "Don't allow" when ConjureOS asked if Recipes may know who you are. To change that, open ${where}.`;
  }
  if (/^Sending who you are to .* wasn't allowed/.test(raw)) {
    return "ConjureOS asked if Recipes may know who you are, and nobody answered. Try again and it asks once more.";
  }
  // Offline it cannot make the pass it sends, and says the same as to somebody signed out.
  if (/^Sign in to use this feature/.test(raw)) return isSignedIn() ? UNREACHABLE : SIGNED_OUT;
  return null;
}

/** The AI declined. For someone who may be in danger ConjureOS adds a sentence of
 *  its own, and that is all they read; the rest names a category. */
const DECLINED = /declined this request\b/i;
const DANGER_LINE = /If you are in danger\b.*/is;

const TIMED_OUT = /time(?:d )?out$/i;

export const UNSURE = "That took too long, and may have worked. Check before you try again.";
/** No answer came back in time, so what was asked for may have happened. */
export const mayHaveWorked = (e: unknown): boolean => TIMED_OUT.test(e instanceof Error ? e.message : String(e ?? ""));

export function plainError(e: unknown): string {
  // The kernel puts a code in front of some of its sentences ("ai_consent_denied: ...").
  const raw = (e instanceof Error ? e.message : String(e ?? "")).replace(/^[a-z]+(?:_[a-z]+)+:\s+/, "");
  const identity = identityError(raw);
  if (identity) return identity;
  if (DECLINED.test(raw)) return DANGER_LINE.exec(raw)?.[0].trim() ?? "The AI declined that. Try it a different way.";
  const code = serverErrorCode(e);
  const looksRaw = /HTTP\s*\d{3}|Remote action failed|[{}]|"error"|^TypeError|Failed to fetch|NetworkError|unknown_action|^timed out$|^[\w.]+ timeout$/i.test(raw);
  if (!looksRaw && raw.trim()) return raw;
  try {
    console.warn("[recipes] request failed:", raw);
  } catch {
    /* no console */
  }
  if (code && BY_CODE[code]) return BY_CODE[code]!;
  if (/Failed to fetch|NetworkError/i.test(raw)) return UNREACHABLE;
  if (TIMED_OUT.test(raw)) return "That took too long. Try again.";
  const status = /HTTP\s*(\d{3})/i.exec(raw)?.[1];
  if (status === "401") return "Sign in to ConjureOS to do that.";
  if (status === "403") return "You are not allowed to do that.";
  if (status === "413") return "That file is too large. Try a smaller one.";
  if (status === "429") return BY_CODE.rate_limited!;
  return GENERIC;
}
