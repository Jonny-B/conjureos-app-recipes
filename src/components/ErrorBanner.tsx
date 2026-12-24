import { useState, useCallback, useRef } from "react";
import { Icon } from "../icons";
import { mayHaveWorked, plainError, UNSURE } from "../features/plainError";
import { isKeptAsIs } from "../features/refusal";

/**
 * The app's one way of telling a user a thing they asked for did not happen.
 *
 * The gap this closes: every AWAITED mutation on Home and Browse — favourite,
 * save to library, "I made this", delete — was called from an `onClick` with
 * no `try`. There is no error boundary and no `unhandledrejection` handler in
 * the app, so a rejected promise went to the console and nowhere else. Offline,
 * tapping the heart did nothing at all; tapping Delete left the confirm dialog
 * sitting open forever with no explanation. `jsonDoc.ts` composes a careful,
 * specific, user-facing sentence for precisely these failures ("your existing
 * pantry is untouched") that no user had ever seen.
 *
 * Deliberately a hook plus a component rather than a wrapper: the screens
 * already own their handlers, and the smallest change that fixes every call
 * site is one `run()` around the body and one banner in the tree.
 */
export const errText = (e: unknown): string => plainError(e);

export function useActionError(): {
  error: string | null;
  clear: () => void;
  /** Run a mutation; on failure surface the message instead of swallowing it. */
  run: (fn: () => Promise<unknown>) => Promise<void>;
  /** Does what failed over. Absent when it may have worked (twice is two copies), or never will. */
  retry?: () => void;
} {
  const [error, setError] = useState<string | null>(null);
  const [once, setOnce] = useState(false);
  const failed = useRef<() => Promise<unknown>>();
  const clear = useCallback(() => setError(null), []);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      failed.current = fn;
      setOnce(mayHaveWorked(e) || isKeptAsIs(e));
      setError(mayHaveWorked(e) ? UNSURE : errText(e));
    }
  }, []);
  const retry = useCallback(() => {
    if (failed.current) void run(failed.current);
  }, [run]);
  return { error, clear, run, retry: once ? undefined : retry };
}

/** A load that failed: what is missing, why, and Try again. Stays until it works. */
export function LoadError({ what, why, onRetry }: { what: string; why: string; onRetry: () => Promise<unknown> }) {
  const [trying, setTrying] = useState(false);
  return (
    <div className="status-banner error load-error" role="alert">
      <Icon name="triangle-exclamation" />
      <span>
        {what} {why}
      </span>
      <button
        className="btn ghost"
        type="button"
        disabled={trying}
        onClick={() => {
          setTrying(true);
          void onRetry().finally(() => setTrying(false));
        }}
      >
        {trying ? "Trying…" : "Try again"}
      </button>
    </div>
  );
}

export function ErrorBanner({
  error,
  onDismiss,
  onRetry,
}: {
  error: string | null;
  onDismiss?: () => void;
  onRetry?: () => void;
}) {
  if (!error) return null;
  return (
    <div className="status-banner error action-error" role="alert">
      <Icon name="triangle-exclamation" />
      <span>{error}</span>
      {onRetry && (
        <button className="btn ghost" type="button" onClick={onRetry}>
          Try again
        </button>
      )}
      {onDismiss && (
        <button className="link-btn" type="button" onClick={onDismiss} style={{ marginLeft: "auto" }}>
          Dismiss
        </button>
      )}
    </div>
  );
}
