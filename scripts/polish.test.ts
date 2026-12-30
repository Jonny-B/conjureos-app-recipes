/** Polish batch (ConjureOS #1243): no internal id in the footer, saved catalog recipes listed once, one price wording, plain errors. Plain tsx. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { inCategory, withoutSavedTwins } from "../src/features/feedMerge";
import { plainError } from "../src/features/plainError";
import { costLabel } from "../src/hooks/usePhotoActions";
import { purgedText } from "../src/screens/AdminScreen";
import { RecipeDetail } from "../src/screens/RecipeDetail";

let failures = 0;
const ok = (cond: boolean, what: string): void => {
  if (!cond) {
    failures++;
    console.error("FAIL", what);
  }
};

// 2. a saved copy hides its catalog twin, by title, and nothing else.
const cat = [{ title: "Pumpkin Cookies", id: "1" }, { title: "Chili", id: "2" }];
const twin = withoutSavedTwins(cat, [{ title: " pumpkin cookies " }]);
ok(twin.length === 1 && twin[0]!.id === "2", "saved twin is dropped from the catalog side");
ok(withoutSavedTwins(cat, []).length === 2, "no saved recipes keeps the catalog whole");

// Bug hunt D8 R8: in a category, the saved copy stands where its catalog twin was.
{
  const rows = [{ title: "Bean Soup", category: "Soup" }, { title: "Chili", category: "Dinner" }];
  const soup = inCategory(rows, "Soup");
  const fi = (kind: string, title: string, category?: string) => ({ kind, recipe: { title, category } }) as never;
  ok(soup(fi("saved", " bean soup")), "a saved catalog soup is still a soup");
  ok(!soup(fi("saved", "Chili")) && !soup(fi("saved", "My own stew")), "other saved recipes are not");
  ok(soup(fi("catalog", "Leek Soup", "Soup")) && !soup(fi("catalog", "Chili", "Dinner")), "catalog rows go by their own category");
}

// 3. one wording for the price.
ok(costLabel(null, true) === null, "no quote, no price");
ok(costLabel(12, true) === "up to 12 credits", "enhance is a ceiling");
ok(costLabel(8, false) === "8 credits", "generate is exact");

// 4. kernel errors become plain words; our own sentences pass through.
const warn = console.warn;
console.warn = () => {};
const kernel = new Error('Remote action failed (HTTP 413): {"error":"image_quota_exceeded"}');
ok(!/HTTP|\{|error"/.test(plainError(kernel)), "kernel text is not shown");
ok(/photo limit/.test(plainError(kernel)), "quota code has its own line");
ok(/removed/.test(plainError(new Error('Remote action failed (HTTP 403): {"error":"banned"}'))), "banned has its own line");
ok(!/HTTP/.test(plainError(new Error("Remote action failed (HTTP 500): boom"))), "unknown status is generic");
// Bug hunt D11 SB2: what a wipe kept, and why.
const wiped = { recipesDeleted: 3, recipesHeld: 0, imagesRemoved: 2, imagesKept: 0 };
ok(purgedText(wiped) === "Deleted 3 recipe(s) and 2 image file(s).", "nothing kept, nothing said");
ok(/ 1 image file\(s\) were kept, because other people's recipes show them\.$/.test(purgedText({ ...wiped, imagesKept: 1 })), "a photo other people show");
ok(
  /2 recipe\(s\) were kept, because they are under a legal hold for a report\. .*1 image file\(s\) were kept, because those recipes or other people's show them\.$/.test(
    purgedText({ ...wiped, recipesHeld: 2, imagesKept: 1 }),
  ),
  "recipes kept for a report, with their photos",
);
// Bug hunt D8 R17: a sentence the kernel puts a code in front of, and its timeouts.
ok(
  plainError(new Error("ai_consent_denied: Recipes may not send photos to an AI. Change this in Settings, App permissions.")) ===
    "Recipes may not send photos to an AI. Change this in Settings, App permissions.",
  "a refused photo question reads as its sentence, without the code",
);
ok(/^Recipes may send photos/.test(plainError(new Error("ai_consent_late: Recipes may send photos to an AI, but the answer came late. Send it again."))), "so does a late yes");
for (const m of ["actions.invoke timeout", "ai.complete timeout", "timed out"]) {
  ok(plainError(new Error(m)) === "That took too long. Try again.", `"${m}" is not shown as it is`);
}
// Bug hunt D11 review M3: a message the AI declined names a category, which is not for the person who wrote it.
const danger = "If you are in danger or thinking about hurting yourself, please call your local emergency number or a crisis line now (988 in the US), or talk to someone you trust.";
ok(plainError(new Error(`Claude declined this request (self_harm). ${danger}`)) === danger, "someone who may be in danger reads what is for them, and only that");
ok(plainError(new Error("Claude declined this request (cyber).")) === "The AI declined that. Try it a different way.", "any other one says it declined");
for (const said of [
  "This account is suspended for breaking the ConjureOS rules. Think this is a mistake? Write to support@conjureos.com.",
  "Open ConjureOS to read and accept the Terms of Service, then try again.",
]) {
  ok(plainError(new Error(said)) === said, "an account ConjureOS turned away reads why");
}
// Bug hunt D8 L14: what ConjureOS says about who you are, without the address, and with its own way to the switch.
const chose = (where: string) => plainError(new Error(`You chose "Don't allow" for sending who you are to https://x.supabase.co. To change that, open ${where}.`));
const asked = `You chose "Don't allow" when ConjureOS asked if Recipes may know who you are. To change that, open `;
ok(chose("Settings, Apps, App permissions") === `${asked}Settings, Apps, App permissions.`, "a Don't allow says where to change it");
ok(chose("Settings, App permissions") === `${asked}Settings, App permissions.`, "the phone's own way there is kept");
ok(plainError(new Error("You blocked sending your identity to https://x.supabase.co.")) === `${asked}Settings, Apps, App permissions.`, "an older ConjureOS says the same");
ok(
  /nobody answered/.test(plainError(new Error("Sending who you are to https://x.supabase.co wasn't allowed: the question wasn't answered. It is asked again next time."))),
  "a question left unanswered is not called a no",
);
console.warn = warn;
ok(plainError(new Error("Note: this has no title.")) === "Note: this has no title.", "an ordinary sentence with a colon is left alone");
ok(plainError(new Error("Give the recipe a title first.")) === "Give the recipe a title first.", "plain sentence passes through");

// 1. the footer of a saved recipe does not print its internal id.
const saved = {
  title: "Soup", path: "db:3f2a9c1e-0000-4000-8000-123456789abc", slug: "x", difficulty: "easy", cookTime: 10, servings: 2,
  ingredients: ["1 onion"], instructions: ["Cook."], savedAt: "2026-01-01", madeCount: 0, favorite: false,
};
const html = renderToStaticMarkup(
  createElement(RecipeDetail, {
    feed: { kind: "saved", recipe: saved as never, favorite: false },
    onCook: () => {},
    onBack: () => {},
    onToggleFavorite: () => {},
  } as never),
);
ok(!html.includes("db:3f2a9c1e"), "saved recipe footer does not leak db:<uuid>");

if (failures) process.exit(1);
console.log("polish.test: ok");

// recipes-db's own limit codes (orchestrator review): a full block list is a
// 409, so the 429 fallback would not catch it.
{
  const { plainError } = await import("../src/features/plainError");
  const full = plainError(new Error('recipes-db blockAuthor failed (HTTP 409): {"error":"too_many_blocked"}'));
  if (full !== "Your block list is full. Unblock someone first.") throw new Error(`too_many_blocked: got ${full}`);
  const reports = plainError(new Error('recipes-db reportRecipe failed (HTTP 429): {"error":"too_many_reports"}'));
  if (!/reports in a short time/.test(reports)) throw new Error(`too_many_reports: got ${reports}`);
  console.log("polish: recipes-db limit codes pass");
}
