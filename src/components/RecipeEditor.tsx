import { useEffect, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { Recipe, SavedRecipe } from "../types";
import { reviewRecipe } from "../features/customRecipe";
import { saveRecipe } from "../features/storage";
import { PHOTO_MOVED, publishChefRecipe, recipeIdFromPath, updateRecipe } from "../bridge/recipesApi";
import { ErrorBanner } from "./ErrorBanner";
import { ImagePicker } from "./ImagePicker";
import { RECIPE_PHOTOS_ENABLED } from "../features/flags";
import { Icon } from "../icons";
import { isKeptAsIs, refusalFrom, type RecipeRefusal } from "../features/refusal";
import { mayHaveWorked, plainError, UNSURE } from "../features/plainError";
import { RECIPE_LIMITS, servingsFrom } from "../features/recipeLimits";
import { withServings } from "../features/scaling";

/** Fields that have a place on this card to show their own refusal line. */
const SLOT_FIELDS = new Set(["title", "summary", "category", "tags", "ingredients", "instructions", "blog", "imageUrl"]);

/** Bring the first field refusal line into view, so a Save at the bottom of a long card shows why it did not go through. */
export function revealRefusal(root: Pick<ParentNode, "querySelector"> | null | undefined): void {
  const el = root?.querySelector(".field-refusal") as { scrollIntoView?: (o?: unknown) => void } | null | undefined;
  el?.scrollIntoView?.({ behavior: "smooth", block: "center" });
}

/** The refusal for one field, as a plain line right under it. Nothing when it names another field. */
export function FieldLine({ refusal, fields }: { refusal: RecipeRefusal | null; fields: string[] }) {
  if (!refusal || !fields.includes(refusal.field)) return null;
  return (
    <p className="field-refusal" role="alert">
      {refusal.line}
    </p>
  );
}

/** The recipe without the lines that were added and never written. */
const withoutBlanks = (r: Recipe): Recipe => ({
  ...r,
  ingredients: r.ingredients.filter(Boolean),
  instructions: r.instructions.filter(Boolean),
});

/**
 * Editable recipe card with save. Seeded from one Recipe (from the
 * "write your own" structurer or the "snap a recipe" transcriber) and owns the
 * whole confirm-edit-save loop: every line is hand-editable, an optional
 * "Verify & tidy with AI" runs a proofread + safety pass over manual edits,
 * and Save writes it to the user's recipe DB.
 *
 * It seeds its state from `initial` once, so the parent should remount it with
 * a changing `key` when it produces a fresh recipe (a regenerate / re-snap).
 */
export function RecipeEditor({
  initial,
  onStartOver,
  startOverLabel = "Create another",
  chefMode = false,
  editId,
  onPublished,
}: {
  initial: Recipe;
  onStartOver: () => void;
  startOverLabel?: string;
  /** Chef Payson Studio: show the blog editor + publish as a promoted post. */
  chefMode?: boolean;
  /** When editing an existing chef post, its DB id (chefUpsert updates it). */
  editId?: string;
  /** Called after a successful chef publish, so the Studio can refresh its list. */
  onPublished?: () => void;
}) {
  const [recipe, setRecipe] = useState<Recipe>(initial);
  // Blog lives in its OWN state (not on `recipe`) so writing it never marks the
  // recipe dirty and the AI "tidy" pass — which only reshapes the recipe — can't
  // strip it. Merged back in only at publish time.
  const [blog, setBlog] = useState(initial.blog ?? "");
  // Like `blog`, the image lives outside `recipe` so the AI "tidy" pass (which
  // reshapes only the recipe body) can't drop it; merged back in at save.
  const [image, setImage] = useState<string | undefined>(initial.imageUrl);
  // The real photo kept under an AI version of it.
  const [original, setOriginal] = useState<string | undefined>(initial.imageOriginal);
  // The photo the recipe was last saved with, as far as this card knows.
  const [savedImage, setSavedImage] = useState(editId ? initial.imageUrl : undefined);
  const [photoBusy, setPhotoBusy] = useState(false);
  // Once saved, a save is an update of the same recipe.
  const [savedId, setSavedId] = useState(editId);
  const [busy, setBusy] = useState<null | "tidying" | "saving">(null);
  const [error, setError] = useState<string | null>(null);
  /** What the error is about, to try it again. */
  const [failed, setFailed] = useState<"save" | "tidy" | null>(null);
  const [saved, setSaved] = useState(false);
  // It was saved from this card, so a change since then has to be saved again.
  const [savedOnce, setSavedOnce] = useState(false);
  // The server refused a field's text: the line shows beside that field, and
  // everything the person typed stays where it is.
  const [refusal, setRefusal] = useState<RecipeRefusal | null>(null);
  // True once the user hand-edits the recipe; shows the "Verify & tidy"
  // recommendation beside Save (never instead of it) and lets them re-save.
  const [dirty, setDirty] = useState(false);

  // Apply a mutation to the working recipe and mark it hand-edited.
  const edit = (fn: (r: Recipe) => Recipe) => {
    setRecipe((prev) => fn(prev));
    setRefusal(null);
    setDirty(true);
    setSaved(false);
  };

  const tidy = async () => {
    setError(null);
    setFailed(null);
    setBusy("tidying");
    try {
      const cleaned = await reviewRecipe(withoutBlanks(recipe));
      setRecipe(cleaned);
      setDirty(false);
      setSaved(false);
    } catch (e) {
      setError(plainError(e));
      setFailed("tidy");
    } finally {
      setBusy(null);
    }
  };

  // After the line renders, scroll to it (the Save button is far from the top fields).
  useEffect(() => {
    if (refusal && typeof document !== "undefined") revealRefusal(document);
  }, [refusal]);

  const save = async () => {
    setError(null);
    setFailed(null);
    setRefusal(null);
    setBusy("saving");
    try {
      const words = withoutBlanks(recipe);
      const withPhoto = { ...words, imageUrl: image, imageOriginal: original };
      // Only a photo changed on this card is sent. Another screen may have changed it since.
      const photo = image === savedImage ? undefined : { url: image, original, was: savedImage };
      let done: SavedRecipe;
      if (chefMode) {
        done = await publishChefRecipe({ ...withPhoto, blog: blog.trim() || undefined }, savedId, photo);
        onPublished?.();
      } else if (savedId) {
        done = await updateRecipe(savedId, words, photo);
      } else {
        done = await saveRecipe(withPhoto);
      }
      setRecipe(words);
      setSavedId(recipeIdFromPath(done.path));
      setImage(done.imageUrl);
      setOriginal(done.imageOriginal);
      setSavedImage(done.imageUrl);
      if (photo && done.imageUrl !== image) setError(PHOTO_MOVED);
      setSavedOnce(true);
      setSaved(true);
      setDirty(false);
    } catch (e) {
      const r = refusalFrom(e);
      if (r) {
        setRefusal(r);
        // A field with no place on this card still gets its line, in the banner.
        if (!SLOT_FIELDS.has(r.field)) setError(r.line);
      } else {
        // A new recipe saved twice is two; an edit saved twice is the same edit.
        const unsure = !savedId && mayHaveWorked(e);
        setError(unsure ? UNSURE : plainError(e));
        setFailed(unsure || isKeptAsIs(e) ? null : "save");
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <ErrorBanner error={error} onDismiss={() => setError(null)} onRetry={failed ? () => void (failed === "save" ? save() : tidy()) : undefined} />
      <EditablePreview
        recipe={recipe}
        dirty={dirty}
        saved={saved}
        savedOnce={savedOnce}
        busy={busy}
        photoBusy={photoBusy}
        onEdit={edit}
        onTidy={tidy}
        onSave={save}
        onStartOver={onStartOver}
        startOverLabel={startOverLabel}
        chefMode={chefMode}
        editId={editId}
        blog={blog}
        onBlogChange={(v) => {
          setRefusal(null);
          setSaved(false);
          setBlog(v);
        }}
        image={image}
        original={original}
        savedId={savedId}
        savedImage={savedImage}
        onImageChange={(v, o) => {
          setRefusal(null);
          setSaved(false);
          setImage(v);
          setOriginal(o);
        }}
        onPhotoBusy={setPhotoBusy}
        refusal={refusal}
      />
    </>
  );
}

interface PreviewProps {
  recipe: Recipe;
  dirty: boolean;
  saved: boolean;
  savedOnce: boolean;
  busy: null | "tidying" | "saving";
  photoBusy: boolean;
  onEdit: (fn: (r: Recipe) => Recipe) => void;
  onTidy: () => void;
  onSave: () => void;
  onStartOver: () => void;
  startOverLabel: string;
  chefMode: boolean;
  editId?: string;
  blog: string;
  onBlogChange: (v: string) => void;
  image: string | undefined;
  original: string | undefined;
  savedId: string | undefined;
  savedImage: string | undefined;
  onImageChange: (v: string | undefined, original: string | undefined) => void;
  onPhotoBusy: (busy: boolean) => void;
  refusal: RecipeRefusal | null;
}

function EditablePreview({
  recipe,
  dirty,
  saved,
  savedOnce,
  busy,
  photoBusy,
  onEdit,
  onTidy,
  onSave,
  onStartOver,
  startOverLabel,
  chefMode,
  editId,
  blog,
  onBlogChange,
  image,
  original,
  savedId,
  savedImage,
  onImageChange,
  onPhotoBusy,
  refusal,
}: PreviewProps) {
  // Edit mode is off by default: the recipe reads as a clean card until the
  // user clicks Edit, which reveals the inline editors, trash, and add
  // controls. After an AI verify the form goes clean again, so drop back to
  // the read view automatically.
  const [editMode, setEditing] = useState(false);
  useEffect(() => {
    if (!dirty) setEditing(false);
  }, [dirty]);
  // Read-only while the AI rewrites it or it is being saved: anything typed
  // then would be replaced, or called saved when it is not.
  const editing = editMode && busy === null;

  const setIngredient = (i: number, v: string) =>
    onEdit((r) => ({ ...r, ingredients: r.ingredients.map((x, j) => (j === i ? v : x)) }));
  const removeIngredient = (i: number) =>
    onEdit((r) => ({ ...r, ingredients: r.ingredients.filter((_, j) => j !== i) }));

  const setInstruction = (i: number, v: string) =>
    onEdit((r) => ({ ...r, instructions: r.instructions.map((x, j) => (j === i ? v : x)) }));
  const removeInstruction = (i: number) =>
    onEdit((r) => ({ ...r, instructions: r.instructions.filter((_, j) => j !== i) }));

  /** An empty line to type in, or the one still waiting to be written. */
  const addLine = (to: "ingredients" | "instructions") => (e: MouseEvent<HTMLElement>) => {
    const waiting = e.currentTarget.parentElement?.querySelector<HTMLElement>("[data-blank]");
    if (waiting) waiting.focus();
    else onEdit((r) => ({ ...r, [to]: [...r[to], ""] }));
  };

  return (
    <article className="recipe-card recipe-card--static">
      <div className="row">
        <h3>
          {editing ? (
            <EditableText
              value={recipe.title}
              onCommit={(v) => onEdit((r) => ({ ...r, title: v }))}
              maxLength={RECIPE_LIMITS.title}
            />
          ) : (
            recipe.title
          )}
        </h3>
      </div>
      <FieldLine refusal={refusal} fields={["title"]} />
      <div>
        <span className={`pill ${recipe.difficulty}`}>{recipe.difficulty}</span>
        {recipe.cookTime > 0 && <span className="pill">{recipe.cookTime} min</span>}
        {!editing && <span className="pill">{recipe.servings} serving{recipe.servings === 1 ? "" : "s"}</span>}
      </div>
      {editing && <ServingsField value={recipe.servings} onCommit={(n) => onEdit((r) => withServings(r, n))} />}
      <FieldLine refusal={refusal} fields={["category", "tags"]} />
      {recipe.summary && <p className="summary">{recipe.summary}</p>}
      <FieldLine refusal={refusal} fields={["summary"]} />

      {/* Photos are stored and round-tripped, but not surfaced — the app
          commits to a typographic treatment. See features/flags.ts. */}
      {RECIPE_PHOTOS_ENABLED && (
        <ImagePicker
          value={image}
          original={original}
          recipeId={savedId}
          savedUrl={savedImage}
          onChange={onImageChange}
          onBusy={onPhotoBusy}
          disabled={busy === "saving"}
          aiSource={() => ({ recipe })}
          label={chefMode ? "Blog header image" : "Recipe photo"}
          hint={
            chefMode
              ? "Shown big at the top of your post, above the story. Optional."
              : "A photo of the finished dish. Optional."
          }
        />
      )}
      <FieldLine refusal={refusal} fields={["imageUrl"]} />

      <section>
        <h4>Ingredients</h4>
        <ul className={editing ? "edit-list" : undefined}>
          {recipe.ingredients.map((ing, j) =>
            editing ? (
              <li key={ing ? j : `new-${j}`} className="edit-line">
                <EditableText
                  value={ing}
                  onCommit={(v) => setIngredient(j, v)}
                  maxLength={RECIPE_LIMITS.ingredient}
                  placeholder="Such as 2 cups flour"
                />
                <button className="icon-btn line-remove" onClick={() => removeIngredient(j)} title="Delete" aria-label="Delete ingredient">
                  <Icon name="trash-can" />
                </button>
              </li>
            ) : (
              ing && <li key={j}>{ing}</li>
            ),
          )}
        </ul>
        {editing && (
          <button className="add-line-btn" onClick={addLine("ingredients")}>+ Add ingredient</button>
        )}
        <FieldLine refusal={refusal} fields={["ingredients"]} />
      </section>

      <section>
        <h4>Instructions</h4>
        <ol className={editing ? "edit-list" : undefined}>
          {recipe.instructions.map((step, j) =>
            editing ? (
              <li key={step ? j : `new-${j}`} className="edit-line">
                <EditableText
                  value={step}
                  onCommit={(v) => setInstruction(j, v)}
                  maxLength={RECIPE_LIMITS.step}
                  placeholder="What to do next"
                  multiline
                />
                <button className="icon-btn line-remove" onClick={() => removeInstruction(j)} title="Delete" aria-label="Delete step">
                  <Icon name="trash-can" />
                </button>
              </li>
            ) : (
              step && <li key={j}>{step}</li>
            ),
          )}
        </ol>
        {editing && (
          <button className="add-line-btn" onClick={addLine("instructions")}>+ Add step</button>
        )}
        <FieldLine refusal={refusal} fields={["instructions"]} />
      </section>

      {chefMode && (
        <section>
          <h4>
            Your story{" "}
            <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>(optional blog)</span>
          </h4>
          <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
            The story behind the dish: a memory, where it's from, a bit of your life and career.
            Readers scroll through this before the recipe, or skip straight to it. For a heading,
            start a line with # and leave an empty line above and below it.
          </p>
          <textarea
            className="chef-blog-input"
            value={blog}
            onChange={(e) => onBlogChange(e.target.value)}
            placeholder="Write as much or as little as you like…"
            rows={8}
            maxLength={20000}
            disabled={busy === "saving"}
          />
          <FieldLine refusal={refusal} fields={["blog"]} />
        </section>
      )}

      <div className="row" style={{ marginTop: "auto", flexWrap: "wrap", gap: 8 }}>
        {saved && !photoBusy ? (
          <>
            <span className="muted" style={{ fontSize: 13, display: "inline-flex", alignItems: "center", gap: 5 }}>
              <Icon name="check" /> {chefMode ? "Published as Chef Payson" : "Saved to your Recipes"}
            </span>
            <button className="btn secondary" onClick={onStartOver}>{startOverLabel}</button>
          </>
        ) : (
          <>
            <button
              className="btn secondary"
              onClick={() => {
                if (editMode && [...recipe.ingredients, ...recipe.instructions].includes("")) onEdit(withoutBlanks);
                setEditing((v) => !v);
              }}
              disabled={busy !== null}
            >
              <Icon name={editMode ? "check" : "pen"} />
              {editMode ? "Done editing" : "Edit"}
            </button>
            <div style={{ flex: 1 }} />
            {/* Tidy is a RECOMMENDATION after a hand edit, never a gate: the AI
                can be unavailable (mobile, no credits) and a person's own edit
                must still save. */}
            {dirty && (
              <button className="btn secondary" onClick={onTidy} disabled={busy !== null}>
                <Icon name="wand" />
                {busy === "tidying" ? "Verifying…" : "Verify & tidy with AI"}
              </button>
            )}
            <button className="btn" onClick={onSave} disabled={busy !== null || photoBusy}>
              {busy === "saving"
                ? chefMode
                  ? "Publishing…"
                  : "Saving…"
                : chefMode
                  ? editId || savedOnce
                    ? "Update recipe"
                    : "Publish as Chef Payson"
                  : savedOnce
                    ? "Save changes"
                    : "Save recipe"}
            </button>
            {(photoBusy || savedOnce) && (
              <p className="muted save-note" role="status">
                {photoBusy ? "You can save when the photo is ready." : "What you changed is not saved."}
              </p>
            )}
          </>
        )}
      </div>
    </article>
  );
}

interface EditableTextProps {
  value: string;
  onCommit: (v: string) => void;
  maxLength: number;
  /** For a line that starts out empty: it is an open field until something is written. */
  placeholder?: string;
  multiline?: boolean;
}

/** How many the recipe makes. The amounts below stay as they are written. */
function ServingsField({ value, onCommit }: { value: number; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const next = draft.trim() ? servingsFrom(draft) : value;
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <label className="servings-field">
      Servings
      <input
        className="inline-edit"
        type="number"
        inputMode="numeric"
        min={1}
        max={RECIPE_LIMITS.servings}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
      />
    </label>
  );
}

/**
 * Click-to-edit text. Renders as plain text with a faint pen affordance;
 * clicking swaps in an input/textarea. Enter (single-line) or blur commits;
 * Escape cancels. An empty or unchanged value is discarded so a stray click
 * can't blank a line.
 */
function EditableText({ value, onCommit, maxLength, placeholder, multiline }: EditableTextProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  const start = () => {
    setDraft(value);
    setEditing(true);
  };
  const commit = () => {
    setEditing(false);
    const v = draft.trim();
    if (v && v !== value) onCommit(v);
  };
  const cancel = () => setEditing(false);

  if (editing || !value) {
    const blank = value ? {} : { placeholder, "aria-label": placeholder, "data-blank": true };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancel();
      } else if (e.key === "Enter" && !multiline) {
        e.preventDefault();
        commit();
      }
    };
    if (multiline) {
      return (
        <textarea
          {...blank}
          className="inline-edit"
          autoFocus
          rows={2}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={onKey}
          maxLength={maxLength}
        />
      );
    }
    return (
      <input
        {...blank}
        className="inline-edit"
        type="text"
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={onKey}
        maxLength={maxLength}
      />
    );
  }

  return (
    <span
      className="editable"
      onClick={start}
      onKeyDown={(e) => {
        if (e.key === "Enter") start();
      }}
      role="button"
      tabIndex={0}
      title="Click to edit"
    >
      {value}
      <Icon name="pen" className="edit-hint" />
    </span>
  );
}
