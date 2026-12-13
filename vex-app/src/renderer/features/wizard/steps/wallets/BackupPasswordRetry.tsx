/**
 * Restore one keystore file with ITS OWN password. Shown when the picked file
 * did not open with the current master password: a backup saved before the
 * password was changed keeps the old one. Main decrypts it with the password
 * given here and seals it again with the current master password; the file
 * itself is never changed.
 *
 * The password lives only in the uncontrolled field, is cleared before the
 * call is awaited, and never enters React state or a query cache. Main owns
 * the file picker, so the file is picked again.
 */

import { useRef, useState, type FormEvent, type JSX } from "react";
import type { Result } from "@shared/ipc/result.js";
import { PASSWORD_MIN_LENGTH } from "@shared/schemas/secrets.js";
import type { WalletChain, WalletRestoreResult } from "@shared/schemas/wallets.js";
import { Button } from "../../../../components/ui/button.js";
import { Label } from "../../../../components/ui/label.js";
import { PasswordField } from "../../../../components/common/PasswordField.js";

export const BACKUP_PASSWORD_LINE =
  "This file does not open with your current password. If it was saved before you changed the password, enter the password it was saved with, then pick the file again.";
export const BACKUP_PASSWORD_LABEL = "The backup's password";
export const BACKUP_PASSWORD_KEY = "Restore with this password";
export const BACKUP_PASSWORD_WRONG = "That password does not open this file either.";

export interface BackupPasswordRetryProps {
  readonly chain: WalletChain;
  readonly restore: (backupPassword: string) => Promise<Result<WalletRestoreResult>>;
  readonly onRestored: (restored: WalletRestoreResult) => void;
}

export function BackupPasswordRetry({ chain, restore, onRestored }: BackupPasswordRetryProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [longEnough, setLongEnough] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = `vex-wallet-backup-password-${chain}`;

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const input = inputRef.current;
    if (input === null || input.value.length < PASSWORD_MIN_LENGTH) return;
    const backupPassword = input.value;
    input.value = "";
    setLongEnough(false);
    setError(null);
    setPending(true);
    try {
      const result = await restore(backupPassword);
      if (result.ok) {
        onRestored(result.data);
      } else if (result.error.code === "wallet.password_invalid") {
        setError(BACKUP_PASSWORD_WRONG);
      } else if (result.error.code !== "internal.cancelled") {
        setError(result.error.message);
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <form
      className="vex-wz-card flex flex-col gap-3"
      data-vex-wallet-backup-password={chain}
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      <p className="vex-wz-text">{BACKUP_PASSWORD_LINE}</p>
      <div className="flex flex-col gap-2">
        <Label htmlFor={inputId}>{BACKUP_PASSWORD_LABEL}</Label>
        <PasswordField
          id={inputId}
          ref={inputRef}
          autoComplete="off"
          disabled={pending}
          onChange={(event) => setLongEnough(event.target.value.length >= PASSWORD_MIN_LENGTH)}
        />
      </div>
      {error !== null ? (
        <p className="text-sm text-danger" role="alert" data-vex-wallet-backup-password-error="">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" variant="quiet" size="sm" disabled={pending || !longEnough}>
          {pending ? "Restoring…" : BACKUP_PASSWORD_KEY}
        </Button>
      </div>
    </form>
  );
}
