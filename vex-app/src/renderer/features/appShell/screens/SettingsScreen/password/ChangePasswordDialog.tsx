/**
 * Settings > Vault > Change password (docs/design/H3-DESKTOP.md section 4.23;
 * the H3 dialog of section 5.2).
 *
 * Three fields: the current password, the new one and its confirmation. The
 * new password meets setup's rules exactly: the creation floor
 * (`PASSWORD_CREATE_MIN`), the match (`keystorePasswordSchema`, the setup
 * form's own schema and words) and the zxcvbn gate with setup's meter
 * (`useMasterPasswordStrength`, `PasswordStrength`).
 *
 * The passwords never enter long-lived React state: the current one stays in
 * its uncontrolled field (a length boolean is the only state), the new pair in
 * React Hook Form's fields, as in setup; all three are wiped when the call
 * returns. The call goes straight to the bridge, not through a TanStack
 * mutation, so no mutation cache ever holds them. The renderer receives a
 * result code and a sentence; nothing else.
 *
 * Phases: `form`, `busy` (keys held, Esc and the backdrop ignored), `done`
 * ("Password changed", with Make a new backup: the existing Export all wallets
 * flow, whose folder picker main owns).
 */

import { useEffect, useRef, useState, type JSX } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  keystorePasswordSchema,
  PASSWORD_CREATE_MIN,
  type KeystorePasswordInput,
} from "@shared/schemas/wizard.js";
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
import { useExportAllWallets } from "../../../../../lib/api/wallets.js";
import { PasswordStrength } from "../../../../wizard/steps/keystore/PasswordStrength.js";
import { useMasterPasswordStrength } from "../../../../wizard/steps/keystore/useMasterPasswordStrength.js";
import {
  BACKED_UP_TITLE,
  BACKUP_BUSY_KEY,
  BACKUP_KEY,
  backupDoneLine,
  BUSY_LINE,
  CANCEL_KEY,
  CLOSE_KEY,
  CONFIRM_LABEL,
  CURRENT_LABEL,
  DIALOG_LINE,
  DIALOG_TITLE,
  DONE_BACKUP_LINE,
  DONE_LINE,
  DONE_TITLE,
  NEW_LABEL,
  SUBMIT_BUSY_KEY,
  SUBMIT_KEY,
  WRONG_CURRENT,
} from "./password-change-copy.js";

export type ChangePasswordPhase = "form" | "busy" | "done";

export interface ChangePasswordDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

const FORM_ID = "vex-change-password-form";
const CURRENT_ID = "vex-change-password-current";
const NEW_ID = "vex-change-password-new";
const CONFIRM_ID = "vex-change-password-confirm";
const METER_ID = "vex-change-password-meter";

export function ChangePasswordDialog({ open, onClose }: ChangePasswordDialogProps): JSX.Element {
  const [phase, setPhase] = useState<ChangePasswordPhase>("form");
  const [currentLongEnough, setCurrentLongEnough] = useState(false);
  const [currentError, setCurrentError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [backupLine, setBackupLine] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const currentRef = useRef<HTMLInputElement | null>(null);
  const newRef = useRef<HTMLInputElement | null>(null);
  const confirmRef = useRef<HTMLInputElement | null>(null);
  const { announce, region } = useLiveAnnouncer();
  const exportAll = useExportAllWallets();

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

  const wipe = (): void => {
    if (currentRef.current !== null) currentRef.current.value = "";
    if (newRef.current !== null) newRef.current.value = "";
    if (confirmRef.current !== null) confirmRef.current.value = "";
    form.reset({ password: "", confirm: "" });
    setCurrentLongEnough(false);
  };

  // Each opening starts on an empty form.
  useEffect(() => {
    if (!open) return;
    setPhase("form");
    setCurrentError(null);
    setSubmitError(null);
    setBackupLine(null);
    setBackupError(null);
  }, [open]);

  const busy = phase === "busy";
  const canSubmit =
    phase === "form" && currentLongEnough && meetsStrengthGate && confirmValue === newValue && confirmValue.length > 0;

  const close = (): void => {
    if (busy) return;
    wipe();
    onClose();
  };

  const onSubmit = form.handleSubmit(async (values) => {
    const currentPassword = currentRef.current?.value ?? "";
    if (!canSubmit || currentPassword.length < PASSWORD_MIN_LENGTH) return;
    setCurrentError(null);
    setSubmitError(null);
    setPhase("busy");
    const result = await window.vex.secrets.changePassword({ currentPassword, newPassword: values.password });
    if (result.ok) {
      wipe();
      setPhase("done");
      announce("info", DONE_TITLE);
      return;
    }
    setPhase("form");
    if (result.error.code === "wallet.password_invalid") {
      if (currentRef.current !== null) currentRef.current.value = "";
      setCurrentLongEnough(false);
      setCurrentError(WRONG_CURRENT);
      announce("error", WRONG_CURRENT);
      currentRef.current?.focus();
      return;
    }
    setSubmitError(result.error.message);
    announce("error", result.error.message);
  });

  const makeBackup = async (): Promise<void> => {
    setBackupLine(null);
    setBackupError(null);
    const result = await exportAll.mutateAsync();
    if (result.ok) {
      const line = backupDoneLine(result.data.files.length);
      setBackupLine(line);
      announce("info", line);
    } else if (result.error.code !== "internal.cancelled") {
      setBackupError(result.error.message);
      announce("error", result.error.message);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent closeOnBackdropClick={false} data-vex-change-password={phase}>
        {region}
        <DialogHeader>
          <DialogTitle>{phase === "done" ? (backupLine !== null ? BACKED_UP_TITLE : DONE_TITLE) : DIALOG_TITLE}</DialogTitle>
          <DialogDescription data-vex-change-password-line="">
            {phase === "done" ? DONE_LINE : DIALOG_LINE}
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="gap-4">
          {phase === "done" ? (
            <div className="flex flex-col gap-2" data-vex-change-password-done="">
              {/* Once the backup is made the ask goes, and so does its key (owner, 2026-12-13). */}
              {backupLine === null ? <p className="text-sm text-ink-secondary">{DONE_BACKUP_LINE}</p> : null}
              {backupLine !== null ? (
                <p className="text-sm text-ink-secondary" data-vex-change-password-backup="done">
                  {backupLine}
                </p>
              ) : null}
            </div>
          ) : (
            <form
              id={FORM_ID}
              noValidate
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                void onSubmit(event);
              }}
            >
              <div className="flex flex-col gap-2">
                <Label htmlFor={CURRENT_ID}>{CURRENT_LABEL}</Label>
                <PasswordField
                  id={CURRENT_ID}
                  ref={currentRef}
                  autoComplete="current-password"
                  autoFocus
                  disabled={busy}
                  aria-invalid={currentError !== null ? true : undefined}
                  aria-describedby={currentError !== null ? `${CURRENT_ID}-error` : undefined}
                  onChange={(event) => {
                    setCurrentLongEnough(event.target.value.length >= PASSWORD_MIN_LENGTH);
                    if (currentError !== null) setCurrentError(null);
                  }}
                  data-vex-change-password-current=""
                />
                {currentError !== null ? (
                  <p id={`${CURRENT_ID}-error`} className="text-xs text-danger" data-vex-change-password-error="current">
                    {currentError}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor={NEW_ID}>{NEW_LABEL}</Label>
                <PasswordField
                  id={NEW_ID}
                  disabled={busy}
                  aria-describedby={METER_ID}
                  {...newReg}
                  ref={(el) => {
                    newReg.ref(el);
                    newRef.current = el;
                  }}
                  data-vex-change-password-new=""
                />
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

              <div className="flex flex-col gap-2">
                <Label htmlFor={CONFIRM_ID}>{CONFIRM_LABEL}</Label>
                <PasswordField
                  id={CONFIRM_ID}
                  disabled={busy}
                  aria-invalid={confirmError !== undefined && confirmValue.length > 0 ? true : undefined}
                  aria-describedby={confirmError !== undefined && confirmValue.length > 0 ? `${CONFIRM_ID}-error` : undefined}
                  {...confirmReg}
                  ref={(el) => {
                    confirmReg.ref(el);
                    confirmRef.current = el;
                  }}
                  data-vex-change-password-confirm=""
                />
                {confirmError !== undefined && confirmValue.length > 0 ? (
                  <p id={`${CONFIRM_ID}-error`} className="text-xs text-danger" data-vex-change-password-error="confirm">
                    {confirmError}
                  </p>
                ) : null}
              </div>

              {busy ? (
                <p role="status" className="text-sm text-ink-secondary" data-vex-change-password-busy="">
                  {BUSY_LINE}
                </p>
              ) : null}
            </form>
          )}
        </DialogBody>

        {submitError !== null || backupError !== null ? (
          <DialogPinnedSlot data-vex-change-password-refusal="">
            <SubmitError submitError={submitError ?? backupError} />
          </DialogPinnedSlot>
        ) : null}

        <DialogFooter>
          {phase === "done" ? (
            <>
              <Button type="button" variant="quiet" onClick={close} data-vex-change-password-close="">
                {CLOSE_KEY}
              </Button>
              {backupLine === null ? (
                <Button
                  type="button"
                  disabled={exportAll.isPending}
                  onClick={() => {
                    void makeBackup();
                  }}
                  data-vex-change-password-backup-key=""
                >
                  {exportAll.isPending ? BACKUP_BUSY_KEY : BACKUP_KEY}
                </Button>
              ) : null}
            </>
          ) : (
            <>
              <Button type="button" variant="quiet" onClick={close} disabled={busy} data-vex-change-password-cancel="">
                {CANCEL_KEY}
              </Button>
              <Button type="submit" form={FORM_ID} disabled={!canSubmit} data-vex-change-password-submit="">
                {busy ? SUBMIT_BUSY_KEY : SUBMIT_KEY}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
