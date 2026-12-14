/**
 * EDIT ONE LIMIT (docs/design/H3-DESKTOP.md section 4.27; the kit dialog of
 * section 5.2): Settings > Spending's Per trade or Per day, opened by the
 * row's Edit key. The amount in US dollars, or "No limit"; Cancel and Save.
 *
 * Save sends the new value with the other limit as it stands, against the
 * revision on screen, through `useSpendChange`. Main decides the rest:
 * lowering lands at once and the dialog closes; raising, or No limit, comes
 * back as `spend.reauth_required` and the dialog gives way to "Confirm it's
 * you" (cancelling that leaves the limit as it was); a newer revision closes
 * it with the section's conflict line over the fresh values; `spend.invalid`
 * is main's sentence over the foot, the form as it was.
 */

import { useEffect, useId, useState, type JSX } from "react";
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
import { SpendAmountField, type SpendAmountDraft } from "./SpendAmountField.js";
import {
  AMOUNT_LABEL,
  CANCEL_KEY,
  limitDialogLine,
  limitDialogTitle,
  limitFieldText,
  NO_LIMIT_LINE,
  readUsdAmount,
  SAVE_BUSY_KEY,
  SAVE_KEY,
  type SpendLimitField,
} from "./spend-copy.js";
import type { SpendChangeHandle } from "./useSpendChange.js";

export function SpendLimitDialog({
  field,
  view,
  spend,
  onClose,
}: {
  /** The limit being edited; null while closed. */
  readonly field: SpendLimitField | null;
  readonly view: SpendLimitsView | null;
  readonly spend: SpendChangeHandle;
  readonly onClose: () => void;
}): JSX.Element {
  const open = field !== null && view !== null;
  const close = (): void => {
    if (spend.pending) return;
    onClose();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent closeOnBackdropClick={false} data-vex-spend-edit={field ?? "closed"}>
        {open ? <LimitForm field={field} view={view} spend={spend} onClose={close} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function LimitForm({
  field,
  view,
  spend,
  onClose,
}: {
  readonly field: SpendLimitField;
  readonly view: SpendLimitsView;
  readonly spend: SpendChangeHandle;
  readonly onClose: () => void;
}): JSX.Element {
  const formId = useId();
  const current = field === "perTrade" ? view.perTradeUsd : view.dailyUsd;
  const [draft, setDraft] = useState<SpendAmountDraft>(() => ({
    text: limitFieldText(current),
    noLimit: current === null,
  }));
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const { announce, region } = useLiveAnnouncer();

  // A field error is about what was typed: typing again clears it.
  useEffect(() => {
    setFieldError(null);
  }, [draft]);

  async function save(): Promise<void> {
    if (spend.pending) return;
    let value: number | null = null;
    if (!draft.noLimit) {
      const read = readUsdAmount(draft.text);
      if (!read.ok) {
        setFieldError(read.message);
        announce("error", read.message);
        return;
      }
      value = read.value;
    }
    if (value === current) {
      onClose();
      return;
    }
    setRefusal(null);
    const outcome = await spend.send(
      {
        kind: "limits",
        perTradeUsd: field === "perTrade" ? value : view.perTradeUsd,
        dailyUsd: field === "daily" ? value : view.dailyUsd,
      },
      view.revision,
    );
    if (outcome.kind === "refused") {
      setRefusal(outcome.message);
      announce("error", outcome.message);
      return;
    }
    // Written, handed to the re-auth dialog, or a newer revision: the section
    // shows what is true now.
    onClose();
  }

  return (
    <>
      {region}
      <DialogHeader>
        <DialogTitle>{limitDialogTitle(field)}</DialogTitle>
        <DialogDescription>{limitDialogLine(field)}</DialogDescription>
      </DialogHeader>
      <DialogBody className="gap-3">
        <form
          id={formId}
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void save();
          }}
        >
          <SpendAmountField
            name={field}
            label={AMOUNT_LABEL}
            draft={draft}
            error={fieldError}
            disabled={spend.pending}
            autoFocus
            onChange={setDraft}
          />
          {draft.noLimit ? (
            <p className="text-sm text-ink-secondary" data-vex-spend-edit-none-line="">
              {NO_LIMIT_LINE}
            </p>
          ) : null}
        </form>
      </DialogBody>
      {refusal !== null ? (
        <DialogPinnedSlot data-vex-spend-edit-refusal="">
          <SubmitError submitError={refusal} />
        </DialogPinnedSlot>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="quiet" onClick={onClose} disabled={spend.pending} data-vex-spend-edit-cancel="">
          {CANCEL_KEY}
        </Button>
        <Button type="submit" form={formId} disabled={spend.pending} data-vex-spend-edit-save="">
          {spend.pending ? SAVE_BUSY_KEY : SAVE_KEY}
        </Button>
      </DialogFooter>
    </>
  );
}
