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
