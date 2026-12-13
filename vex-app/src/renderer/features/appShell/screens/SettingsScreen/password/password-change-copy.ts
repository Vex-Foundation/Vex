/**
 * The words of Settings > Vault > Change password, in one place for the row,
 * the dialog, their tests and the harness. Main's refusals arrive as their
 * own sentences (`main/secrets/password-change.ts`) and are shown as they are.
 */

export const PASSWORD_ROW_TITLE = "Password";
export const PASSWORD_ROW_HELP = "The password that seals your vault and every wallet key on this computer.";
export const PASSWORD_ROW_KEY = "Change password";

export const DIALOG_TITLE = "Change password";
/** The one line the person must read before changing it (owner's words). */
export const DIALOG_LINE =
  "Your wallets, keys and data stay as they are. Backups you made before this keep the old password.";

export const CURRENT_LABEL = "Current password";
export const NEW_LABEL = "New password";
export const CONFIRM_LABEL = "Confirm new password";

export const CANCEL_KEY = "Cancel";
export const SUBMIT_KEY = "Change password";
export const SUBMIT_BUSY_KEY = "Changing password…";

export const BUSY_LINE = "Changing the password. Your vault and wallet keys are being sealed again. Keep Vex open.";

export const WRONG_CURRENT = "The current password is incorrect.";

export const DONE_TITLE = "Password changed";
export const DONE_LINE = "Vex is still unlocked. Use the new password from now on.";
export const DONE_BACKUP_LINE =
  "Make a new backup so you have one that opens with the new password.";
export const CLOSE_KEY = "Close";
export const BACKUP_KEY = "Make a new backup";
export const BACKUP_BUSY_KEY = "Exporting…";
export function backupDoneLine(files: number): string {
  return `Backup made: ${String(files)} ${files === 1 ? "file" : "files"} in the folder you chose. It opens with the new password.`;
}
/** The title once the new backup is made: nothing is left to do. */
export const BACKED_UP_TITLE = "Password changed and backed up";
