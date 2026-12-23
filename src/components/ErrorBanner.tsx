import { useState, useCallback } from "react";
import { Icon } from "../icons";
import { plainError } from "../features/plainError";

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
  /** The same for something worth offering again, such as opening a recipe. */
  runAgainable: (fn: () => Promise<unknown>) => Promise<void>;
  /** Does it over; null when what failed is not offered again. */
  retry: (() => void) | null;
} {
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ fn: () => Promise<unknown> } | null>(null);
  const clear = useCallback(() => setError(null), []);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setError(null);
    setFailed(null);
    try {
      await fn();
    } catch (e) {
      setError(errText(e));
    }
  }, []);
  const runAgainable = useCallback(
    (fn: () => Promise<unknown>) =>
      run(async () => {
        try {
          await fn();
        } catch (e) {
          setFailed({ fn });
          throw e;
        }
      }),
    [run],
  );
  return { error, clear, run, runAgainable, retry: failed ? () => void runAgainable(failed.fn) : null };
}

export function ErrorBanner({
  error,
  onDismiss,
  onRetry,
}: {
  error: string | null;
  onDismiss?: () => void;
  onRetry?: (() => void) | null;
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
