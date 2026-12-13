/**
 * The lock screen's "Choose a new master password" view (docs/design/
 * H3-DESKTOP.md section 4.26), shown after the recovery code opened the
 * vault. It cannot be dismissed: main holds the vault (nothing signs, no
 * secret is handed out) until a new password is set, and Vex goes on only
 * after it.
 *
 * The new password meets setup's rules exactly, as Change password does: the
 * creation floor (`PASSWORD_CREATE_MIN`), the match (`keystorePasswordSchema`)
 * and the zxcvbn gate with setup's meter. The pair lives in React Hook Form's
 * fields only, wiped when the call returns, and goes straight to the bridge.
 *
 * A refusal main cannot get past while held (a change that locked Vex to
 * finish, a key that does not open) offers the way back to the lock screen.
 */

import { useRef, useState, type JSX } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { keystorePasswordSchema, PASSWORD_CREATE_MIN, type KeystorePasswordInput } from "@shared/schemas/wizard.js";
import { Button } from "../../../components/ui/button.js";
import { Label } from "../../../components/ui/label.js";
import { PasswordField } from "../../../components/common/PasswordField.js";
import { StageSquare } from "../../../components/onboarding/StageFrame.js";
import { PasswordStrength } from "../../wizard/steps/keystore/PasswordStrength.js";
import { useMasterPasswordStrength } from "../../wizard/steps/keystore/useMasterPasswordStrength.js";
import {
  BACK_TO_LOCK_KEY,
  NEW_BUSY_KEY,
  NEW_BUSY_LINE,
  NEW_CONFIRM_LABEL,
  NEW_KEY,
  NEW_LABEL,
  NEW_PASSWORD_LINE,
  NEW_PASSWORD_TITLE,
} from "./recovery-copy.js";

export interface RecoveryNewPasswordViewProps {
  /** The new password is set and the hold is over: Vex goes on. */
  readonly onDone: () => void;
  /** Main cannot finish while held: back to the lock screen (Vex is locked first). */
  readonly onExit: () => void;
}

const NEW_ID = "vex-unlock-recovery-new";
const CONFIRM_ID = "vex-unlock-recovery-confirm";
const METER_ID = "vex-unlock-recovery-meter";

export function RecoveryNewPasswordView({ onDone, onExit }: RecoveryNewPasswordViewProps): JSX.Element {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stuck, setStuck] = useState(false);
  const newRef = useRef<HTMLInputElement | null>(null);
  const confirmRef = useRef<HTMLInputElement | null>(null);
  const form = useForm<KeystorePasswordInput>({
    resolver: zodResolver(keystorePasswordSchema),
    defaultValues: { password: "", confirm: "" },
    mode: "onChange",
  });
  const newReg = form.register("password");
  const confirmReg = form.register("confirm");
  const newValue = form.watch("password");
  const confirmValue = form.watch("confirm");
  const strength = useMasterPasswordStrength(newValue);
  const meetsStrengthGate = newValue.length >= PASSWORD_CREATE_MIN && strength.meetsMinimumScore;
  const confirmError = form.formState.errors.confirm?.message;
  const canSubmit = !pending && !stuck && meetsStrengthGate && confirmValue === newValue && confirmValue.length > 0;

  const wipe = (): void => {
    if (newRef.current !== null) newRef.current.value = "";
    if (confirmRef.current !== null) confirmRef.current.value = "";
    form.reset({ password: "", confirm: "" });
  };

  const onSubmit = form.handleSubmit(async (values) => {
    if (!canSubmit) return;
    setPending(true);
    setError(null);
    try {
      const result = await window.vex.vaultRecovery.setNewPassword({ newPassword: values.password });
      if (result.ok) {
        wipe();
        onDone();
        return;
      }
      setError(result.error.message);
      // An unchanged password is the person's to fix; anything else that
      // cannot be retried leaves the lock screen as the way on.
      if (!result.error.retryable && result.error.code !== "validation.invalid_input") setStuck(true);
    } catch {
      setError("Vex could not reach the vault. Try again.");
    } finally {
      setPending(false);
    }
  });

  async function backToLock(): Promise<void> {
    wipe();
    try {
      await window.vex.secrets.lock();
    } finally {
      onExit();
    }
  }

  return (
    <section
      aria-labelledby="vex-unlock-recovery-new-title"
      className="vex-unl__form"
      data-vex-unlock-recovery="new-password"
    >
      <h1 id="vex-unlock-recovery-new-title" className="vex-lock__title">
        {NEW_PASSWORD_TITLE}
      </h1>
      <p className="vex-lock__lead">{NEW_PASSWORD_LINE}</p>
      <form
        onSubmit={(event) => {
          void onSubmit(event);
        }}
        className="vex-unl__fields"
        noValidate
      >
        <Label htmlFor={NEW_ID} className="vex-unl__lab">
          {NEW_LABEL}
        </Label>
        <div className="vex-unl__field">
          <PasswordField
            id={NEW_ID}
            autoComplete="new-password"
            autoFocus
            disabled={pending || stuck}
            aria-describedby={METER_ID}
            {...newReg}
            ref={(el) => {
              newReg.ref(el);
              newRef.current = el;
            }}
            data-vex-unlock-recovery-new=""
          />
        </div>
        <div className="vex-unl__meter">
          <PasswordStrength
            id={METER_ID}
            length={newValue.length}
            ready={strength.ready}
            score={strength.score}
            label={strength.label}
            blocked={!meetsStrengthGate}
            warning={strength.warning}
            suggestions={strength.suggestions}
          />
        </div>
        <Label htmlFor={CONFIRM_ID} className="vex-unl__lab vex-unl__lab--next">
          {NEW_CONFIRM_LABEL}
        </Label>
        <div className="vex-unl__field">
          <PasswordField
            id={CONFIRM_ID}
            autoComplete="new-password"
            disabled={pending || stuck}
            aria-invalid={confirmError !== undefined && confirmValue.length > 0 ? true : undefined}
            {...confirmReg}
            ref={(el) => {
              confirmReg.ref(el);
              confirmRef.current = el;
            }}
            data-vex-unlock-recovery-confirm=""
          />
        </div>
        {confirmError !== undefined && confirmValue.length > 0 ? (
          <div className="vex-unl__alert" data-vex-unlock-alert="confirm">
            <StageSquare kind="failed" />
            <span role="alert">{confirmError}</span>
          </div>
        ) : null}
        {pending ? (
          <p role="status" className="vex-unl__touch-note" data-vex-unlock-recovery-busy="">
            {NEW_BUSY_LINE}
          </p>
        ) : null}
        {error !== null ? (
          <div className="vex-unl__alert" data-vex-unlock-alert="recovery-new">
            <StageSquare kind="failed" />
            <span role="alert">{error}</span>
          </div>
        ) : null}
        <Button
          type="submit"
          variant="armed"
          data-armed={canSubmit}
          data-busy={pending ? "" : undefined}
          disabled={!canSubmit}
          className="vex-unl__go"
          data-vex-unlock-recovery-set=""
        >
          {pending ? (
            NEW_BUSY_KEY
          ) : (
            <>
              {NEW_KEY}
              <span aria-hidden>→</span>
            </>
          )}
        </Button>
      </form>
      {stuck ? (
        <button
          type="button"
          onClick={() => void backToLock()}
          className="vex-unl__forgot"
          data-vex-unlock-recovery-exit=""
        >
          {BACK_TO_LOCK_KEY}
          <span aria-hidden>→</span>
        </button>
      ) : null}
    </section>
  );
}
