/**
 * The screens, pressed (bug hunt D8): npm run build && npm run test:browser.
 * What each check guards is in its own name; the pretend ConjureOS and
 * recipes-db are in browserHarness.ts.
 */
import { FakeServer, launch, open, openParked, png } from "./browserHarness";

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
const DOWN = new Error("Failed to fetch");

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
  const again = button(page, "Try saving it again");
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
  await button(page, "Try saving it again").waitFor();
  await button(page, /^Back/).click();
  server.failing.clear();
  await page.locator(".browse-list").getByText("Plain Rice").click();
  await button(page, "Try saving it again").click();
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
  ok(answer === "Open Recipes and accept its terms first, then ask again.", "R10 the answer comes back in words", answer);
  ok(Date.now() - began < 3000 && server.aiCalls.length === 0, "R10 at once, and the photo is not read", server.aiCalls);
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
