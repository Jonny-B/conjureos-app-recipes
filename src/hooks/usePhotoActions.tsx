import { useEffect, useRef, useState, useSyncExternalStore } from "react";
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
import { PhotoWork, photoWorkFor, type PhotoOp, type PhotoSurface } from "../features/photoWork";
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
 * An AI photo is paid for before it is uploaded, so one that is not on the
 * recipe yet is held (`unsaved`) and put there without paying again. That, and
 * what is going on, is kept per recipe in features/photoWork.ts, so it
 * outlives the screen.
 */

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

export function usePhotoActions({
  subject,
  apply,
  original = null,
  recipeId,
  card = false,
  savedUrl,
}: {
  /** Read at click time, so it reflects the latest edits. */
  subject: () => PhotoSubject;
  /** Save the new photo (null removes it); `ai` marks an AI-made/altered one. */
  apply: PhotoSurface["apply"];
  /** The real photo kept under the AI one on the recipe. */
  original?: string | null;
  /** The saved recipe this is for; none for one still being written. */
  recipeId?: string;
  /** `apply` only puts the photo on a card, which has its own Save. */
  card?: boolean;
  /** With `card`: the photo the recipe was last saved with. */
  savedUrl?: string;
}) {
  const [own] = useState(() => new PhotoWork());
  const work = photoWorkFor(recipeId, own);
  const { busy, error, enhanced, unsaved, onCard } = useSyncExternalStore(work.watch, work.read, work.read);
  // A photo can take a minute, and what it is applied to has moved on by then.
  const latest = useRef(apply);
  latest.current = apply;
  const [surface] = useState<PhotoSurface>(() => ({ card, apply: (url, ai) => latest.current(url, ai) }));
  useEffect(() => work.show(surface), [work, surface]);
  // The card was saved with the photo on it.
  useEffect(() => {
    if (onCard && unsaved?.url && unsaved.url === savedUrl) work.set({ unsaved: null, onCard: false });
  }, [work, onCard, unsaved, savedUrl]);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const pendingEnhance = useRef(false);
  const canGenerate = isAiPhotoAvailable();
  const canEnhance = isAiEnhanceAvailable();
  const [generateCost, setGenerateCost] = useState<number | null>(null);
  const [enhanceCost, setEnhanceCost] = useState<number | null>(null);
  useEffect(() => {
    if (canGenerate) void aiPhotoCost("image.generate").then(setGenerateCost);
    if (canEnhance) void aiPhotoCost("image.edit").then(setEnhanceCost);
  }, [canGenerate, canEnhance]);

  /** One thing at a time, from the first tap: a second one while it runs does nothing. */
  const run = async (fn: () => Promise<void>) => {
    if (work.taken) return;
    work.taken = true;
    work.set({ error: null });
    try {
      await fn();
    } catch (e) {
      work.set({ error: plainError(e) });
    } finally {
      work.taken = false;
      work.set({ busy: null });
    }
  };

  /** Forget the paid photo that was waiting: another one takes its place. */
  const letGo = () => {
    const paid = work.read().unsaved;
    if (paid) dropPaidPhoto(paid);
    work.set({ unsaved: null, onCard: false });
  };

  /** Everything after the spend: until the photo is on the recipe, it is held. */
  const place = async (paid: PaidPhoto) => {
    if (work.read().unsaved !== paid) letGo();
    work.set({ unsaved: paid });
    const url = await storePaidPhoto(paid);
    const to = work.target(surface);
    // The card it was for is gone, so it waits to be added on the recipe.
    if (!to) return;
    await to.apply(url, true);
    work.set({ enhanced: paid.mark === AI_ENHANCED_MARK_TEXT, ...(to.card ? { onCard: true } : { unsaved: null }) });
  };

  /** A real photo, chosen over any AI one still waiting to be saved. */
  const applyOwn = async (url: string) => {
    await (work.target(surface) ?? surface).apply(url, false);
    work.set({ enhanced: false });
    letGo();
  };

  const saveAgain = () =>
    run(async () => {
      const paid = work.read().unsaved;
      if (!paid) return;
      work.set({ busy: "saving" });
      await place(paid);
    });

  const enhance = async (photo: { mediaType: string; base64: string }) => {
    work.set({ busy: "enhancing" });
    // The original is already in place, so a failed enhance loses nothing.
    await place(await enhanceRecipePhoto(photo, subject().recipe, recipeId));
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset so choosing the same file again re-fires onChange.
    e.target.value = "";
    const andEnhance = pendingEnhance.current;
    pendingEnhance.current = false;
    if (!file) return;
    await run(async () => {
      work.set({ busy: "uploading" });
      const photo = await preparePhoto(file);
      await applyOwn(await uploadRecipeImage(photo.mediaType, photo.base64));
      if (andEnhance) await enhance(photo);
    });
  };

  const upload = () => {
    pendingEnhance.current = false;
    inputRef.current?.click();
  };

  // The terms come before any busy state, so nothing looks started before "I accept".
  const uploadAndEnhance = () =>
    run(async () => {
      await ensureTermsAccepted();
      pendingEnhance.current = true;
      inputRef.current?.click();
    });

  /** Enhance the photo the recipe already has. */
  const enhanceExisting = (url: string) =>
    run(async () => {
      await ensureTermsAccepted();
      work.set({ busy: "enhancing" });
      await enhance(await photoFromUrl(url));
    });

  const generate = () =>
    run(async () => {
      const { recipe, category } = subject();
      if (!recipe.title.trim()) throw new Error("Give the recipe a title first, so the image has something to show.");
      await ensureTermsAccepted();
      work.set({ busy: "generating" });
      await place(await generateRecipePhoto(recipe, category, recipeId));
    });

  const remove = () =>
    run(async () => {
      work.set({ busy: "removing" });
      await surface.apply(null, false);
      work.set({ enhanced: false });
      // Taken off the card it was only on, so it is not wanted.
      if (work.read().onCard) letGo();
    });

  /** Put the un-enhanced original back. */
  const restoreOriginal = () =>
    run(async () => {
      if (!original) return;
      work.set({ busy: "saving" });
      await applyOwn(original);
    });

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
    unsaved: unsaved !== null && !onCard,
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

/** A photo that was paid for and is not on the recipe: the way to put it there, at no cost. */
export function UnsavedPhoto({ photo, disabled }: { photo: ReturnType<typeof usePhotoActions>; disabled?: boolean }) {
  if (!photo.unsaved || photo.busy) return null;
  return (
    <div className="status-banner unsaved-photo">
      <Icon name="circle-info" />
      <span>Your AI photo is made and paid for, but it is not on the recipe yet. Adding it costs nothing.</span>
      <button className="btn secondary" type="button" onClick={() => void photo.saveAgain()} disabled={disabled}>
        Add it to the recipe
      </button>
    </div>
  );
}
