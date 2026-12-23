/**
 * What is happening to one recipe's photo, kept outside the screen that
 * started it. An AI photo takes up to a minute and is paid for before it is
 * saved, so leaving the recipe must neither lose it nor hide that one is on
 * its way. In memory only: a reload starts afresh.
 */
import type { PaidPhoto } from "./aiPhoto";

export type PhotoOp = "uploading" | "saving" | "enhancing" | "generating" | "removing";

export interface PhotoState {
  busy: PhotoOp | null;
  error: string | null;
  /** An enhance has just landed, so the screen asks whether it still looks like the dish. */
  enhanced: boolean;
  /** Paid for and not on the recipe yet. */
  unsaved: PaidPhoto | null;
  /** `unsaved` is on a card that is open, waiting for its Save. */
  onCard: boolean;
}

/** A screen showing the recipe, and how it puts a photo there. */
export interface PhotoSurface {
  apply: (url: string | null, ai: boolean) => Promise<void> | void;
  /** A card only holds the photo until its own Save; anything else saves it itself. */
  card: boolean;
}

const IDLE: PhotoState = { busy: null, error: null, enhanced: false, unsaved: null, onCard: false };

export class PhotoWork {
  /** The saved recipe this is for; null while it is still being written. */
  id: string | null = null;
  /** True from the tap to the end, the terms question included: one thing at a time. */
  taken = false;
  private state = IDLE;
  private watchers = new Set<() => void>();
  private surfaces: PhotoSurface[] = [];

  read = (): PhotoState => this.state;
  watch = (fn: () => void): (() => void) => {
    this.watchers.add(fn);
    return () => void this.watchers.delete(fn);
  };
  set(change: Partial<PhotoState>): void {
    this.state = { ...this.state, ...change };
    this.watchers.forEach((fn) => fn());
  }

  /** The screen that is open now, or the one that started it if that one saves by itself. */
  target(starter: PhotoSurface): PhotoSurface | null {
    return this.surfaces.at(-1) ?? (starter.card ? null : starter);
  }

  /** While a screen shows this recipe. What was said to it goes when it goes. */
  show(surface: PhotoSurface): () => void {
    this.surfaces.push(surface);
    return () => {
      this.surfaces = this.surfaces.filter((s) => s !== surface);
      if (this.surfaces.length > 0) return;
      this.set({ onCard: false, ...(this.taken ? {} : { error: null, enhanced: false }) });
      if (!this.taken && !this.state.unsaved && this.id) works.delete(this.id);
    };
  }
}

const works = new Map<string, PhotoWork>();

/** The work for a recipe. A card saved for the first time brings its own along. */
export function photoWorkFor(id: string | undefined, own: PhotoWork): PhotoWork {
  if (!id) return own;
  const known = works.get(id);
  if (known) return known;
  const work = own.id === null || own.id === id ? own : new PhotoWork();
  work.id = id;
  works.set(id, work);
  return work;
}
