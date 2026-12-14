/**
 * ONE CHANGE TO THE SPENDING LIMITS, and the re-auth it may need
 * (`vex-app/docs/SPEND_LIMITS.md`, rule 6; docs/design/H3-DESKTOP.md section
 * 4.27).
 *
 * Every change is sent first WITHOUT `reauth`. Main decides whether it widens
 * what Vex may spend: lowering a limit or pausing lands at once; raising a
 * limit, turning one off, a first confirmation that does either, or turning
 * Pause all off comes back as `spend.reauth_required` with nothing written.
 * Then this hook opens "Confirm it's you" (`SpendReauthDialog`) holding the
 * SAME change and the SAME revision, and the person's password or touch sends
 * it again with `reauth`. Cancel or close drops it: nothing was written.
 *
 * THE PASSWORD. It goes straight to the bridge from the dialog's uncontrolled
 * field and is never kept: not in React state, not in this hook, not in a
 * TanStack mutation (a mutation keeps its variables in the mutation cache
 * until it is collected, which is why these calls do not go through
 * `useUpdateSpendLimits` or `useSetSpendPause`). The result is written into
 * the same query the api module's hooks own (`spendLimitsKey`), with the same
 * rule: an older revision never replaces a newer one.
 *
 * THE SILENT TOUCH (macOS). `listen` sends the same change with a touch whose
 * glyph main draws over the dialog's fingerprint cell (`reauth.place`). It is
 * not a write in flight the way a password is: the keys stay usable and the
 * password can still be typed, so it holds neither `busy` nor the one-write
 * guard. The dialog stops it (`cancelEmbedded`) and waits for its answer
 * before it sends a password, so the two never both count. Its refusal is
 * handed back to the dialog rather than put under the field, because a
 * password being typed beside it must not be wiped.
 *
 * ONE OPENING, ONE ANSWER. Each time the dialog opens it gets a new
 * `opening` token, and the live opening is held in a ref, never read from a
 * closure. A password or a touch is applied only to the opening it was sent
 * for and only while that opening is still open: an answer that arrives
 * after Cancel, Esc or Close, or for an earlier opening, runs no `onDone`
 * and touches nothing on screen but the limits, which are read again so
 * they show the truth if main did write. Confirm holds the dialog busy for
 * the whole of its work, the glyph's stop included, so Cancel and Esc wait
 * for it; Cancel stops the glyph at once.
 *
 * REFUSALS. `spend.revision_conflict` re-reads the limits and says "The
 * limits changed elsewhere. Check them and try again." in the host's notice;
 * `spend.invalid` is main's own sentence; `spend.reauth_failed` keeps the
 * dialog open with "That didn't match. Try again." (or the throttle's wait).
 */

import { useCallback, useRef, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Result, VexError } from "@shared/ipc/result.js";
import type { SpendLimitsView, SpendReauth, SpendReauthPlace } from "@shared/schemas/spend-limits.js";
import { spendLimitsKey } from "../../lib/api/spend-limits.js";
import { getErrorCopy } from "../../lib/errors/error-copy.js";
import { REAUTH_WRONG, reauthThrottled, SPENDING_CONFLICT, SPENDING_SAVE_FAILED } from "./spend-copy.js";

export type SpendChange =
  | {
      readonly kind: "limits";
      readonly perTradeUsd: number | null;
      readonly dailyUsd: number | null;
      /** The first Full-access confirmation: records `confirmedAt`. */
      readonly confirm?: true;
    }
  | { readonly kind: "pause"; readonly paused: boolean };

export type SpendSendOutcome =
  /** Written; the view main answered. */
  | { readonly kind: "done"; readonly view: SpendLimitsView }
  /** Main asked who is asking: the re-auth dialog is open on this change. */
  | { readonly kind: "reauth" }
  /** A newer revision stood; the limits are being read again. */
  | { readonly kind: "conflict" }
  /** A write was already on its way; this press did nothing and says nothing. */
  | { readonly kind: "busy" }
  /** Refused with a sentence the caller shows where the change was made. */
  | { readonly kind: "refused"; readonly message: string };

/** How a silent touch ended, for the dialog. */
export type SpendTouchOutcome =
  /** Written: the dialog closes. */
  | { readonly kind: "done" }
  /** A newer revision stood: the change was dropped and the surface says so. */
  | { readonly kind: "conflict" }
  /** Not confirmed (cancelled, failed, unavailable, or stopped by the dialog): main's sentence. */
  | { readonly kind: "refused"; readonly line: string };

/** What the re-auth dialog draws and calls. */
export interface SpendReauthModel {
  readonly open: boolean;
  /** The change waiting on the person, or null while closed. */
  readonly change: SpendChange | null;
  readonly busy: boolean;
  /** The line under the password: wrong, the throttle, a failed touch, main's sentence. */
  readonly error: string | null;
  /** This opening's token (0 while closed): a submit or a touch names the opening it is for. */
  readonly opening: number;
  /**
   * Sends the change with `reauth` for `opening`, holding the dialog busy
   * from the first moment; `before` (the glyph's stop) runs inside that hold.
   */
  readonly submit: (reauth: SpendReauth, opening: number, before?: () => Promise<void>) => Promise<void>;
  /** The silent touch over the dialog's fingerprint cell; see THE SILENT TOUCH. */
  readonly listen: (place: SpendReauthPlace, opening: number) => Promise<SpendTouchOutcome>;
  readonly cancel: () => void;
}

export interface SpendChangeHandle {
  /**
   * Send a change against the revision the person was looking at. `onDone`
   * runs once it is written, at once or after the re-auth dialog.
   */
  readonly send: (
    change: SpendChange,
    revision: number,
    onDone?: (view: SpendLimitsView) => void,
  ) => Promise<SpendSendOutcome>;
  readonly pending: boolean;
  /** The conflict line for the surface the change was made on. */
  readonly notice: string | null;
  readonly clearNotice: () => void;
  readonly reauth: SpendReauthModel;
}

interface Waiting {
  /** Which opening of the dialog this is. */
  readonly token: number;
  readonly change: SpendChange;
  readonly revision: number;
  readonly onDone: ((view: SpendLimitsView) => void) | null;
}

/** Write `view` into the limits query unless it already holds a newer revision. */
export function storeSpendView(queryClient: QueryClient, view: SpendLimitsView): void {
  queryClient.setQueryData<Result<SpendLimitsView>>(spendLimitsKey(), (current) => {
    if (current?.ok === true && current.data.revision > view.revision) return current;
    return { ok: true, data: view };
  });
}

const UNSENT: VexError = {
  code: "internal.unexpected",
  domain: "settings",
  message: SPENDING_SAVE_FAILED,
  retryable: true,
  userActionable: true,
  redacted: true,
  correlationId: "renderer",
};

async function sendToMain(
  change: SpendChange,
  revision: number,
  reauth: SpendReauth | null,
): Promise<Result<SpendLimitsView>> {
  try {
    if (change.kind === "pause") {
      return await window.vex.settings.setSpendPause({
        paused: change.paused,
        expectedRevision: revision,
        ...(reauth !== null && { reauth }),
      });
    }
    return await window.vex.settings.updateSpendLimits({
      perTradeUsd: change.perTradeUsd,
      dailyUsd: change.dailyUsd,
      expectedRevision: revision,
      ...(change.confirm === true && { confirm: true }),
      ...(reauth !== null && { reauth }),
    });
  } catch {
    // The bridge answers with a Result; a throw is a broken boundary, and
    // nothing was confirmed written, so it is a refusal like any other.
    return { ok: false, error: UNSENT };
  }
}

/** The sentence for a refusal the caller shows as it is. */
function refusalSentence(error: VexError): string {
  if (error.code === "spend.invalid") return error.message;
  const copy = getErrorCopy(error).message;
  return copy.length > 0 ? copy : SPENDING_SAVE_FAILED;
}

/**
 * The line under the password after `spend.reauth_failed`: the throttle's
 * wait while `retryAfterMs` holds, "That didn't match." for a wrong password,
 * and main's own sentence for a touch that was cancelled, failed or is not
 * available (`details.reason`).
 */
function reauthFailedLine(error: VexError): string {
  if (typeof error.retryAfterMs === "number" && error.retryAfterMs > 0) return reauthThrottled(error.retryAfterMs);
  const reason = error.details?.reason;
  if (typeof reason === "string" && reason !== "wrong_password" && error.message.length > 0) return error.message;
  return REAUTH_WRONG;
}

export function useSpendChange(): SpendChangeHandle {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [reauthBusy, setReauthBusy] = useState(false);
  const [reauthError, setReauthError] = useState<string | null>(null);
  // One write at a time: a second press while main works is dropped.
  const inFlight = useRef(false);
  // The live opening, read by every answer (never a closure's copy).
  const waitingRef = useRef<Waiting | null>(null);
  const tokenRef = useRef(0);

  const openWaiting = useCallback((next: Omit<Waiting, "token">): void => {
    tokenRef.current += 1;
    const opened: Waiting = { ...next, token: tokenRef.current };
    waitingRef.current = opened;
    setWaiting(opened);
  }, []);

  /** Closes the dialog; with `only`, only if that opening is still the live one. */
  const closeWaiting = useCallback((only?: Waiting): void => {
    if (only !== undefined && waitingRef.current !== only) return;
    waitingRef.current = null;
    setWaiting(null);
  }, []);

  /** The opening `opening` names, while it is still open. */
  const live = useCallback((opening: number): Waiting | null => {
    const current = waitingRef.current;
    return current !== null && current.token === opening ? current : null;
  }, []);

  const settle = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: spendLimitsKey() });
  }, [queryClient]);

  const send = useCallback(
    async (
      change: SpendChange,
      revision: number,
      onDone?: (view: SpendLimitsView) => void,
    ): Promise<SpendSendOutcome> => {
      if (inFlight.current) return { kind: "busy" };
      inFlight.current = true;
      setPending(true);
      setNotice(null);
      try {
        const result = await sendToMain(change, revision, null);
        if (result.ok) {
          storeSpendView(queryClient, result.data);
          onDone?.(result.data);
          return { kind: "done", view: result.data };
        }
        switch (result.error.code) {
          case "spend.reauth_required":
            setReauthError(null);
            openWaiting({ change, revision, onDone: onDone ?? null });
            return { kind: "reauth" };
          case "spend.revision_conflict":
            setNotice(SPENDING_CONFLICT);
            return { kind: "conflict" };
          default:
            return { kind: "refused", message: refusalSentence(result.error) };
        }
      } finally {
        inFlight.current = false;
        setPending(false);
        settle();
      }
    },
    [queryClient, settle, openWaiting],
  );

  const cancel = useCallback((): void => {
    // A Confirm in progress holds the dialog, from its first moment.
    if (inFlight.current) return;
    const current = waitingRef.current;
    closeWaiting();
    setReauthError(null);
    // The glyph stops now, not when the dialog's cleanup runs: a touch in
    // between must find nothing listening. Main refuses one that lands as
    // this arrives, and an answer that still comes back is not applied.
    if (current !== null) {
      try {
        void Promise.resolve(window.vex?.biometricUnlock?.cancelEmbedded?.({ purpose: "reauth" })).catch(() => undefined);
      } catch {
        // No glyph to stop here; an answer that comes back is still dropped.
      }
    }
  }, [closeWaiting]);

  const submit = useCallback(
    async (reauth: SpendReauth, opening: number, before?: () => Promise<void>): Promise<void> => {
      const current = live(opening);
      if (current === null || inFlight.current) return;
      inFlight.current = true;
      setReauthBusy(true);
      setReauthError(null);
      try {
        if (before !== undefined) await before();
        // Closed, replaced, or already confirmed by a touch while it stopped.
        if (waitingRef.current !== current) return;
        const result = await sendToMain(current.change, current.revision, reauth);
        // Never applied to an opening that is gone; `settle` reads the truth.
        if (waitingRef.current !== current) return;
        if (result.ok) {
          storeSpendView(queryClient, result.data);
          closeWaiting(current);
          current.onDone?.(result.data);
          return;
        }
        switch (result.error.code) {
          case "spend.reauth_failed":
          case "spend.reauth_required":
            setReauthError(reauthFailedLine(result.error));
            return;
          case "spend.revision_conflict":
            // The change was made against an older revision: drop it and
            // let the surface show the fresh values with the conflict line.
            closeWaiting(current);
            setNotice(SPENDING_CONFLICT);
            return;
          default:
            setReauthError(refusalSentence(result.error));
            return;
        }
      } finally {
        inFlight.current = false;
        setReauthBusy(false);
        settle();
      }
    },
    [queryClient, settle, live, closeWaiting],
  );

  const listen = useCallback(
    async (place: SpendReauthPlace, opening: number): Promise<SpendTouchOutcome> => {
      const current = live(opening);
      if (current === null) return { kind: "refused", line: "" };
      try {
        const result = await sendToMain(current.change, current.revision, { kind: "biometric", place });
        // Cancelled, closed, reopened, or the password already answered: a
        // touch that still came back is not applied; `settle` reads the truth.
        if (waitingRef.current !== current) return { kind: "refused", line: "" };
        if (result.ok) {
          storeSpendView(queryClient, result.data);
          closeWaiting(current);
          current.onDone?.(result.data);
          return { kind: "done" };
        }
        switch (result.error.code) {
          case "spend.revision_conflict":
            closeWaiting(current);
            setNotice(SPENDING_CONFLICT);
            return { kind: "conflict" };
          case "spend.reauth_failed":
          case "spend.reauth_required":
            return { kind: "refused", line: reauthFailedLine(result.error) };
          default:
            return { kind: "refused", line: refusalSentence(result.error) };
        }
      } finally {
        settle();
      }
    },
    [queryClient, settle, live, closeWaiting],
  );

  const clearNotice = useCallback((): void => setNotice(null), []);

  return {
    send,
    pending,
    notice,
    clearNotice,
    reauth: {
      open: waiting !== null,
      change: waiting?.change ?? null,
      busy: reauthBusy,
      error: reauthError,
      opening: waiting?.token ?? 0,
      submit,
      listen,
      cancel,
    },
  };
}
