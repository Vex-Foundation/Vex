/**
 * The words of the vault recovery code, in one place for setup's step,
 * Settings > Vault's row and dialog, the lock screen's views, their tests and
 * the harness. Main's refusals arrive as their own sentences
 * (`main/secrets/recovery/service.ts`) and are shown as they are.
 */

/** Setup's step and the dialog's code page. */
export const SAVE_TITLE = "Save your recovery code";
export const SAVE_LINE =
  "If you forget your master password, this code opens your vault. Anyone with this code and this computer can open it too. Write it down and keep it offline.";
export const CODE_LABEL = "Your recovery code";
export const COPY_KEY = "Copy";
export const COPIED_KEY = "Copied";
export const CONFIRM_LABEL = "Type the last group to confirm you saved it";
export const CONFIRM_MISMATCH = "That is not the last group of your code.";
export const CONTINUE_KEY = "I saved it, continue";
export const SKIP_KEY = "Skip for now";
export const SKIP_WARNING =
  "Without a recovery code, a forgotten password means setting up a new vault. You can make one later in Settings > Vault.";
export const CREATING_LINE = "Making your recovery code…";

/** Settings > Vault. */
export const ROW_TITLE = "Recovery code";
export const ROW_HELP_ON = "Set up. If you forget your master password, your code opens the vault.";
export const ROW_HELP_OFF = "Not set up. Without a code, a forgotten master password means a new vault.";
export const ROW_HELP_LAPSED = "Your code stopped working when the master password changed. Make a new code.";
export const ROW_KEY_CREATE = "Create code";
export const ROW_KEY_REPLACE = "Make a new code";

export const DIALOG_TITLE_CREATE = "Create a recovery code";
export const DIALOG_TITLE_REPLACE = "Make a new recovery code";
export const DIALOG_LINE =
  "A recovery code opens your vault if you forget your master password. Enter your master password to make one.";
export const DIALOG_REPLACE_WARNING = "Your old code stops working as soon as the new one is made.";
export const PASSWORD_LABEL = "Master password";
export const CANCEL_KEY = "Cancel";
export const MAKE_KEY = "Make code";
export const MAKE_BUSY_KEY = "Making code…";
export const DONE_KEY = "Done";
export const CLOSE_ANYWAY_KEY = "Close without confirming";
export const CLOSE_ANYWAY_LINE = "The code is made. If you close now, make sure you wrote it down.";

/** The lock screen. */
export const FORGOT_KEY = "I forgot my password";
export const RECOVER_TITLE = "Use your recovery code";
export const RECOVER_LINE = "Enter the recovery code you saved when you set up Vex or made one in Settings. It starts with VEXR.";
export const RECOVER_LABEL = "Recovery code";
export const RECOVER_HINT = "VEXR-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX";
export const RECOVER_KEY = "Open vault";
export const RECOVER_BUSY_KEY = "Opening…";
export const BACK_KEY = "Back";
export const NO_CODE_KEY = "I don't have my code - set up a new vault";

export const NEW_PASSWORD_TITLE = "Choose a new master password";
export const NEW_PASSWORD_LINE =
  "Your recovery code opened the vault. Choose a new master password before you go on. Your recovery code keeps working.";
export const NEW_LABEL = "New password";
export const NEW_CONFIRM_LABEL = "Confirm new password";
export const NEW_KEY = "Set new password";
export const NEW_BUSY_KEY = "Setting password…";
export const NEW_BUSY_LINE = "Sealing your vault and wallet keys under the new password. Keep Vex open.";
export const BACK_TO_LOCK_KEY = "Back to the lock screen";
