# Recipes: instructions for Claude

A ConjureOS anchor app (separate repo from ConjureOS). Pure React + TypeScript, no Vite.

**It is a recipe library, full stop.** You add recipes to it — by writing them,
photographing them, or describing a dish — you browse them, and you cook them
step by step. That is the whole app.

## What used to be here and is not

This app briefly carried a pantry, a week planner, a shopping list,
grocery-store aisle layouts and shared families, and was going to be renamed
**Conjure Pantry**. That is reversed. Of 42 designed screens only six were ever
about recipes, so all of it moved to
[`conjureos-pantry`](https://github.com/Jonny-B/conjureos-pantry) — its own repo,
its own store slug (`pantry`), its own VFS path.

**The two apps share NOTHING.** Not a table, not an edge function, not a VFS
path. Do not add a pantry, a week planner or a shopping list back here. If a
recipe screen wants to know what the user has in, the answer is to ask Conjure
Pantry through the action bridge, never to grow a second copy of it.

| Thing | Value | Changeable? |
|---|---|---|
| Store slug | `recipes` | **No.** It is the dedupe key for every installed copy. |
| VFS path | `/home/Documents/Recipes/` | **No.** It holds the catalog-favourites and blocked indices (and the old markdown recipes the one-time import lifts) on every device. Saved recipes themselves are `recipes-db` rows. |
| Display name | `Recipes` | It was briefly "Conjure Pantry". Two apps with that name is the worst outcome of the split. |
| Backend | `recipes-db` (in the ConjureOS repo) | Pantry must never read it, and this app must never read Pantry's. |

## Conjure Pantry discovers this app, and a schema change can break it silently

`listRecipes`, `searchRecipes` and `getRecipe` are a published contract, not
just a convenience API. Pantry declares the SHAPE it wants (`manifest.needs`)
and the ConjureOS kernel matches it **structurally** against the `returns`
schemas in this app's `package.json` — no app names, no allow-list, nothing
coordinated between the two authors. Today `listRecipes` (the saved library)
and `searchRecipes` (the catalog) both satisfy Pantry's `recipeSearch` need,
and `getRecipe` satisfies `recipe`.

`searchRecipes` only matches because its results carry `ingredients` (the
catalog's canonical tokens) and declare them `required`. Without that, Pantry
could plan only from the handful of recipes a user has saved; with an empty
library it planned nothing at all (ConjureOS #915).

Those tokens leave out options and brackets, which can be the allergen, so an
answer whose `ingredients` are tokens (`searchRecipes`, `listChefPicks`) also
carries the lines as written in an optional `ingredientLines` (`searchRecipes`
asks recipes-db `catalogLines` for them). Everywhere else `ingredients` are the
lines. ConjureOS cuts a description at 400 characters and an answer at 6,000
before Chat reads it, so neither is said twice.

The other actions (0.59.0 added `getCatalogRecipe`, `getSharedRecipe`,
`listChefPicks`, `parseIngredients`, `estimateNutrition`, `scaleRecipe`,
`unmarkCooked`, and `listRecipes`' `favoritesOnly`/`cookedSince`) are documented
in the README's "Cross-app integration" table; keep it in step with
`package.json` → `conjureos.actions`. `getCatalogRecipe` and `getSharedRecipe`
also satisfy Pantry's `recipe` need, so their `returns` are contract too.
Deleting, publishing and admin functions are deliberately NOT actions: the
orchestrator invokes actions without a prompt.

`schemaSatisfies` **fails closed**. So dropping a field from either list
action's `required` array, or narrowing a type, disconnects Pantry with **no
error anywhere** — it just reports that nothing can suggest meals, and plans
nothing. Nothing in this repo's tests will fail. Before touching any of the
three schemas, run
`conjureos-pantry/scripts/needs.test.ts` (`npx tsx scripts/needs.test.ts` there),
which checks this app's real shapes against Pantry's declared needs using the
kernel's own matcher, and reads this repo's `package.json` live when it sits
next to Pantry's checkout.

## Before publishing: `npm run build` must pass, and CI must be green

`npm run dev` (conj-pack dev) is a fast esbuild dev server. It serves your
source and reloads it; it does **not** stand up any part of the ConjureOS
bridge — there is no injected shim, so `ai.complete`, `actions.*`,
`auth.whoami`, `notify` and the VFS are simply absent locally. (Anything
claiming `conj-pack dev` has "mocked bridges" is wrong; see ConjureOS #722.)
What does exist is this app's own fallback: `src/bridge/ai.ts`, `vfs.ts`,
`whoami.ts` and the role, upload and admin calls in `recipesApi.ts` answer with
canned data, an in-memory VFS and a pretend admin when the host is missing, so
the UI renders. That is app code, it proves nothing about the real bridge, and
its canned replies for the retired fridge scan, planner and store-aisle prompts
in `ai.ts` are dead. Dev covers layout and state and stops there, so code can
pass in dev and still crash on import.

The store build is `@conjureos/pack`'s `bundle()` (esbuild-wasm + jspm
importmap), run by ConjureOS `@bundle` in CI.

**The gate for this repo is: `npm run build` succeeds and CI is green.**

Note what that is *not*: it is not "`conj-pack` passes". This repo never invokes
the CLI — both `npm run build` (`scripts/build-bundle.mjs`) and CI
(`bundle-app.ts`) call `bundle()` directly, so the CLI's own build-check gate
(`@conjureos/pack`'s `src/buildcheck.ts`, which runs during `conj-pack`
*packing*) is not on this repo's path. Same bundler, so real build errors still
surface — `bundle()` throws on them and `npm run build` exits non-zero — but
state the gate accurately rather than importing the generic story.

1. `npm run build` produces `dist/recipes.html` via the same `bundle()` CI uses.
2. **Optional but recommended:** serve `dist/` and open `dist/recipes.html` in a
   browser. A clean build proves the app **bundles**; it does not prove the app
   **works**. Those are different guarantees and collapsing them trades one
   wrong lesson for another. Note the bridge is absent here too, so this checks
   render-and-console health, not platform behavior.

### Known dev-vs-store differences (do not get bitten again)

- `.json` imports are **fine now** — but only on `@conjureos/pack` >= 0.1.2.
  Before that the store bundler's loader map omitted `.json`, so the import fell
  through to the `text` loader: the default export was the raw JSON string and
  there were **no named exports** (so a named import made `bundle()` reject).
  The frequently-repeated "a JSON import returns `undefined`" is not the
  mechanism. Fixed in `749b7a5` with a regression test; `.json` now gets
  esbuild's real `json` loader in both the dev server and the store build.
- **The live version of that bug class:** any extension *not* in the loader map
  still falls through to `text` silently — `.scss`, `.md`, `.yaml`, `.wasm` and
  friends. You get a string where you expected parsed data, with no error. The
  map covers tsx/ts/jsx/js/json/css + image/font types (`@conjureos/pack`
  `src/bundle/core/vfs-plugin.ts`).
- The bundler cannot resolve a `.js` extension on a TypeScript import. Relative
  imports in this repo are extensionless; keep them that way.
- **`@conjureos/pack` must stay on the same version line CI uses, which is
  `0.4.x`** (it was `0.2.x` until 2026-10-22; the single-file output of this app
  was byte-identical on 0.2.0, 0.2.7 and 0.4.0). CI's pin lives in ConjureOS
  `scripts/package.json` (`^0.4.0`) and the shared publish action installs it
  with `npm install`, not `npm ci`
  (`ConjureOS/.github/actions/publish-anchor-app/action.yml`), so CI builds on
  the version recorded in ConjureOS `scripts/package-lock.json` while that
  satisfies the range, and otherwise on the newest 0.4.x on npm. Consequences:
  - Do **not** bump this repo to `0.5.x` just because npm `latest` says so. CI
    cannot reach it (`^0.4.0` excludes 0.5.0), and you would recreate the skew
    in the opposite direction — a local build *newer* than the store's.
  - Bump only when ConjureOS `scripts/package.json` moves first.
  - `npm run build` uses **this repo's own** installed copy of
    `@conjureos/pack`; CI uses the one in ConjureOS `scripts/`. They are two
    separate installs, so this version alignment is the only thing that makes a
    passing local build evidence about the store build.
  - `npm run check:pack-pin` verifies the pin and the lockfile agree and stay on
    the CI line; it runs in CI too.

## Appearance

Locked to the Spring palette (`spr`); the only appearance choice a user makes is
light or dark. `src/theme.ts` holds that one axis — this app's own stored flavor
choice if there is one, else whatever flavor ConjureOS is wearing, live, else
nothing (the browser's own preference decides) — and
`src/components/AppearanceSheet.tsx` is the two-button UI behind the cog. Picking
Light or Dark is a one-way door: from then on this app's own choice wins, and
clearing site data is the only way to resume following ConjureOS. The palette
itself is never a setting: `data-theme` is always written as `"spr"`, and
`theme.ts` ignores the theme field of every appearance message ConjureOS sends.

(Conjure Pantry locks BOTH axes — Spring and light — so do not copy its
`theme.ts` here, or this app loses its dark mode.)

`npm test` runs plain-tsx scripts, no framework, one per subject
(`scripts/*.test.ts`). `theme.test.ts` has 19 cases; 18 exercise `theme.ts`, the
last reads `src/conjureos-ui.css` off disk to guard the re-sync below.
`npm run test:browser` taps through `dist/recipes.html` in Chromium against a
stand-in recipes-db (`scripts/browserHarness.ts`). It is not in `npm test`: it
needs `npm run build` first and Playwright, which is not a dependency here
(`NODE_PATH=$(npm root -g)` finds a global one), and prints SKIP without it.

`src/conjureos-ui.css` is a VENDORED copy of `@conjureos/ui` `dist/ui.css` and
must stay at a 1.x version — 0.x had one dark palette and no light/dark axis, so
an accidental re-sync from an older build would silently break the one appearance
lever this app has. Re-sync with:

```
cp node_modules/@conjureos/ui/dist/ui.css src/conjureos-ui.css
```

That also wipes the header comment at the top of the file, which is not part of
the upstream package — put it back from git history before committing.

### The opening screen

`components/Splash.tsx` covers the app until the catalog loads (at most 6s,
`SPLASH_MAX_MS` in `App.tsx`). The art, `src/assets/splash-art.webp`, is the
owner's (2026-09-24), re-encoded (WebP q0.8) to ~115 KB: the store bundle inlines images
only up to 256 KB and silently drops anything bigger from a single-HTML
publish. It is portrait, so it is never stretched to `cover` (that crops the
corner props on a wide screen): it is drawn as two height-fitted halves pinned
to the screen's edges (styles.css "Splash"). It is always Spring dark, whatever
the user picked, because the art is dark.

## App type

Sealed (ConjureOS Phase 62): the AI changes nothing in this app. `package.json`
declares `"appType": "sealed"` plus `"editable": false`, the mirror older
clients read. Never drop either key, and do not add `editStyle`; the store and
the kernel write the legacy keys themselves. `scripts/app-type.test.ts` holds
all three.

## Versioning

Bump `version` in BOTH `package.json` and `src/version.ts` together. CI fails the
publish if they differ; the in-app footer reads `src/version.ts`.

## Catalog

The catalog is 1,240 recipes of US federal government content, public domain:
**USDA MyPlate**, 1,120 of them, plus the 120 NHLBI recipes below. It lives in
the `recipes` table (`provenance='usda-myplate'` / `'nhlbi'`, `source='catalog'`,
public) and is fetched from `recipes-db` at runtime; it is NOT bundled.

**The scraped AllRecipes corpus is gone** (2026-09-17): 3,170 rows deleted from
prod, 3,169 from dev. Do not regenerate it. `scripts/build-catalog.ts` and
`scripts/rewrite-catalog.ts` remain in the repo as history and still reference
the old cached dump under `scripts/.cache/` — running either would reintroduce
exactly the content that was deliberately removed, and the licensing question
that came with it. Reasoning in ConjureOS `DECISIONS.md` (2026-09-17).

No licensing review is needed before a prod publish any more. That gate existed
solely for the scraped corpus.

**Photos: USDA-credited recipes only** (owner decision, 2026-09-23). Each
MyPlate page credits a source, and most credit a partner (a state university,
a state SNAP-Ed programme, a nonprofit, a company) who may still own the photo.
Only recipes crediting a federal source (USDA, HHS and its NIH/NCI/NHLBI/CDC/
FDA) get their photo. `scripts/usda-photo-census.py` decides and writes
`scripts/usda-photos.json`; `scripts/import-usda-photos.mjs` uploads exactly
that list to the `recipe-images` bucket and sets `image_url` (needs the
project's service-role key, run once per project). Never widen that list to
partner-credited photos without the partner's permission.

**NHLBI "Keep the Beat" recipes** (0.58.0, owner decision 2026-09-28): 120
more recipes from the National Heart, Lung, and Blood Institute (NIH, federal),
`provenance='nhlbi'`. `scripts/nhlbi-census.py` reads NHLBI's live recipe pages
(clean text, no photos) and two cookbook PDFs still hosted on nhlbi.nih.gov
(photos embedded), parses the PDFs by position, pairs photos with recipes by
page layout, dedupes against the catalog, and writes `scripts/nhlbi-recipes.json`;
`scripts/import-nhlbi.mjs` imports exactly that list (idempotent, per project,
service-role key). The photo pairing was checked by eye on a contact sheet;
`NOT_THE_DISH` in the census names the ones rejected.

Some rows' `tokens` lost the food ("unsalted" for unsalted peanuts).
`scripts/token-fixes.mjs` lists them and `scripts/fix-catalog-tokens.mjs`
corrects exactly those rows (idempotent, `--dry-run`, per project, service-role
key).

**Photo credits** (owner decision, 2026-09-28): photos published free for reuse
alongside free recipes are used without chasing each photo's rights, and any
stated credit is SHOWN. `recipes.image_credit` (ConjureOS migration 190) is
shown by `RecipePlate` in the picture's top-right corner, the same slot and
look as the AI stamp, on the poster and the open recipe (a tile is too small).
Only the import scripts write it; recipes-db derives it for every other write
from the catalog row with the same `image_url`, so it is never client text.
NHLBI photos: "Ben Fink Photography / NHLBI" (the cookbooks' own credit).
MyPlate photos: "USDA MyPlate" (`import-usda-photos.mjs --credit-only`).

## Moderation, bans, terms and AI photos (0.56.0)

Backend half lives in ConjureOS `recipes-db` + migration `157_recipes_moderation`.

- **Admins** (role `admin`; the bootstrap emails in recipes-db are admins
  automatically) get Admin → Users (search, paged; set role; ban / unban; delete
  a user's recipes and/or images) and Admin → Recipes (every user-added recipe,
  private included; delete, remove photo, generate an AI photo). Every admin
  action is re-checked server-side.
- **A ban is Recipes-only.** It never touches the ConjureOS account. While
  banned, recipes-db refuses everything but `myRole`, and the app shows a
  notice instead of itself. Admins can't be banned (demote first).
- **Terms** (`src/features/terms.ts`): users keep ownership and grant ConjureOS
  LLC a broad licence that ends when the content or the account is deleted
  (owner decisions 2026-09-23 and 2026-10-01; final copy awaiting counsel
  review, ConjureOS OPEN_QUESTIONS "Legal copy"; the text also says where AI
  input goes and that AI can be wrong, 0.59.2). The app asks before the first
  save/upload/AI photo and shows the text under the cog's "Recipe terms";
  recipes-db refuses `add`, `update`, `chefUpsert` and `uploadImage` until
  accepted. Bump `TERMS_VERSION` (now `2026-12-23`) when the text changes and
  everyone is asked again.
- **AI photos** (`src/features/aiPhoto.ts`): ConjureOS `ai.image.generate`
  (desktop only; billed to the requesting user's credits, an admin's own for
  admin actions) at the `high` option, `AI_PHOTO_OPTION` (owner, 2026-09-24:
  the cheapest rung looked poor). "AI-generated" is **burned into the pixels**
  in the app before upload — not a CSS overlay — and uploaded with `ai: true`,
  which keys it `ai-<uuid>` so the server derives `recipes.image_ai`. The open
  recipe also shows an "AI image" pill, because the photo fade can cover the
  stamp there. Terms are checked BEFORE generating, so nobody pays for an image
  they can't save.

## Recipe photos: upload, enhance, generate (0.57.0)

Every place a recipe photo is set — the editor's `ImagePicker`, the open
recipe's ••• menu, and each row of Admin → Recipes — goes through ONE hook,
`src/hooks/usePhotoActions.tsx`, and offers the same choices:

- **Upload** a photo as it is.
- **Upload & enhance with AI** / **Enhance this photo**: ConjureOS
  `ai.image.edit` (ConjureOS 0.141+, desktop) retouches the photo with a
  fidelity prompt (`recipeEnhancePrompt`: the same food, only the light, the
  surface and the styling change), stamped **"AI-enhanced"** in the pixels and
  uploaded `ai: true`, so the recipe carries the "AI image" pill. The original
  is uploaded FIRST and kept by recipes-db under the AI version
  (`imageOriginal`): "Use my original" works any day and on any device, because
  an edit model can change the food and the person photographed their own
  dinner. An admin's AI photo keeps the person's photo the same way.
- **Generate with AI** from scratch, stamped "AI-generated" (unchanged).

An AI photo is paid for before it is uploaded. What is happening to a recipe's
photo is kept per recipe outside the screen (`src/features/photoWork.ts`): leave
while one is being made and the recipe still says so, and one that never reached
the recipe is offered there with "Add it to the recipe", which never pays again.

A save sends the photo only when it was changed on that screen, with the one it
was showing (`imageWas`); recipes-db then leaves alone a photo another screen has
put there since, and the app shows the one it answers with.

An edit is quoted as a CEILING ("up to N credits", in the editor's picker) and
charged what the input actually cost, never more. The enhance options hide
themselves on a ConjureOS without `ai.image.edit`. Don't add a photo path that
bypasses the hook.

## Visual language

Squared-off angles, hairline borders, and nothing else carrying structure. The
rules live at the top of `src/styles.css`; the short version:

- **Every radius comes from the scale** (`--r-0/1/2/pill/circle`). No component
  picks its own curve. `--r-pill` is RATIONED to status chips and count badges:
  a pill says "this is data", structure goes square.
- **Every type size comes from the scale** (`--t-micro` … `--t-5xl`).
- **One shadow** (`--shadow-float`), and only genuinely floating layers get it:
  bottom sheets, dropdowns, popovers. Cards and rows get `--hair`.
- **One gradient** (`--grad-primary`), on one element per screen: the primary
  action. Everything else that reads as "accent" is a flat `--cui-accent`.
- **`--cui-accent-mute` / `--cui-accent-tint` are NOT the accent tokens.** They
  are deprecated aliases for the SUPPORT hue, which in Spring is pink. Use
  `--accent-line` / `--accent-wash` / `--hair-accent`, defined in this repo and
  derived from `--cui-accent`.
- The canvas is flat. A tinted background is the one thing that makes a
  10%-opacity hairline disappear.
- **Never hardcode a colour.** Spring's `--cui-on-accent` is DARK (`#0d1108`) in
  the dark flavour and white in light, so `color: #fff` on a filled button is a
  real bug in Spring dark. Use the token and check both flavours.

**Wide windows** (0.60.0, ConjureOS #996): above the 860px desktop layout there
are two more steps, 1280px+ (a 1360px page, recipe grid columns of at least
300px, the hero capped) and 1600px+ (a 1640px page, columns of at least 360px),
both `(pointer: fine)` only, so phone and tablet never match. The open recipe
keeps its own reading measure. Every control is at least 44px to aim at: text
controls grow to it, the fixed icon buttons get an invisible 44px hit area. The
rules are the two blocks near the end of `src/styles.css`.

The **cookbook layer** (0.54.0) sits on top of that, because squares and
hairlines alone read as a 2001 directory listing:

- **A display face** (`--font-display`, a system serif stack — still no web
  fonts) for recipe titles and stat-strip figures ONLY. Everything else is sans.
- **Category hues** (`.hue-*` in `src/styles.css`, mapped per category in
  `src/features/recipeLook.ts`). Each is a `--cui-*` ROLE, never a value. A hue
  marks what kind of dish something is (plate, category word, rail chip, macro
  key) and is never decoration on anything else.
- **Every recipe surface has a picture slot**, `components/RecipePlate.tsx`: the
  recipe's photo when it has one, otherwise a flat hue-and-glyph plate in the
  same box. Don't add a second, photo-only layout.
- **The open recipe is laid out to the owner's mockup** (2026-09-23, the
  "Pumpkin Cookies" image): the recipe's picture behind the whole card, serif
  title, the app's own pills, the one-line nutrition strip, ingredients down the
  left, instructions in two columns with round step numbers. Its photo scrim and
  those round numbers are deliberate exceptions to the rules above, documented
  in `src/styles.css` ("Open recipe: the cover"). Don't redesign this screen
  without the owner.

## Publishing

Dev: Actions, "Publish to ConjureOS App Store", Run workflow (target `dev`, the
default). Prod: publish a GitHub Release, or Run workflow from `main` with target
`prod` (the choice Conjure Health and Fitness have). See `README.md` and
ConjureOS `ANCHOR_APP_CI_SETUP.md`.
