/**
 * The screens, pressed (bug hunt D8): npm run build && npm run test:browser.
 * What each check guards is in its own name; the pretend ConjureOS and
 * recipes-db are in browserHarness.ts.
 */
import { FakeServer, launch, open, png } from "./browserHarness";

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

await browser.close();
if (failed.length) {
  console.error(`screens.browser.test: ${failed.length} failed, ${pass} passed`);
  for (const f of failed) console.error(`  FAIL  ${f}`);
  process.exit(1);
}
console.log(`screens.browser.test: ok (${pass})`);
