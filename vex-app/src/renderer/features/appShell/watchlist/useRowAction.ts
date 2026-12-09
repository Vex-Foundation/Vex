/**
 * One row key's write on the Watchlist page (Remove, Unfollow, Cancel,
 * Clear): it runs the call, holds the key busy until the call and the list's
 * refresh settle, and keeps the words of a failure for a line under the row.
 *
 * A write answers in one of three ways, and each is told apart:
 *  - an IPC error (`ok: false` on the Result): the engine could not be
 *    reached, and its sanitized message is shown;
 *  - a refusal inside an ok Result (`{ ok: false, message }`): the engine said
 *    no by name, and its sentence is shown as it is;
 *  - a rejected promise (a torn-down bridge): the caller's own words.
 * Busy always clears in `finally`, so a failure never leaves the key stuck.
 * The row stays on screen in every failure: only a success refreshes the list.
 */

import { useEffect, useRef, useState } from "react";
import type { Result } from "@shared/ipc/result.js";

/** The engine's answer to a write: done, or a refusal with its sentence. */
export type RowWriteAnswer = { readonly ok: true } | { readonly ok: false; readonly message: string };

/** The refusal's words, or null when the write went through. */
export function rowActionRefusal(answer: Result<RowWriteAnswer>): string | null {
  if (!answer.ok) return answer.error.message;
  return answer.data.ok ? null : answer.data.message;
}

export interface RowAction {
  /** The call (or the refresh after it) is running; the key is disabled. */
  readonly busy: boolean;
  /** The last failure's words for the row's error line, else null. */
  readonly error: string | null;
  /** Runs the write; a press while one runs does nothing. */
  readonly start: () => void;
}

export function useRowAction(
  run: () => Promise<Result<RowWriteAnswer>>,
  options: {
    /** Said when the call itself rejects: "Couldn't remove WETH. Try again." */
    readonly thrown: string;
    /** After a success: refresh the list the row stands in. */
    readonly onDone: () => Promise<unknown>;
  },
): RowAction {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const start = (): void => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    void (async () => {
      try {
        const refusal = rowActionRefusal(await run());
        if (refusal !== null) {
          if (mounted.current) setError(refusal);
          return;
        }
        await options.onDone();
      } catch {
        if (mounted.current) setError(options.thrown);
      } finally {
        running.current = false;
        if (mounted.current) setBusy(false);
      }
    })();
  };

  return { busy, error, start };
}
