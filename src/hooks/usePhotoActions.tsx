import { useEffect, useRef, useState } from "react";
import type { Recipe } from "../types";
import { preparePhoto } from "../features/capture";
import { uploadRecipeImage } from "../bridge/recipesApi";
import {
  AI_ENHANCED_MARK_TEXT,
  aiPhotoCost,
  dropPaidPhoto,
  enhanceRecipePhoto,
  generateRecipePhoto,
  isAiEnhanceAvailable,
  isAiPhotoAvailable,
  photoFromUrl,
  storePaidPhoto,
  type PaidPhoto,
} from "../features/aiPhoto";
import { ensureTermsAccepted } from "../features/terms";
import { plainError } from "../features/plainError";
import { Icon } from "../icons";

/**
 * The three ways a recipe gets its photo, in one place, so every surface
 * that sets one (the editor, the open recipe, Admin → Recipes) offers the
 * same choices and behaves the same way:
 *
 *   - **Upload** a photo as it is.
 *   - **Upload & enhance**: upload it, then have the AI retouch it into a
 *     professional-looking shot of the SAME dish (ConjureOS `ai.image.edit`),
 *     stamped "AI-enhanced". **Enhance** does the same to the photo already
 *     on the recipe.
 *   - **Generate** one from scratch from the title and ingredients, stamped
 *     "AI-generated".
 *
 * Each surface says how a finished URL is saved (`apply`) and which photo is
 * kept under the AI one (`original`): an edit model can "improve" the food
 * itself, and the person photographed their own dinner. recipes-db holds it on
 * a saved recipe, so it can be put back any day and on any device.
 *
 * An AI photo is paid for before it is uploaded, so one that could not be
 * saved is held (`unsaved`) and saved again without paying again.
 */
export type PhotoOp = "uploading" | "saving" | "enhancing" | "generating" | "removing";

export interface PhotoSubject {
  recipe: Pick<Recipe, "title" | "ingredients">;
  category?: string | null;
}

/** The price beside an AI photo action: the one wording everywhere it is offered. */
export function costLabel(cost: number | null, ceiling: boolean): string | null {
  if (cost === null) return null;
  return `${ceiling ? "up to " : ""}${cost} credits`;
}

export function costTag(cost: number | null, ceiling: boolean) {
  const label = costLabel(cost, ceiling);
  return label ? <span className="ai-cost"> · {label}</span> : null;
}

/** Paid photos still to be saved, by recipe, so leaving the recipe does not lose one. */
const heldPhotos = new Map<string, PaidPhoto>();

export function usePhotoActions({
  subject,
  apply,
  original = null,
  recipeId,
}: {
  /** Read at click time, so it reflects the latest edits. */
  subject: () => PhotoSubject;
  /** Save the new photo (null removes it); `ai` marks an AI-made/altered one. */
  apply: (url: string | null, ai: boolean) => Promise<void> | void;
  /** The real photo kept under the AI one on the recipe. */
  original?: string | null;
  /** The saved recipe this is for; none for one still being written. */
  recipeId?: string;
}) {
  // A photo can take a minute, and what it is applied to has moved on by then.
  const latest = useRef(apply);
  latest.current = apply;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingEnhance = useRef(false);
  const [busy, setBusy] = useState<PhotoOp | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** True once this visit's enhance is on the recipe, to ask whether it still looks like the dish. */
  const [enhanced, setEnhanced] = useState(false);
  const [unsaved, setUnsaved] = useState<PaidPhoto | null>(() => (recipeId && heldPhotos.get(recipeId)) || null);
  const canGenerate = isAiPhotoAvailable();
  const canEnhance = isAiEnhanceAvailable();
  const [generateCost, setGenerateCost] = useState<number | null>(null);
  const [enhanceCost, setEnhanceCost] = useState<number | null>(null);
  useEffect(() => {
    if (canGenerate) void aiPhotoCost("image.generate").then(setGenerateCost);
    if (canEnhance) void aiPhotoCost("image.edit").then(setEnhanceCost);
  }, [canGenerate, canEnhance]);

  const fail = (e: unknown) => setError(plainError(e));

  /** Terms before any busy state, so nothing looks started before "I accept". */
  const termsFirst = async (): Promise<boolean> => {
    try {
      await ensureTermsAccepted();
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  };

  const hold = (paid: PaidPhoto | null) => {
    if (recipeId && paid) heldPhotos.set(recipeId, paid);
    else if (recipeId) heldPhotos.delete(recipeId);
    setUnsaved(paid);
  };

  /** Everything after the spend: until the photo is on the recipe, it is held. */
  const place = async (paid: PaidPhoto) => {
    if (unsaved && unsaved !== paid) dropPaidPhoto(unsaved);
    hold(paid);
    await latest.current(await storePaidPhoto(paid), true);
    hold(null);
    setEnhanced(paid.mark === AI_ENHANCED_MARK_TEXT);
  };

  /** A real photo, chosen over any AI one still waiting to be saved. */
  const applyOwn = async (url: string) => {
    await latest.current(url, false);
    setEnhanced(false);
    if (unsaved) dropPaidPhoto(unsaved);
    hold(null);
  };

  const saveAgain = async () => {
    if (!unsaved) return;
    setError(null);
    setBusy("saving");
    try {
      await place(unsaved);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const enhance = async (photo: { mediaType: string; base64: string }) => {
    setBusy("enhancing");
    try {
      await place(await enhanceRecipePhoto(photo, subject().recipe));
    } catch (e) {
      // The original is already in place, so a failed enhance loses nothing.
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset so choosing the same file again re-fires onChange.
    e.target.value = "";
    const andEnhance = pendingEnhance.current;
    pendingEnhance.current = false;
    if (!file) return;
    setError(null);
    setBusy("uploading");
    let photo: { mediaType: string; base64: string };
    try {
      photo = await preparePhoto(file);
      await applyOwn(await uploadRecipeImage(photo.mediaType, photo.base64));
    } catch (err) {
      fail(err);
      setBusy(null);
      return;
    }
    if (andEnhance) await enhance(photo);
    else setBusy(null);
  };

  const upload = () => {
    pendingEnhance.current = false;
    inputRef.current?.click();
  };

  const uploadAndEnhance = async () => {
    setError(null);
    if (!(await termsFirst())) return;
    pendingEnhance.current = true;
    inputRef.current?.click();
  };

  /** Enhance the photo the recipe already has. */
  const enhanceExisting = async (url: string) => {
    setError(null);
    if (!(await termsFirst())) return;
    setBusy("enhancing");
    let photo: { mediaType: string; base64: string };
    try {
      photo = await photoFromUrl(url);
    } catch (e) {
      fail(e);
      setBusy(null);
      return;
    }
    await enhance(photo);
  };

  const generate = async () => {
    const { recipe, category } = subject();
    if (!recipe.title.trim()) {
      setError("Give the recipe a title first, so the image has something to show.");
      return;
    }
    setError(null);
    if (!(await termsFirst())) return;
    setBusy("generating");
    try {
      await place(await generateRecipePhoto(recipe, category));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setError(null);
    setBusy("removing");
    try {
      await latest.current(null, false);
      setEnhanced(false);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  /** Put the un-enhanced original back. */
  const restoreOriginal = async () => {
    if (!original) return;
    setError(null);
    setBusy("saving");
    try {
      await applyOwn(original);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(null);
    }
  };

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept="image/jpeg,image/png,image/webp,image/gif"
      hidden
      onChange={(e) => void onFile(e)}
    />
  );

  return {
    busy,
    error,
    original,
    enhanced,
    unsaved: unsaved !== null,
    saveAgain,
    canGenerate,
    canEnhance,
    generateCost,
    enhanceCost,
    fileInput,
    upload,
    uploadAndEnhance,
    enhanceExisting,
    generate,
    remove,
    restoreOriginal,
  };
}

/** What to say while a photo operation runs. */
export function photoBusyText(op: PhotoOp): string {
  switch (op) {
    case "uploading":
      return "Uploading…";
    case "saving":
      return "Saving the photo…";
    case "enhancing":
      return "Enhancing your photo. This can take up to a minute. It will be marked “AI-enhanced”.";
    case "generating":
      return "Generating a photo. This can take up to a minute. It will be marked “AI-generated”.";
    case "removing":
      return "Removing the photo…";
  }
}

/** A photo that was paid for and is not on the recipe: the way to save it, at no cost. */
export function UnsavedPhoto({ photo, disabled }: { photo: ReturnType<typeof usePhotoActions>; disabled?: boolean }) {
  if (!photo.unsaved || photo.busy) return null;
  return (
    <div className="status-banner unsaved-photo">
      <Icon name="circle-info" />
      <span>Your AI photo is made and paid for, but it is not on the recipe. Saving it again costs nothing.</span>
      <button className="btn secondary" type="button" onClick={() => void photo.saveAgain()} disabled={disabled}>
        Try saving it again
      </button>
    </div>
  );
}
