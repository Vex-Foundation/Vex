/**
 * One limit's field (docs/design/H3-DESKTOP.md section 4.27): an amount in US
 * dollars with "$" before it, and a "No limit" choice under it that holds
 * the field while it is chosen. Shared by the edit dialog and the first
 * Full-access confirmation so the two read and refuse an amount alike
 * (`readUsdAmount`).
 *
 * Presentational: the text and the choice are the caller's state.
 */

import { useId, type JSX, type Ref } from "react";
import { Input } from "../../components/ui/input.js";
import { Label } from "../../components/ui/label.js";
import { CONSENT_CHECKBOX_CLASS } from "../appShell/studio/projects/FullAccessConsent.js";
import { NO_LIMIT_CHOICE } from "./spend-copy.js";

export interface SpendAmountDraft {
  readonly text: string;
  readonly noLimit: boolean;
}

export function SpendAmountField({
  label,
  draft,
  error,
  disabled = false,
  autoFocus = false,
  inputRef,
  onChange,
  name,
}: {
  readonly label: string;
  readonly draft: SpendAmountDraft;
  readonly error: string | null;
  readonly disabled?: boolean;
  readonly autoFocus?: boolean;
  readonly inputRef?: Ref<HTMLInputElement>;
  readonly onChange: (next: SpendAmountDraft) => void;
  /** Names the field's markers (`data-vex-spend-amount`). */
  readonly name: string;
}): JSX.Element {
  const fieldId = useId();
  const noLimitId = useId();
  const errorId = `${fieldId}-error`;
  return (
    <div className="vex-spend-amount" data-vex-spend-amount={name}>
      <Label htmlFor={fieldId}>{label}</Label>
      <div className="vex-spend-amount__row">
        <span className="vex-spend-amount__sign" aria-hidden="true">
          $
        </span>
        <Input
          id={fieldId}
          ref={inputRef}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
          className="vex-spend-amount__input vex-num"
          value={draft.noLimit ? "" : draft.text}
          placeholder={draft.noLimit ? NO_LIMIT_CHOICE : "0"}
          disabled={disabled || draft.noLimit}
          aria-invalid={error !== null ? true : undefined}
          aria-describedby={error !== null ? errorId : undefined}
          onChange={(event) => onChange({ text: event.target.value, noLimit: draft.noLimit })}
          data-vex-spend-amount-input=""
        />
      </div>
      <label htmlFor={noLimitId} className="vex-spend-amount__none">
        <input
          id={noLimitId}
          type="checkbox"
          className={CONSENT_CHECKBOX_CLASS}
          checked={draft.noLimit}
          disabled={disabled}
          onChange={(event) => onChange({ text: draft.text, noLimit: event.target.checked })}
          data-vex-spend-amount-none=""
        />
        <span>{NO_LIMIT_CHOICE}</span>
      </label>
      {error !== null ? (
        <p id={errorId} className="text-xs text-danger" data-vex-spend-amount-error="">
          {error}
        </p>
      ) : null}
    </div>
  );
}
