/**
 * Settings > Vault > Recovery code: make a code, or a new one (docs/design/
 * H3-DESKTOP.md section 4.26; the H3 dialog of section 5.2, drawn like
 * Change password).
 *
 * Phases: `password` (the master password, asked again; a new code warns that
 * the old one stops working), `busy` (keys held, Esc and the backdrop
 * ignored), `code` (the code once, with the same save-and-confirm step as
 * setup: Done waits for the last group typed back).
 *
 * The password stays in its uncontrolled field (a length boolean is the only
 * state) and is wiped when the call returns. The code is held in this
 * dialog's state only while the code page is up and dropped when it closes;
 * main keeps no copy of it.
 */

import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { PASSWORD_MIN_LENGTH } from "@shared/schemas/secrets.js";
import { Button } from "../../../../../components/ui/button.js";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPinnedSlot,
  DialogTitle,
} from "../../../../../components/ui/dialog.js";
import { Label } from "../../../../../components/ui/label.js";
import { PasswordField } from "../../../../../components/common/PasswordField.js";
import { SubmitError } from "../../../../../components/ui/submit-error.js";
import { useLiveAnnouncer } from "../../../../../components/ui/live-region.js";
import { getErrorCopy } from "../../../../../lib/errors/error-copy.js";
import { RecoveryCodeSheet } from "../../../../secrets/recovery/RecoveryCodeSheet.js";
import {
  CANCEL_KEY,
  CLOSE_ANYWAY_KEY,
  CLOSE_ANYWAY_LINE,
  DIALOG_LINE,
  DIALOG_REPLACE_WARNING,
  DIALOG_TITLE_CREATE,
  DIALOG_TITLE_REPLACE,
  DONE_KEY,
  MAKE_BUSY_KEY,
  MAKE_KEY,
  PASSWORD_LABEL,
  SAVE_TITLE,
} from "../../../../secrets/recovery/recovery-copy.js";

export type RecoveryCodeDialogPhase = "password" | "busy" | "code";

export interface RecoveryCodeDialogProps {
  readonly open: boolean;
  /** A code is set up already: making one replaces it. */
  readonly replacing: boolean;
  readonly onClose: () => void;
  /** Main made the code (the record exists from now on). */
  readonly onMade: () => void;
}

const FORM_ID = "vex-recovery-code-form";
const PASSWORD_ID = "vex-recovery-code-password";

export function RecoveryCodeDialog({ open, replacing, onClose, onMade }: RecoveryCodeDialogProps): JSX.Element {
  const [phase, setPhase] = useState<RecoveryCodeDialogPhase>("password");
  const [longEnough, setLongEnough] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const { announce, region } = useLiveAnnouncer();
  const onConfirmedChange = useCallback((next: boolean) => setConfirmed(next), []);

  // Each opening starts on an empty form.
  useEffect(() => {
    if (!open) return;
    setPhase("password");
    setLongEnough(false);
    setPasswordError(null);
    setSubmitError(null);
    setCode(null);
    setConfirmed(false);
  }, [open]);

  const busy = phase === "busy";

  const close = (): void => {
    if (busy) return;
    if (passwordRef.current !== null) passwordRef.current.value = "";
    setCode(null);
    onClose();
  };

  async function make(): Promise<void> {
    const password = passwordRef.current?.value ?? "";
    if (phase !== "password" || password.length < PASSWORD_MIN_LENGTH) return;
    setPasswordError(null);
    setSubmitError(null);
    setPhase("busy");
    const result = await window.vex.vaultRecovery.create({ password });
    if (passwordRef.current !== null) passwordRef.current.value = "";
    setLongEnough(false);
    if (result.ok) {
      setCode(result.data.code);
      setPhase("code");
      onMade();
      announce("info", SAVE_TITLE);
      return;
    }
    setPhase("password");
    if (result.error.code === "wallet.password_invalid") {
      setPasswordError(result.error.message);
      announce("error", result.error.message);
      passwordRef.current?.focus();
      return;
    }
    const message = getErrorCopy(result.error).message;
    setSubmitError(message);
    announce("error", message);
  }

  const title = phase === "code" ? SAVE_TITLE : replacing ? DIALOG_TITLE_REPLACE : DIALOG_TITLE_CREATE;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent closeOnBackdropClick={false} data-vex-recovery-dialog={phase}>
        {region}
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {phase === "code" ? null : <DialogDescription>{DIALOG_LINE}</DialogDescription>}
        </DialogHeader>

        <DialogBody className="gap-4">
          {phase === "code" && code !== null ? (
            <>
              <RecoveryCodeSheet code={code} onConfirmedChange={onConfirmedChange} autoFocusConfirm />
              {!confirmed ? (
                <p className="text-xs text-ink-secondary" data-vex-recovery-dialog-close-line="">
                  {CLOSE_ANYWAY_LINE}
                </p>
              ) : null}
            </>
          ) : (
            <form
              id={FORM_ID}
              noValidate
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault();
                void make();
              }}
            >
              {replacing ? (
                <p className="text-sm text-ink-primary" data-vex-recovery-dialog-warning="">
                  {DIALOG_REPLACE_WARNING}
                </p>
              ) : null}
              <div className="flex flex-col gap-2">
                <Label htmlFor={PASSWORD_ID}>{PASSWORD_LABEL}</Label>
                <PasswordField
                  id={PASSWORD_ID}
                  ref={passwordRef}
                  autoComplete="current-password"
                  autoFocus
                  disabled={busy}
                  aria-invalid={passwordError !== null ? true : undefined}
                  aria-describedby={passwordError !== null ? `${PASSWORD_ID}-error` : undefined}
                  onChange={(event) => {
                    setLongEnough(event.target.value.length >= PASSWORD_MIN_LENGTH);
                    if (passwordError !== null) setPasswordError(null);
                  }}
                  data-vex-recovery-dialog-password=""
                />
                {passwordError !== null ? (
                  <p id={`${PASSWORD_ID}-error`} className="text-xs text-danger" data-vex-recovery-dialog-error="password">
                    {passwordError}
                  </p>
                ) : null}
              </div>
            </form>
          )}
        </DialogBody>

        {submitError !== null ? (
          <DialogPinnedSlot data-vex-recovery-dialog-refusal="">
            <SubmitError submitError={submitError} />
          </DialogPinnedSlot>
        ) : null}

        <DialogFooter>
          {phase === "code" ? (
            <>
              {!confirmed ? (
                <Button type="button" variant="quiet" onClick={close} data-vex-recovery-dialog-close="">
                  {CLOSE_ANYWAY_KEY}
                </Button>
              ) : null}
              <Button type="button" disabled={!confirmed} onClick={close} data-vex-recovery-dialog-done="">
                {DONE_KEY}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="quiet" onClick={close} disabled={busy} data-vex-recovery-dialog-cancel="">
                {CANCEL_KEY}
              </Button>
              <Button
                type="submit"
                form={FORM_ID}
                disabled={busy || !longEnough}
                data-vex-recovery-dialog-make=""
              >
                {busy ? MAKE_BUSY_KEY : MAKE_KEY}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
