/**
 * The screens, pressed (bug hunt D8): npm run build && npm run test:browser.
 * What each check guards is in its own name; the pretend ConjureOS and
 * recipes-db are in browserHarness.ts.
 */
import { FakeServer, kernelError, launch, open, openParked, png } from "./browserHarness";

let pass = 0;
const failed: string[] = [];
const ok = (cond: boolean, what: string, detail: unknown = ""): void => {
  if (cond) pass++;
  else failed.push(`${what}${detail === "" ? "" : `: ${JSON.stringify(detail)}`}`);
};

const browser = await launch();
if (!browser) process.exit(0);

/** One flow. A step that never becomes possible fails it by name, and the rest still run. */
async function flow(name: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (e) {
    failed.push(`${name} stopped: ${String((e as Error).message ?? e).split("\n").slice(0, 3).join(" ")}`);
  }
}
const button = (page: any, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });

const COOKIES = {
  title: "Oat Cookies", difficulty: "easy", cookTime: 30, servings: 36, summary: "Chewy.",
  ingredients: ["3 cups oats"], instructions: [`Mix. ${"Stir it well. ".repeat(40)}`],
};

/** Write a recipe and land on its card. */
async function writeOne(server: FakeServer, page: any): Promise<void> {
  server.aiAnswer = COOKIES;
  await button(page, "Add a recipe").click();
  await button(page, "Write it").click();
  await page.locator("textarea").first().fill("oat cookies, makes 36");
  await button(page, "Structure with AI").click();
  await page.locator(".recipe-card h3").waitFor({ timeout: 5000 });
}

await flow("the card's fields", async () => {
  const server = new FakeServer();
  const page = await open(browser, server);
  await writeOne(server, page);
  ok((await page.locator(".recipe-card").innerText()).toLowerCase().includes("36 servings"), "R7 a batch of 36 says 36 servings");
  await button(page, "Edit").click();
  const servings = page.getByLabel("Servings");
  await servings.fill("30");
  await servings.blur();

  // R13: a step the AI wrote long can still be added to.
  await page.locator(".edit-line .editable").nth(1).click();
  const step = page.locator("textarea.inline-edit");
  await step.press("End");
  await step.press("Control+End");
  await step.pressSequentially(" Cool.");
  ok((await step.inputValue()).endsWith(" Cool."), "R13 a step over 400 characters takes more text", (await step.inputValue()).slice(-20));
  await step.blur();

  await button(page, "Save recipe").click();
  await page.getByText("Saved to your Recipes").waitFor({ timeout: 5000 });
  ok(server.rows[0]?.servings === 30, "R7 the servings typed on the card are what is saved", server.rows[0]?.servings);
  ok(server.rows[0]?.ingredients[0] === "3 cups oats", "R7 changing the servings leaves the amounts", server.rows[0]?.ingredients);
  ok(page.errors.length === 0, "no page errors", page.errors);
  await page.context().close();
});

/** Choose a file through the button that asks for one. */
async function choose(page: any, press: () => Promise<void>, base64: string): Promise<void> {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), press()]);
  await chooser.setFiles({ name: "dish.png", mimeType: "image/png", buffer: Buffer.from(base64, "base64") });
}

await flow("a see-through picture", async () => {
  const server = new FakeServer();
  const page = await open(browser, server);
  await writeOne(server, page);
  await choose(page, () => button(page, "Upload a photo").click(), png([0, 0, 0, 0]));
  await page.locator(".image-picker-preview img").waitFor();
  const { mediaType, data } = server.log.find((c) => c.action === "uploadImage")!.params.image;
  const rgb = await page.evaluate(async (src: string) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(4, 4, 1, 1).data].slice(0, 3);
  }, `data:${mediaType};base64,${data}`);
  ok(rgb.every((v: number) => v > 250), "R15 a see-through picture gets a white background, not black", rgb);
  await page.context().close();
});

await flow("a recipe another app adds while Recipes is open", async () => {
  const server = new FakeServer();
  const page = await open(browser, server);
  await page.getByRole("tab", { name: /^My recipes/ }).click();
  await page.getByText(/haven't saved any recipes/).waitFor();
  const added = await page.evaluate(`window.__handlers.addRecipe({ title: "Granola", difficulty: "easy", cookTime: 30, servings: 4, ingredients: ["3 cups oats"], instructions: ["Bake."] }).then((r) => r.slug, (e) => e.message)`);
  ok(server.rows.length === 1, "it is saved", added);
  await page.locator(".browse-list").getByText("Granola").waitFor({ timeout: 3000 }).catch(() => {});
  ok(await page.locator(".browse-list").getByText("Granola").isVisible().catch(() => false), "N6 and My recipes shows it without being opened again");
  await page.context().close();
});

/** A server with a small catalog: soups, and enough dinners to scroll past. */
function withCatalog(): FakeServer {
  const server = new FakeServer();
  server.row({ title: "Bean Soup", category: "Soup", owner: "catalog", ingredients: ["1 can beans"], instructions: ["Heat the beans."] });
  for (let i = 10; i < 40; i++) server.row({ title: `Dinner ${i}`, category: "Dinner", owner: "catalog" });
  return server;
}

await flow("saving a catalog soup", async () => {
  const server = withCatalog();
  const page = await open(browser, server);
  await button(page, /^Soup/).click();
  await page.locator(".browse-list").getByText("Bean Soup").click();
  await button(page, "More actions").click();
  await button(page, "Save to my recipes").click();
  await button(page, /^Back/).click();
  ok(server.rows.some((r) => r.owner === "me" && r.title === "Bean Soup"), "the soup was saved");
  ok((await page.locator(".browse-list").getByText("Bean Soup").count()) === 1, "R8 a saved soup is still in Soup, once");
  await page.context().close();
});

/** Tick every step of the cook that is open. */
async function tickSteps(page: any): Promise<void> {
  for (const step of await page.locator(".step-row").all()) await step.click();
}

const DOWN = new Error("Failed to fetch");
const NOT_ALLOWED = kernelError(
  "ACTION_BLOCKED",
  `You chose "Don't allow" for sending who you are to https://recipes.test. To change that, open Settings, Apps, App permissions.`,
);
const WHY = `You chose "Don't allow" when ConjureOS asked if Recipes may know who you are. To change that, open Settings, Apps, App permissions.`;

await flow("after Don't allow", async () => {
  const server = withCatalog();
  server.row({ title: "My Stew", owner: "me", favorite: true });
  server.refused = NOT_ALLOWED;
  const page = await open(browser, server);
  const said = () => page.getByText(WHY, { exact: false }).first();
  await said().waitFor();
  ok((await page.locator("body").innerText()).split(WHY).length === 2, "L14 All says why the person's own recipes are missing, once");
  for (const [tab, wrong] of [["My recipes", "You haven't saved"], ["Favorites", "No favorites yet"]] as const) {
    await page.getByRole("tab", { name: tab }).click();
    ok(await said().isVisible(), `L14 ${tab} says why`);
    ok((await page.getByText(wrong).count()) === 0 && (await button(page, "Try again").isVisible()), `L14 ${tab} does not say there are none, and has Try again`);
  }

  // A tap that failed: save a catalog recipe, then let it through.
  await page.getByRole("tab", { name: "All" }).click();
  await page.locator(".browse-list").getByText("Bean Soup").click();
  await button(page, "More actions").click();
  await button(page, "Save to my recipes").click();
  await page.locator(".action-error").getByText(WHY).waitFor();
  const dismiss = await button(page, "Dismiss").boundingBox();
  ok(dismiss.height >= 44 && dismiss.width >= 44, "nit 6 Dismiss is big enough to hit", dismiss);
  ok(!/, 0\.|\/ 0\./.test(await page.locator(".action-error").evaluate((e: Element) => getComputedStyle(e).backgroundColor)), "S2 nothing shows through the message");
  server.refused = null;
  await button(page, "Try again").click();
  await page.locator(".action-error").waitFor({ state: "detached" });
  ok(server.rows.some((r) => r.owner === "me" && r.title === "Bean Soup"), "L14 Try again saves it");
  await button(page, "Back").click();
  await page.getByText("My Stew").first().waitFor();
  ok((await said().count()) === 0, "L14 and once it goes through, the reason is gone from the list");
  await page.locator(".browse-list").getByText("My Stew").click();
  server.failing.set("markCooked", new Error("timed out"));
  await button(page, "More actions").click();
  await button(page, "I made this").click();
  await page.locator(".action-error").getByText("may have worked").waitFor();
  ok((await button(page, "Try again").count()) === 0, "nit 3 what may have worked is not offered again");
  await page.context().close();
});

await flow("offline, or signed out", async () => {
  const GENERAL = "Sign in to use this feature - it talks to the app's backend on your behalf.";
  // ConjureOS's own reason for an account it turned away comes under the same code, and is shown as it is.
  const held = "This account is suspended for breaking the ConjureOS rules. Think this is a mistake? Write to support@conjureos.com.";
  for (const [signedIn, said, words] of [
    [true, GENERAL, "Could not reach Recipes. Check your connection and try again."],
    [false, GENERAL, "You are not signed in to ConjureOS. Sign in, then try again."],
    [true, held, held],
  ] as const) {
    const server = withCatalog();
    server.signedIn = signedIn;
    server.refused = kernelError("REQUIRES_AUTH", said);
    const page = await open(browser, server);
    await page.locator(".browse-list").getByText("Bean Soup").click();
    await button(page, "More actions").click();
    await button(page, "Save to my recipes").click();
    ok(await page.locator(".action-error").getByText(words).waitFor().then(() => true, () => false), `L23 ${said === held ? "an account ConjureOS turned away" : signedIn ? "signed in and offline" : "signed out"} is told so`);
    await page.context().close();
  }
});

await flow("a chef's and an admin's lists that do not load", async () => {
  const server = new FakeServer();
  server.role = "admin";
  for (const a of ["chefFeed", "adminListUsers", "adminListRecipes", "listBlocked"]) server.failing.set(a, DOWN);
  const page = await open(browser, server);
  await button(page, "Studio").click();
  await button(page, "Try again").waitFor();
  ok((await page.getByText("No recipes published yet").count()) === 0, "L14 Studio does not say there are none");
  await button(page, "Admin").click();
  await button(page, "Try again").waitFor();
  ok((await page.locator(".admin-screen .spinner").count()) === 0, "L14 Admin does not wait for ever");
  server.failing.clear();
  await button(page, "Try again").click();
  await button(page, "Try again").waitFor({ state: "detached" });
  server.failing.set("listBlocked", DOWN);
  await button(page, "Settings").click();
  await button(page, /Blocked authors/).click();
  await page.getByRole("dialog").getByRole("button", { name: "Try again" }).waitFor();
  await page.context().close();
});

await flow("cooking a recipe that is already saved", async () => {
  const server = withCatalog();
  let page = await open(browser, server);
  await page.locator(".browse-list").getByText("Bean Soup").click();
  await button(page, "Cook this").first().click();
  await page.locator(".check-row").first().click();
  await button(page, /^Back/).click();
  await button(page, "More actions").click();
  await button(page, "Save to my recipes").click();
  await button(page, "More actions").click();
  await page.getByText("In your recipes").waitFor();
  await page.keyboard.press("Escape");
  await button(page, "Cook this").first().click();
  ok((await page.locator(".check-row.checked").count()) === 1, "L17 what was gathered before saving is still ticked");
  await tickSteps(page);
  await button(page, "Mark as made").click();
  await page.getByText("Marked as made.").waitFor();
  const mine = server.rows.filter((r) => r.owner === "me");
  ok(mine.length === 1 && mine[0]!.madeCount === 1, "L17 it is counted on the saved recipe, and not saved twice", mine);
  await page.context().close();

  // The same for a dish the AI wrote, saved from its card.
  const wrote = new FakeServer();
  page = await open(browser, wrote);
  wrote.aiAnswer = { recipes: [COOKIES, { ...COOKIES, title: "Two" }, { ...COOKIES, title: "Three" }] };
  await button(page, "Add a recipe").click();
  await button(page, "Describe a dish").click();
  await page.locator("textarea").fill("cookies");
  await button(page, "Create recipe").click();
  const card = page.locator(".recipe-card").first();
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await card.getByText("Saved ✓").waitFor();
  await card.getByRole("button", { name: "Cook this" }).click();
  await tickSteps(page);
  await button(page, "Mark as made").click();
  await page.getByText("Marked as made.").waitFor();
  ok(wrote.rows.length === 1 && wrote.rows[0]!.madeCount === 1, "L17 nor is a described one", wrote.rows);
  await page.context().close();
});

await flow("a recipe that does not load", async () => {
  const server = withCatalog();
  const page = await open(browser, server);
  server.failing.set("catalogGet", new Error("down"));
  const last = page.locator(".browse-list").getByText("Dinner 39");
  await last.scrollIntoViewIfNeeded();
  await last.click();
  const again = button(page, "Try again");
  await again.waitFor();
  ok((await page.locator(".detail-screen").count()) === 0, "R9 a recipe with no ingredients or steps is not opened");
  ok(await page.getByText("This recipe could not be loaded").isVisible(), "R9 it says it could not be loaded");
  const box = await again.boundingBox();
  ok(!!box && box.y >= 0 && box.y < 844, "R9 the message is in sight from the bottom of the list", box);
  server.failing.clear();
  await again.click();
  await page.locator(".detail-screen").getByText("2 cups flour").waitFor();
  ok((await page.getByText("This recipe could not be loaded").count()) === 0, "R9 Try again opens it and the message goes");
  await page.context().close();
});

/** Hold every AI answer until the returned function is called. */
function holdAi(server: FakeServer): () => void {
  let go = () => {};
  server.aiGate = new Promise((r) => (go = r));
  return go;
}
const count = (server: FakeServer, action: string) => server.log.filter((c) => c.action === action).length;

await flow("a photo made around a save", async () => {
  const server = new FakeServer();
  const page = await open(browser, server);
  await writeOne(server, page);
  let release = holdAi(server);
  await button(page, /^Generate with AI/).click();
  await page.getByText("Generating a photo").waitFor();
  ok(await button(page, "Save recipe").isDisabled(), "R3 Save waits while a photo is being made");
  release();
  await page.locator(".image-picker-preview img").waitFor();
  ok((await button(page, /^Enhance with AI/).count()) === 0, "R14 an AI picture is not offered to Enhance");
  await button(page, "Save recipe").click();
  await page.getByText("Saved to your Recipes").waitFor();

  release = holdAi(server);
  await button(page, /^Regenerate with AI/).click();
  await page.getByText("You can save when the photo is ready.").waitFor();
  release();
  await page.getByText("What you changed is not saved.").waitFor();
  ok((await page.getByText("Saved to your Recipes").count()) === 0, "R3 a photo added after Save takes the card back to unsaved");
  await button(page, "Save changes").click();
  await page.getByText("Saved to your Recipes").waitFor();
  const shown = await page.locator(".image-picker-preview img").getAttribute("src");
  ok(server.rows.length === 1, "R11 saving again updates the same recipe", server.rows.length);
  ok(server.rows[0]!.imageUrl === shown, "R3 and the new photo is on it", server.rows[0]);

  await button(page, "Remove").click();
  await button(page, "Save changes").click();
  await page.getByText("Saved to your Recipes").waitFor();
  ok(server.rows[0]!.imageUrl === null, "R11 a photo taken off after a save is taken off the recipe", server.rows[0]!.imageUrl);
  await page.context().close();
});

await flow("words changed after a save", async () => {
  const server = new FakeServer();
  const page = await open(browser, server);
  await writeOne(server, page);
  await button(page, "Edit").click();
  await button(page, "Save recipe").click();
  await page.getByText("Saved to your Recipes").waitFor();
  await page.locator(".recipe-card h3 .editable").click();
  await page.locator("input.inline-edit[type=text]").fill("Better Cookies");
  await page.keyboard.press("Enter");
  await button(page, "Save changes").click();
  await page.getByText("Saved to your Recipes").waitFor();
  ok(server.rows.length === 1 && server.rows[0]!.title === "Better Cookies", "R11 an edit after Save changes the saved recipe", server.rows.map((r) => r.title));
  await page.context().close();
});

await flow("typing while the AI tidies", async () => {
  const server = new FakeServer();
  const page = await open(browser, server);
  await writeOne(server, page);
  await button(page, "Edit").click();
  await page.locator(".edit-line .editable").first().click();
  await page.locator("input.inline-edit[type=text]").fill("4 cups oats");
  await page.keyboard.press("Enter");
  const release = holdAi(server);
  server.aiAnswer = { ...COOKIES, ingredients: ["4 cups rolled oats"] };
  await button(page, "Verify & tidy with AI").click();
  await page.getByText("Verifying…").waitFor();
  ok((await page.locator(".recipe-card .editable, .recipe-card .inline-edit").count()) === 0, "R12 nothing can be typed that the tidy would throw away");
  release();
  await page.getByText("4 cups rolled oats").waitFor();
  await page.context().close();
});

await flow("a paid photo that could not be uploaded", async () => {
  const server = new FakeServer();
  const page = await open(browser, server);
  await writeOne(server, page);
  server.failing.set("uploadImage", DOWN);
  await button(page, /^Generate with AI/).click();
  const again = button(page, "Add it to the recipe");
  await again.waitFor();
  ok(server.aiCalls.filter((c) => c === "generate").length === 1, "one photo was paid for");
  await again.click();
  await again.waitFor();
  server.failing.clear();
  await again.click();
  await page.locator(".image-picker-preview img").waitFor();
  ok(server.aiCalls.filter((c) => c === "generate").length === 1, "R4 saving it again does not pay again", server.aiCalls);
  ok((await again.count()) === 0, "R4 and the offer goes once it is saved");

  server.room = false;
  await button(page, /^Regenerate with AI/).click();
  await page.getByText("You have reached your photo limit").waitFor();
  ok(server.aiCalls.filter((c) => c === "generate").length === 1, "R4 with no room left, nothing is paid for");
  await page.context().close();
});

await flow("a paid photo on a saved recipe", async () => {
  const server = new FakeServer();
  server.row({ title: "Plain Rice" });
  const page = await open(browser, server);
  await page.locator(".browse-list").getByText("Plain Rice").click();
  server.failing.set("update", DOWN);
  await button(page, "More actions").click();
  await button(page, /^Generate AI photo/).click();
  await button(page, "Add it to the recipe").waitFor();
  await button(page, /^Back/).click();
  server.failing.clear();
  await page.locator(".browse-list").getByText("Plain Rice").click();
  await button(page, "Add it to the recipe").click();
  await page.locator(".recipe-cover img").waitFor();
  ok(!!server.rows[0]!.imageUrl && count(server, "uploadImage") === 1, "R4 it is still offered after leaving the recipe, and uploaded once", count(server, "uploadImage"));
  await page.context().close();
});

await flow("your own photo under an AI one", async () => {
  const server = new FakeServer();
  const mine = server.photo("mine.jpg");
  const row = server.row({ title: "Plain Rice", imageUrl: mine });
  let page = await open(browser, server);
  await page.locator(".browse-list").getByText("Plain Rice").click();
  await button(page, "More actions").click();
  await button(page, /^Enhance this photo with AI/).click();
  await button(page, "Use my original").waitFor();
  const enhanced = row.imageUrl!;
  ok(/\/ai-/.test(enhanced) && server.images.has(mine), "the enhanced photo is on the recipe and the person's own is kept");
  await page.context().close();

  // Tomorrow, or on another device.
  page = await open(browser, server);
  await page.locator(".browse-list").getByText("Plain Rice").click();
  ok((await page.getByText("Not quite your dish?").count()) === 0, "the question is only asked right after enhancing");
  await button(page, "More actions").click();
  await button(page, "Use my original photo").click();
  await page.waitForFunction((u: string) => document.querySelector<HTMLImageElement>(".recipe-cover img")?.src === u, mine);
  ok(row.imageUrl === mine && server.images.has(mine) && !server.images.has(enhanced), "R1 the original goes back on, on another day", row);
  await button(page, "More actions").click();
  ok((await button(page, "Use my original photo").count()) === 0, "R1 and there is nothing left to put back");
  await page.context().close();
});

await flow("a photo enhanced before the first save", async () => {
  const server = new FakeServer();
  const page = await open(browser, server);
  await writeOne(server, page);
  await choose(page, () => button(page, /^Upload & enhance with AI/).click(), png([200, 120, 60, 255]));
  await button(page, "Use my original").waitFor();
  await button(page, "Save recipe").click();
  await page.getByText("Saved to your Recipes").waitFor();
  const row = server.rows[0]!;
  ok(!!row.imageOriginal && !/\/ai-/.test(row.imageOriginal) && /\/ai-/.test(row.imageUrl!), "R1 the saved recipe knows the original", row);
  await button(page, "Use my original").click();
  await button(page, "Save changes").click();
  await page.getByText("Saved to your Recipes").waitFor();
  ok(row.imageUrl !== null && !/\/ai-/.test(row.imageUrl) && server.images.has(row.imageUrl), "R1 and it can still be used after saving", row);
  await page.context().close();
});

/** Write a recipe, save it, and leave the card open, ready to be changed. */
async function writeAndSave(server: FakeServer, page: any): Promise<void> {
  await writeOne(server, page);
  await button(page, "Edit").click();
  await button(page, "Save recipe").click();
  await page.getByText("Saved to your Recipes").waitFor();
}
const changeTitle = async (page: any, to: string) => {
  await page.locator(".recipe-card h3 .editable").click();
  await page.locator("input.inline-edit[type=text]").fill(to);
  await page.keyboard.press("Enter");
};
const paidFor = (server: FakeServer) => server.aiCalls.filter((c) => c !== "complete").length;

await flow("a card left open while the phone adds a photo", async () => {
  const server = new FakeServer();
  const page = await open(browser, server);
  await writeAndSave(server, page);
  const row = server.rows[0]!;
  const phone = server.photo("phone.jpg");
  server.setPhoto(row, phone);
  await changeTitle(page, "Better Cookies");
  await button(page, "Save changes").click();
  await page.getByText("Saved to your Recipes").waitFor();
  ok(row.title === "Better Cookies" && row.imageUrl === phone && server.images.has(phone), "M2 saving the title leaves the phone's photo", row);
  ok((await page.locator(".image-picker-preview img").getAttribute("src")) === phone, "M2 and the card then shows it");

  // The phone replaces it again, and this card takes off the photo it was showing.
  const newer = server.photo("newer.jpg");
  server.setPhoto(row, newer);
  await button(page, "Remove").click();
  await button(page, "Save changes").click();
  await page.getByText("changed on another screen").waitFor();
  ok(row.imageUrl === newer && server.images.has(newer), "M2 a photo this card never showed is not taken off", row);
  ok((await page.locator(".image-picker-preview img").getAttribute("src")) === newer, "M2 and it is shown");
  await page.context().close();
});

await flow("a chef post open in two places", async () => {
  const server = new FakeServer();
  server.role = "chef";
  const row = server.row({ title: "My Stew", chefFeatured: true });
  const page = await open(browser, server);
  await page.getByRole("button", { name: "Studio" }).click();
  await page.locator(".studio-screen").getByText("My Stew").click();
  await page.locator(".recipe-card h3").waitFor();
  const newer = server.photo("newer.jpg");
  server.setPhoto(row, newer);
  await button(page, "Edit").click();
  await changeTitle(page, "Our Stew");
  await button(page, "Update recipe").click();
  await page.getByText("Published as Chef Payson").waitFor();
  ok(row.title === "Our Stew" && row.imageUrl === newer && server.images.has(newer), "M2 the chef's stale card leaves the newer photo", row);
  await page.context().close();
});

await flow("use my original on a screen left behind", async () => {
  const server = new FakeServer();
  const mine = server.photo("mine.jpg");
  const row = server.row({ title: "Plain Rice", imageUrl: server.photo("ai-1.jpg"), imageOriginal: mine });
  const page = await open(browser, server);
  await page.locator(".browse-list").getByText("Plain Rice").click();
  const phone = server.photo("phone.jpg");
  server.setPhoto(row, phone);
  await button(page, "More actions").click();
  await button(page, "Use my original photo").click();
  await page.getByText("changed on another screen").waitFor();
  ok(row.imageUrl === phone && server.images.has(phone), "M2 the newer photo stays", row);
  await page.waitForFunction((u: string) => document.querySelector<HTMLImageElement>(".recipe-cover img")?.src === u, phone);
  ok(true, "M2 and is what the recipe shows");

  const newest = server.photo("newest.jpg");
  server.setPhoto(row, newest);
  await button(page, "More actions").click();
  await button(page, "Remove photo").click();
  await page.waitForFunction((u: string) => document.querySelector<HTMLImageElement>(".recipe-cover img")?.src === u, newest);
  ok(row.imageUrl === newest && server.images.has(newest), "M2 nor is a photo taken off that this screen never showed", row);
  await page.context().close();
});

await flow("a photo that did not load, then another one", async () => {
  const server = new FakeServer();
  const old = server.photo("old.jpg");
  const row = server.row({ title: "Plain Rice", imageUrl: old, imageOriginal: null });
  // Gone from storage while the recipe still names it, as when a phone has just replaced it.
  server.images.delete(old);
  const page = await open(browser, server);
  await page.locator(".browse-list").getByText("Plain Rice").click();
  await page.locator(".recipe-cover .plate:not(.plate--photo)").waitFor();
  server.setPhoto(row, server.photo("next.jpg"));
  await button(page, "More actions").click();
  await button(page, "Remove photo").click();
  await page.waitForFunction((u: string) => document.querySelector<HTMLImageElement>(".recipe-cover img")?.src === u, row.imageUrl!);
  ok(row.imageUrl!.endsWith("next.jpg"), "a photo that loads is shown after one that did not");
  await page.context().close();
});

await flow("a double tap on Generate", async () => {
  // The role check at startup failed, so the first tap asks the server again.
  let server = new FakeServer();
  server.failing.set("myRole", new Error("down"));
  let page = await open(browser, server);
  await writeOne(server, page);
  server.failing.clear();
  await button(page, /^Generate with AI/).dblclick();
  await page.locator(".image-picker-preview img").waitFor();
  await page.waitForTimeout(300);
  ok(paidFor(server) === 1, "M4 one photo is paid for", server.aiCalls);
  await page.context().close();

  // The terms are not accepted yet: one yes makes one photo.
  server = new FakeServer();
  server.terms = null;
  page = await open(browser, server);
  await writeOne(server, page);
  await button(page, /^Generate with AI/).evaluate((b: HTMLButtonElement) => (b.click(), b.click()));
  await button(page, "I accept").click();
  await page.locator(".image-picker-preview img").waitFor();
  await page.waitForTimeout(300);
  ok(paidFor(server) === 1, "M4 one yes to the terms makes one photo", server.aiCalls);
  await page.context().close();
});

const backToRecipes = (page: any) => button(page, "Back to recipes").click();
const openMine = (page: any, title: string) => page.locator(".browse-list").getByText(title).click();
const addPhoto = (page: any) => button(page, "Add it to the recipe");

await flow("leaving a saved card with a paid photo", async () => {
  // The upload failed.
  let server = new FakeServer();
  let page = await open(browser, server);
  await writeAndSave(server, page);
  server.failing.set("uploadImage", DOWN);
  await button(page, /^Generate with AI/).click();
  await addPhoto(page).waitFor();
  await backToRecipes(page);
  server.failing.clear();
  await openMine(page, "Oat Cookies");
  await addPhoto(page).click();
  await page.locator(".recipe-cover img").waitFor();
  ok(!!server.rows[0]!.imageUrl && paidFor(server) === 1, "S1 a photo that failed to upload is offered on the recipe", server.aiCalls);
  await page.context().close();

  // Back while it is still being made.
  server = new FakeServer();
  page = await open(browser, server);
  await writeAndSave(server, page);
  let release = holdAi(server);
  await button(page, /^Generate with AI/).click();
  await page.getByText("Generating a photo").waitFor();
  await backToRecipes(page);
  release();
  await openMine(page, "Oat Cookies");
  await addPhoto(page).click();
  await page.locator(".recipe-cover img").waitFor();
  ok(!!server.rows[0]!.imageUrl && paidFor(server) === 1, "S1 so is one that was still being made", server.aiCalls);
  await page.context().close();

  // It arrived on the card, and the card was left without Save changes.
  server = new FakeServer();
  page = await open(browser, server);
  await writeAndSave(server, page);
  await button(page, /^Generate with AI/).click();
  await page.locator(".image-picker-preview img").waitFor();
  ok((await addPhoto(page).count()) === 0, "S1 on the card there is nothing to add");
  await backToRecipes(page);
  await openMine(page, "Oat Cookies");
  await addPhoto(page).click();
  await page.locator(".recipe-cover img").waitFor();
  ok(!!server.rows[0]!.imageUrl && paidFor(server) === 1 && count(server, "uploadImage") === 1, "S1 and one the card was left with", server.rows[0]);
  await page.context().close();

  // Saved with the card, there is nothing left to offer.
  server = new FakeServer();
  page = await open(browser, server);
  await writeAndSave(server, page);
  await button(page, /^Generate with AI/).click();
  await page.locator(".image-picker-preview img").waitFor();
  await button(page, "Save changes").click();
  await page.getByText("Saved to your Recipes").waitFor();
  await backToRecipes(page);
  await openMine(page, "Oat Cookies");
  await page.locator(".recipe-cover img").waitFor();
  ok((await addPhoto(page).count()) === 0, "S1 a saved one is not offered again");
  await page.context().close();
});

await flow("leaving a recipe while its photo is made", async () => {
  const server = new FakeServer();
  server.row({ title: "Plain Rice" });
  server.row({ title: "Red Beans" });
  const page = await open(browser, server);
  await openMine(page, "Plain Rice");
  const release = holdAi(server);
  await button(page, "More actions").click();
  await button(page, /^Generate AI photo/).click();
  await page.getByText("Generating a photo").waitFor();
  await button(page, /^Back/).click();

  await openMine(page, "Red Beans");
  ok((await page.getByText("Generating a photo").count()) === 0, "L18 another recipe is not said to have one");
  await button(page, /^Back/).click();

  await openMine(page, "Plain Rice");
  ok(await page.getByText("Generating a photo").isVisible(), "L18 coming back, the recipe says its photo is being made");
  await button(page, "More actions").click();
  ok(await button(page, /^Generate AI photo/).isDisabled(), "L18 and does not sell another");
  release();
  await page.locator(".recipe-cover img").waitFor();
  ok(!!server.rows[0]!.imageUrl && paidFor(server) === 1, "L18 it appears when it is ready, paid for once", server.aiCalls);
  await page.context().close();
});

await flow("an admin and someone's photo", async () => {
  const server = new FakeServer();
  server.role = "admin";
  const theirs = server.photo("theirs.jpg");
  const row = server.row({ title: "Plain Rice", owner: "someone", imageUrl: theirs });
  const page = await open(browser, server);
  await page.getByRole("button", { name: "Admin" }).click();
  await page.getByRole("tab", { name: "Recipes" }).click();
  await button(page, /^Enhance/).click();
  await button(page, "Original").waitFor();
  ok(/\/ai-/.test(row.imageUrl!) && server.images.has(theirs), "R1 an admin's AI photo keeps the person's own", row);
  await page.reload();
  await page.getByRole("button", { name: "Admin" }).click();
  await page.getByRole("tab", { name: "Recipes" }).click();
  await button(page, "Original").click();
  await button(page, "Original").waitFor({ state: "detached" });
  ok(row.imageUrl === theirs, "R1 and it can be put back later", row);

  const newer = server.photo("newer.jpg");
  server.setPhoto(row, newer);
  await button(page, "Remove photo").click();
  await page.getByText("changed on another screen").waitFor();
  ok(row.imageUrl === newer && server.images.has(newer), "M2 an admin takes off only the photo they were looking at", row);
  await page.context().close();
});

await flow("an admin paging through people", async () => {
  const server = new FakeServer();
  server.role = "admin";
  server.users = Array.from({ length: 120 }, (_, i) => ({ userId: `u${i}`, test: i % 5 === 0 }));
  const page = await open(browser, server);
  await page.getByRole("button", { name: "Admin" }).click();
  await button(page, /^Show more/).click();
  await page.getByText("Person u99", { exact: true }).waitFor();
  await button(page, /^Show more/).click();
  await page.getByText("Person u119", { exact: true }).waitFor();
  const names = await page.getByText(/^Person u/).allTextContents();
  ok(names.length === 96 && new Set(names).size === 96, "R19 everyone is listed, once", names.length);
  ok((await button(page, /^Show more/).count()) === 0, "R19 and the list ends");
  await button(page, "Manage u1@test").click();
  await button(page, /^Delete recipes/).click();
  await page.getByText("Delete all their images").click();
  await button(page, "Delete").click();
  await page.getByText("2 image file(s) were kept, because other people's recipes show them.").waitFor();
  await page.context().close();
});

await flow("a recipe that is kept as it is", async () => {
  const LOCKED = "This recipe can't be changed right now.";
  const sentence = (page: any) => page.getByText(LOCKED, { exact: true });
  const openRice = async (server: FakeServer) => {
    const page = await open(browser, server);
    await openMine(page, "Plain Rice");
    return page;
  };

  // Its author, on the open recipe.
  let server = new FakeServer();
  let row = server.row({ title: "Plain Rice" });
  server.held.add(row.id);
  let page = await openRice(server);
  await button(page, "More actions").click();
  await button(page, "Delete").click();
  await page.locator(".confirm-row .btn.danger").click();
  await sentence(page).waitFor();
  ok(server.rows.length === 1 && (await page.getByRole("heading", { name: "Plain Rice" }).count()) === 1, "SB2 a refused delete says so and the recipe stays open");
  ok((await button(page, "Try again").count()) === 0 && count(server, "delete") === 1, "SB2 and offers no way to ask the same again", count(server, "delete"));
  await button(page, "Dismiss").click();
  await button(page, "Cancel").click();
  await button(page, "Add to favorites").click();
  await button(page, "Remove from favorites").waitFor();
  ok(row.favorite === true, "SB2 it can still be a favourite");
  await page.context().close();

  // A photo is not paid for, whether recipes-db says so when asked or only once a change was refused.
  for (const knows of [true, false]) {
    server = new FakeServer();
    server.roomKnowsHeld = knows;
    row = server.row({ title: "Plain Rice" });
    server.held.add(row.id);
    page = await openRice(server);
    if (!knows) {
      await button(page, "More actions").click();
      await choose(page, () => button(page, "Upload photo").click(), png([10, 120, 60, 255]));
      await sentence(page).waitFor();
    }
    await button(page, "More actions").click();
    await button(page, /^Generate AI photo/).click();
    await sentence(page).waitFor();
    await page.waitForTimeout(300);
    ok(paidFor(server) === 0 && (await addPhoto(page).count()) === 0, `SB2 no photo is paid for (${knows ? "asked" : "remembered"})`, server.aiCalls);
    server.held.clear();
    server.roomKnowsHeld = true;
    if (!knows) {
      await button(page, "More actions").click();
      await choose(page, () => button(page, "Upload photo").click(), png([10, 120, 60, 255]));
      await page.locator(".recipe-cover img").waitFor();
    }
    await button(page, "More actions").click();
    await button(page, /^(Generate|New) AI photo/).click();
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>(".recipe-cover img")?.src.includes("/ai-"));
    ok(paidFor(server) === 1 && /\/ai-/.test(row.imageUrl!), "SB2 and it is made once the recipe can be changed again", row.imageUrl);
    await page.context().close();
  }

  // Kept while its photo was being made: the photo waits, and is put on without paying again.
  server = new FakeServer();
  server.roomKnowsHeld = false;
  row = server.row({ title: "Plain Rice" });
  page = await openRice(server);
  const release = holdAi(server);
  await button(page, "More actions").click();
  await button(page, /^Generate AI photo/).click();
  await page.getByText("Generating a photo").waitFor();
  server.held.add(row.id);
  release();
  await addPhoto(page).click();
  await sentence(page).waitFor();
  await page.waitForTimeout(500);
  ok(count(server, "update") === 2 && count(server, "uploadImage") === 1, "SB2 one press asks once, and nothing asks by itself", server.log.map((c) => c.action));
  await button(page, "More actions").click();
  await button(page, /^Generate AI photo/).click();
  await sentence(page).waitFor();
  ok(paidFor(server) === 1 && (await addPhoto(page).count()) === 1, "SB2 a second one is not paid for, and the first still waits", server.aiCalls);
  server.held.clear();
  await addPhoto(page).click();
  await page.locator(".recipe-cover img").waitFor();
  ok(paidFor(server) === 1, "SB2 and goes on once it can");
  await page.context().close();

  // In the editor, nothing typed is lost.
  server = new FakeServer();
  page = await open(browser, server);
  await writeAndSave(server, page);
  row = server.rows[0]!;
  server.held.add(row.id);
  await changeTitle(page, "Better Cookies");
  await button(page, "Save changes").click();
  await sentence(page).waitFor();
  ok((await page.locator(".recipe-card h3").innerText()).includes("Better Cookies") && row.title === "Oat Cookies", "SB2 a refused save keeps what was typed");
  ok((await button(page, "Try again").count()) === 0 && (await button(page, "Save changes").isEnabled()), "SB2 and Save is there for later");
  await button(page, /^Generate with AI/).click();
  await page.waitForTimeout(300);
  ok(paidFor(server) === 0, "SB2 nor is a photo paid for in the editor", server.aiCalls);
  server.held.clear();
  await button(page, "Save changes").click();
  await page.getByText("Saved to your Recipes").waitFor();
  ok(row.title === "Better Cookies", "SB2 which saves once it can");
  await page.context().close();

  // An admin on somebody else's reads why.
  server = new FakeServer();
  server.role = "admin";
  server.users = [{ userId: "u1" }];
  row = server.row({ title: "Their Pie", owner: "u1" });
  server.held.add(row.id);
  page = await open(browser, server);
  await page.getByRole("button", { name: "Admin" }).click();
  await button(page, "Manage u1@test").click();
  await button(page, /^Delete recipes/).click();
  await page.getByText("Delete all their images").click();
  await button(page, "Delete").click();
  await page.getByText("1 recipe(s) were kept, because they are under a legal hold for a report.").waitFor();
  await page.locator(".admin-screen").getByRole("tab", { name: "Recipes" }).click();
  await button(page, /^AI photo/).click();
  await page.getByText("This recipe is kept for a report under a legal hold.").waitFor();
  ok(paidFor(server) === 0, "SB2 an admin pays for no photo either", server.aiCalls);
  await button(page, "Delete").click();
  await button(page, "Delete recipe").click();
  await page.locator(".action-error").getByText("This recipe is kept for a report under a legal hold.").waitFor();
  ok(server.rows.length === 1 && (await page.getByText("Their Pie").count()) === 1, "SB2 and it stays in the list");
  await page.context().close();
});

await flow("the Studio's list", async () => {
  for (const role of ["chef", "admin"]) {
    const server = new FakeServer();
    server.role = role;
    server.row({ title: "My Stew", chefFeatured: true });
    server.row({ title: "Another Chef's Pie", chefFeatured: true, owner: "someone" });
    const page = await open(browser, server);
    await page.getByRole("button", { name: "Studio" }).click();
    await page.locator(".studio-screen").getByText("My Stew").waitFor();
    const others = await page.locator(".studio-screen").getByText("Another Chef's Pie").count();
    ok(others === (role === "admin" ? 1 : 0), `R19 the Studio lists what ${role === "admin" ? "an admin" : "a chef"} can change`, others);
    await page.context().close();
  }
});

await flow("asked by Chat while parked out of sight", async () => {
  const server = new FakeServer();
  server.terms = null;
  const { page, frame } = await openParked(browser, server);
  const began = Date.now();
  const answer = await frame.evaluate(`Promise.race([
    window.__handlers.importRecipeFromImage({ images: [{ mediaType: "image/png", data: "QUJD" }] }).then(() => "saved", (e) => e.message),
    new Promise((r) => setTimeout(() => r("still waiting"), 5000)),
  ])`);
  ok(answer === "Open Recipes, choose Recipe terms under the cog and accept, then ask again.", "R10 the answer comes back in words", answer);
  ok(Date.now() - began < 3000 && server.aiCalls.length === 0, "R10 at once, and the photo is not read", server.aiCalls);
  await page.context().close();
});

await flow("a double click on Save, with the terms to accept", async () => {
  const server = new FakeServer();
  server.terms = "2026-09-23";
  const page = await open(browser, server, { width: 1280, height: 800 });
  await writeOne(server, page);
  await button(page, "Save recipe").click();
  // The second click lands where Save was, which is now beside the sheet.
  await page.locator(".terms-sheet").waitFor();
  await page.mouse.click(5, 300);
  await page.waitForTimeout(600);
  ok(await page.locator(".terms-sheet").isVisible(), "L33 the terms stay up to be read");
  ok((await page.getByText("You need to accept").count()) === 0, "L33 and nobody is told they said no");
  ok(await page.getByText("These terms have changed since you accepted them").isVisible(), "L7 it says why it asks again");
  await page.locator(".sheet-overlay").click({ position: { x: 5, y: 5 } });
  await page.getByText("You need to accept").waitFor();
  await button(page, "Save recipe").click();
  await button(page, "I accept").click();
  await page.getByText("Saved to your Recipes").waitFor();
  ok(server.rows.length === 1, "L33 and accepting saves it once", server.rows.length);
  await page.context().close();
});

await flow("adding a step and an ingredient", async () => {
  const server = new FakeServer();
  const page = await open(browser, server);
  await writeOne(server, page);
  await button(page, "Edit").click();
  await button(page, "+ Add step").click();
  const line = page.locator(".inline-edit:focus");
  ok((await line.inputValue()) === "" && !!(await line.getAttribute("placeholder")), "L32 a new step starts empty, ready to type in");
  await line.pressSequentially("Bake it.");
  await button(page, "+ Add ingredient").click();
  await page.locator(".inline-edit:focus").pressSequentially("1 egg");
  await page.keyboard.press("Enter");
  await button(page, "+ Add ingredient").click();
  await button(page, "+ Add step").click();
  await button(page, "+ Add step").click();
  ok((await page.locator(".edit-line").count()) === 6, "L32 one empty line at a time", await page.locator(".edit-line").count());
  await button(page, "Done editing").click();
  ok((await page.locator(".recipe-card li").count()) === 4, "L32 a line left empty is not shown as one", await page.locator(".recipe-card li").allInnerTexts());
  await button(page, "Save recipe").click();
  await page.getByText("Saved to your Recipes").waitFor();
  const row = server.rows[0]!;
  ok(row.ingredients.join("|") === "3 cups oats|1 egg" && row.instructions.length === 2 && row.instructions[1] === "Bake it.", "L32 what was typed is saved, and nothing else", row);
  await page.context().close();
});

await flow("Ask the chef, which declines", async () => {
  const danger = "If you are in danger or thinking about hurting yourself, please call your local emergency number or a crisis line now (988 in the US), or talk to someone you trust.";
  const suspended = "This account is suspended for breaking the ConjureOS rules. Think this is a mistake? Write to support@conjureos.com.";
  const server = withCatalog();
  const page = await open(browser, server);
  await page.locator(".browse-list").getByText("Bean Soup").click();
  await button(page, /^(Start cooking|Cook)/).first().click();
  await button(page, "Ask the chef").click();
  for (const [said, shown] of [[`Claude declined this request (self_harm). ${danger}`, danger], [suspended, suspended]] as const) {
    server.failing.set("ai:complete", new Error(said));
    await page.locator(".chef-input input").fill("I had a bad day");
    await button(page, "Send").click();
    const alert = page.locator(".chef-thread [role=alert]");
    await alert.getByText(shown, { exact: true }).waitFor();
    ok((await alert.innerText()).trim() === shown, "M3 only ConjureOS's sentence is shown", await alert.innerText());
  }
  ok(/ONE EXCEPTION.*local emergency number/.test(server.asked.system ?? ""), "M3 the chef is told what to say to someone in danger");
  await page.context().close();
});

await flow("asked by Chat in sight", async () => {
  const server = new FakeServer();
  server.terms = null;
  server.aiAnswer = COOKIES;
  const page = await open(browser, server);
  const answer = page.evaluate(`window.__handlers.importRecipeFromImage({ images: [{ mediaType: "image/png", data: "QUJD" }] }).then((r) => r.title, (e) => e.message)`);
  await button(page, "I accept").click();
  ok((await answer) === "Oat Cookies" && server.rows.length === 1, "R10 in sight, the terms are asked and the recipe is saved", await answer);
  await page.context().close();
});

await browser.close();
if (failed.length) {
  console.error(`screens.browser.test: ${failed.length} failed, ${pass} passed`);
  for (const f of failed) console.error(`  FAIL  ${f}`);
  process.exit(1);
}
console.log(`screens.browser.test: ok (${pass})`);
