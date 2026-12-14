/**
 * THE FIRST FULL-ACCESS CONFIRMATION (owner decision, 2026-12-14;
 * `vex-app/docs/SPEND_LIMITS.md`, "What the person sees"; docs/design/
 * H3-DESKTOP.md section 4.27).
 *
 * Where a chat or a Studio project is given Full access (the new-session
 * sheet, the new-project dialog and a project's scope), choosing Full access
 * while the limits were never confirmed (`confirmedAt === null`) first shows
 * "Spending limits for Full access": the two limits, editable in place, what
 * Pause all does, and "Use these limits" or Cancel.
 *
 *   - Use these limits sends the two values with `confirm: true`. Main
 *     records the confirmation; if the values widen what Vex may spend, it
 *     answers `spend.reauth_required` first and "Confirm it's you" opens, as
 *     in Settings. Only once the confirmation is written does the choice
 *     become Full access.
 *   - Cancel, Esc or Close leave the choice on Restricted.
 *   - Limits that cannot be read hold Use these limits (fail closed): Full
 *     access waits until they can be read and confirmed.
 *
 * Once confirmed, choosing Full access goes straight through. The hosts also
 * hold a Full-access create or save while the confirmation is missing
 * (`holdSubmit`), so a submit that did not come through the choice cannot
 * skip it.
 *
 * MAIN HAS THE LAST WORD. Main refuses to make anything Full access before
 * the limits were confirmed (`spend.confirmation_required`, nothing
 * written). When it answers that anyway (another window, a read this window
 * had not caught up with, limits it could not read), the host does not show
 * an error: `confirmAfterRefusal` reads the limits again and opens the same
 * confirmation, and once it is written the host sends the same request
 * again. Cancel leaves everything as it was.
 *
 * THE DIALOGS ARE THE HOST'S SIBLINGS. `dialog` is rendered next to the
 * host's own sheet or dialog, never inside its form, so a submit or an Esc
 * here can never reach the host's create; each also stops its own events at
 * its edge.
 */

import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import type { VexError } from "@shared/ipc/result.js";
import type { SessionPermission } from "@shared/schemas/sessions.js";
import type { SpendLimitsView } from "@shared/schemas/spend-limits.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPinnedSlot,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { SubmitError } from "../../components/ui/submit-error.js";
import { useLiveAnnouncer } from "../../components/ui/live-region.js";
import { useSpendLimits } from "../../lib/api/spend-limits.js";
import { SpendAmountField, type SpendAmountDraft } from "./SpendAmountField.js";
import { SpendReauthDialog } from "./SpendReauthDialog.js";
import {
  CANCEL_KEY,
  FULL_ACCESS_LINE,
  FULL_ACCESS_LOADING,
  FULL_ACCESS_PAUSE_NOTE,
  FULL_ACCESS_TITLE,
  FULL_ACCESS_UNREADABLE,
  FULL_ACCESS_USE_BUSY_KEY,
  FULL_ACCESS_USE_KEY,
  limitFieldText,
  PAUSE_HELP_ON,
  PER_DAY_TITLE,
  PER_TRADE_TITLE,
  readUsdAmount,
  SPENDING_RETRY_KEY,
} from "./spend-copy.js";
import { useSpendChange, type SpendChangeHandle } from "./useSpendChange.js";

type Apply = () => void;

export interface FullAccessSpendGate {
  /**
   * Route a permission choice. Restricted, or Full access with the limits
   * confirmed, applies at once; Full access before the confirmation opens it
   * and applies only once it is written.
   */
  readonly choose: (next: SessionPermission, apply: (next: SessionPermission) => void) => void;
  /**
   * True when a submit granting Full access must wait: the confirmation is
   * missing or the limits are unread. It opens the confirmation.
   */
  readonly holdSubmit: (permission: SessionPermission, apply: (next: SessionPermission) => void) => boolean;
  /**
   * Main refused with `spend.confirmation_required`: read the limits again
   * and open the confirmation, whatever this window believed. `retry` sends
   * the refused request again once the confirmation is written; Cancel
   * leaves it unsent.
   */
  readonly confirmAfterRefusal: (retry: () => void) => void;
  /** The confirmation and its re-auth dialog: render beside the host's dialog. */
  readonly dialog: JSX.Element;
}

/** Main's refusal to make something Full access before the confirmation. */
export function isSpendConfirmationRequired(error: Pick<VexError, "code">): boolean {
  return error.code === "spend.confirmation_required";
}

/** Confirmed limits let Full access through; anything else asks. */
function confirmed(view: SpendLimitsView | null): boolean {
  return view !== null && view.confirmedAt !== null;
}

export function useFullAccessSpendGate(): FullAccessSpendGate {
  const query = useSpendLimits();
  const view = query.data?.ok === true ? query.data.data : null;
  const failed = query.isError || query.data?.ok === false;
  const spend = useSpendChange();
  const [asking, setAsking] = useState<{ readonly apply: Apply } | null>(null);

  const choose = useCallback(
    (next: SessionPermission, apply: (next: SessionPermission) => void): void => {
      if (next !== "full" || confirmed(view)) {
        apply(next);
        return;
      }
      spend.clearNotice();
      setAsking({ apply: () => apply("full") });
    },
    [spend, view],
  );

  const holdSubmit = useCallback(
    (permission: SessionPermission, apply: (next: SessionPermission) => void): boolean => {
      if (permission !== "full" || confirmed(view)) return false;
      spend.clearNotice();
      setAsking({ apply: () => apply("full") });
      return true;
    },
    [spend, view],
  );

  const confirmAfterRefusal = useCallback(
    (retry: () => void): void => {
      spend.clearNotice();
      // Main's word stands over this window's copy of the limits: read them
      // again, so the form shows what is stored (or that it cannot be read).
      void query.refetch();
      setAsking({ apply: retry });
    },
    [query, spend],
  );

  const dialog = (
    <>
      <FullAccessSpendDialog
        open={asking !== null}
        view={view}
        failed={failed}
        spend={spend}
        onRetry={() => {
          void query.refetch();
        }}
        onCancel={() => setAsking(null)}
        // The choice was applied by the write's own `onDone`.
        onConfirmed={() => setAsking(null)}
        onHandedToReauth={() => setAsking(null)}
        apply={asking?.apply ?? null}
      />
      <SpendReauthDialog model={spend.reauth} />
    </>
  );

  return { choose, holdSubmit, confirmAfterRefusal, dialog };
}

/**
 * The confirmation for a host with no permission choice of its own: a
 * transcript's Branch, which copies its source's Full access. Mounted only
 * once main has refused (so a transcript does not read the limits until it
 * needs them), it opens the confirmation at once and calls `retry` once it
 * is written. Give it a new `key` for each refusal.
 */
export function FullAccessConfirmationAfterRefusal({ retry }: { readonly retry: () => void }): JSX.Element {
  const gate = useFullAccessSpendGate();
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    gate.confirmAfterRefusal(retry);
  }, [gate, retry]);
  return gate.dialog;
}

function FullAccessSpendDialog({
  open,
  view,
  failed,
  spend,
  apply,
  onRetry,
  onCancel,
  onConfirmed,
  onHandedToReauth,
}: {
  readonly open: boolean;
  readonly view: SpendLimitsView | null;
  readonly failed: boolean;
  readonly spend: SpendChangeHandle;
  /** What becomes Full access once the confirmation is written. */
  readonly apply: Apply | null;
  readonly onRetry: () => void;
  readonly onCancel: () => void;
  readonly onConfirmed: () => void;
  readonly onHandedToReauth: () => void;
}): JSX.Element {
  const close = (): void => {
    if (spend.pending) return;
    onCancel();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        closeOnBackdropClick={false}
        onCancel={(event) => event.stopPropagation()}
        data-vex-spend-full-access={!open ? "closed" : view === null ? (failed ? "unread" : "loading") : "open"}
      >
        <DialogHeader>
          <DialogTitle>{FULL_ACCESS_TITLE}</DialogTitle>
          <DialogDescription>{FULL_ACCESS_LINE}</DialogDescription>
        </DialogHeader>
        {!open ? null : view === null ? (
          <>
            <DialogBody>
              <p
                className="text-sm text-ink-primary"
                role={failed ? "alert" : "status"}
                data-vex-spend-full-access-unread=""
              >
                {failed ? FULL_ACCESS_UNREADABLE : FULL_ACCESS_LOADING}
              </p>
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="quiet" onClick={close} data-vex-spend-full-access-cancel="">
                {CANCEL_KEY}
              </Button>
              {failed ? (
                <Button type="button" variant="quiet" onClick={onRetry} data-vex-spend-full-access-retry="">
                  {SPENDING_RETRY_KEY}
                </Button>
              ) : null}
              <Button type="button" disabled data-vex-spend-full-access-use="">
                {FULL_ACCESS_USE_KEY}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <ConfirmForm
            // A newer revision (a conflict, another window) starts the form
            // again from the values that stand now.
            key={view.revision}
            view={view}
            spend={spend}
            apply={apply}
            onCancel={close}
            onConfirmed={onConfirmed}
            onHandedToReauth={onHandedToReauth}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ConfirmForm({
  view,
  spend,
  apply,
  onCancel,
  onConfirmed,
  onHandedToReauth,
}: {
  readonly view: SpendLimitsView;
  readonly spend: SpendChangeHandle;
  readonly apply: Apply | null;
  readonly onCancel: () => void;
  readonly onConfirmed: () => void;
  readonly onHandedToReauth: () => void;
}): JSX.Element {
  const [perTrade, setPerTrade] = useState<SpendAmountDraft>(() => ({
    text: limitFieldText(view.perTradeUsd),
    noLimit: view.perTradeUsd === null,
  }));
  const [daily, setDaily] = useState<SpendAmountDraft>(() => ({
    text: limitFieldText(view.dailyUsd),
    noLimit: view.dailyUsd === null,
  }));
  const [errors, setErrors] = useState<{ readonly perTrade: string | null; readonly daily: string | null }>({
    perTrade: null,
    daily: null,
  });
  const [refusal, setRefusal] = useState<string | null>(null);
  const { announce, region } = useLiveAnnouncer();
  const formId = "vex-spend-full-access-form";

  async function use(): Promise<void> {
    if (spend.pending) return;
    const readTrade = perTrade.noLimit ? null : readUsdAmount(perTrade.text);
    const readDaily = daily.noLimit ? null : readUsdAmount(daily.text);
    const nextErrors = {
      perTrade: readTrade !== null && !readTrade.ok ? readTrade.message : null,
      daily: readDaily !== null && !readDaily.ok ? readDaily.message : null,
    };
    setErrors(nextErrors);
    if (nextErrors.perTrade !== null || nextErrors.daily !== null) {
      announce("error", nextErrors.perTrade ?? nextErrors.daily ?? "");
      return;
    }
    const perTradeUsd = readTrade !== null && readTrade.ok ? readTrade.value : null;
    const dailyUsd = readDaily !== null && readDaily.ok ? readDaily.value : null;
    setRefusal(null);
    const outcome = await spend.send(
      { kind: "limits", perTradeUsd, dailyUsd, confirm: true },
      view.revision,
      // Written, now or after "Confirm it's you": the choice becomes Full access.
      () => apply?.(),
    );
    switch (outcome.kind) {
      case "done":
        onConfirmed();
        return;
      case "reauth":
        onHandedToReauth();
        return;
      case "conflict":
        // The form starts again from the fresh values (its key) under the line.
        return;
      case "busy":
        return;
      case "refused":
        setRefusal(outcome.message);
        announce("error", outcome.message);
        return;
    }
  }

  const notice = refusal ?? spend.notice;

  return (
    <>
      {region}
      <DialogBody className="gap-4">
        <form
          id={formId}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            // Never the create of the sheet or dialog this was opened from.
            event.stopPropagation();
            void use();
          }}
        >
          <SpendAmountField
            name="perTrade"
            label={PER_TRADE_TITLE}
            draft={perTrade}
            error={errors.perTrade}
            disabled={spend.pending}
            autoFocus
            onChange={(next) => {
              setPerTrade(next);
              setErrors((current) => ({ ...current, perTrade: null }));
            }}
          />
          <SpendAmountField
            name="daily"
            label={PER_DAY_TITLE}
            draft={daily}
            error={errors.daily}
            disabled={spend.pending}
            onChange={(next) => {
              setDaily(next);
              setErrors((current) => ({ ...current, daily: null }));
            }}
          />
          <p className="text-sm text-ink-secondary" data-vex-spend-full-access-pause="">
            {view.paused ? PAUSE_HELP_ON : FULL_ACCESS_PAUSE_NOTE}
          </p>
        </form>
      </DialogBody>
      {notice !== null ? (
        <DialogPinnedSlot data-vex-spend-full-access-refusal="">
          <SubmitError submitError={notice} />
        </DialogPinnedSlot>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="quiet" onClick={onCancel} disabled={spend.pending} data-vex-spend-full-access-cancel="">
          {CANCEL_KEY}
        </Button>
        <Button type="submit" form={formId} disabled={spend.pending} data-vex-spend-full-access-use="">
          {spend.pending ? FULL_ACCESS_USE_BUSY_KEY : FULL_ACCESS_USE_KEY}
        </Button>
      </DialogFooter>
    </>
  );
}
