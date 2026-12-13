/**
 * The recovery code on screen, once: setup's "Save your recovery code" step
 * and Settings > Vault's dialog both draw it with this sheet.
 *
 * The code stands large in the figure face, one group to a cell, so it can be
 * copied by hand without losing a place; a Copy key puts it on the clipboard
 * (the shell's own clipboard write, `lib/clipboard.ts`). Under it the person
 * types the code's LAST group back, which is how they show they saved it;
 * the parent's continue key waits for that (`onConfirmedChange`).
 *
 * The code lives in the parent's state only while this sheet is up; the
 * parent drops it when the step or the dialog ends. It is never logged,
 * stored or sent anywhere from here.
 */

import { useEffect, useId, useState, type JSX } from "react";
import { matchesRecoveryCodeLastGroup } from "@shared/vault-recovery-code.js";
import { Button } from "../../../components/ui/button.js";
import { Input } from "../../../components/ui/input.js";
import { Label } from "../../../components/ui/label.js";
import { useCopyFeedback } from "../../../lib/use-copy-feedback.js";
import { CODE_LABEL, CONFIRM_LABEL, CONFIRM_MISMATCH, COPIED_KEY, COPY_KEY, SAVE_LINE } from "./recovery-copy.js";

export interface RecoveryCodeSheetProps {
  readonly code: string;
  readonly onConfirmedChange: (confirmed: boolean) => void;
  /** Focus the confirmation field on arrival (the dialog); setup leaves focus to the page. */
  readonly autoFocusConfirm?: boolean;
  readonly disabled?: boolean;
  /** The warning line above the code; setup carries it as the step's own lead instead. */
  readonly showLine?: boolean;
}

export function RecoveryCodeSheet({
  code,
  onConfirmedChange,
  autoFocusConfirm = false,
  disabled = false,
  showLine = true,
}: RecoveryCodeSheetProps): JSX.Element {
  const confirmId = useId();
  const lineId = useId();
  const [typed, setTyped] = useState("");
  const { copied, onCopy } = useCopyFeedback(code);
  const confirmed = matchesRecoveryCodeLastGroup(code, typed);
  // Five symbols typed that are not the group: say so, once there is enough to judge.
  const mismatch = !confirmed && typed.replace(/[\s-]/g, "").length >= 5;
  const groups = code.split("-");

  useEffect(() => {
    onConfirmedChange(confirmed);
  }, [confirmed, onConfirmedChange]);

  return (
    <div className="vex-rcode" data-vex-recovery-sheet="">
      {showLine ? <p className="vex-rcode__line">{SAVE_LINE}</p> : null}
      <figure className="vex-rcode__box" aria-labelledby={`${lineId}-label`}>
        <figcaption id={`${lineId}-label`} className="vex-rcode__label">
          {CODE_LABEL}
        </figcaption>
        <p className="vex-rcode__code" data-vex-recovery-code="">
          <span className="sr-only">{code}</span>
          {groups.map((group, index) => (
            <span key={`${String(index)}-${group}`} className="vex-rcode__group" aria-hidden="true">
              {group}
            </span>
          ))}
        </p>
        <Button
          type="button"
          variant="quiet"
          size="sm"
          className="vex-rcode__copy"
          onClick={onCopy}
          disabled={disabled}
          data-vex-recovery-copy={copied ? "copied" : ""}
        >
          {copied ? COPIED_KEY : COPY_KEY}
        </Button>
      </figure>
      <div className="vex-rcode__confirm">
        <Label htmlFor={confirmId}>{CONFIRM_LABEL}</Label>
        <Input
          id={confirmId}
          value={typed}
          autoFocus={autoFocusConfirm}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={12}
          disabled={disabled}
          className="vex-rcode__confirm-field"
          aria-invalid={mismatch ? true : undefined}
          aria-describedby={mismatch ? `${confirmId}-error` : undefined}
          onChange={(event) => setTyped(event.target.value)}
          data-vex-recovery-confirm={confirmed ? "matched" : ""}
        />
        {mismatch ? (
          <p id={`${confirmId}-error`} className="text-xs text-danger" data-vex-recovery-confirm-error="">
            {CONFIRM_MISMATCH}
          </p>
        ) : null}
      </div>
    </div>
  );
}
