/**
 * The lock screen's recovery views, one at a time in the form's place
 * (`UnlockScreen` only switches them on and hands over its exits):
 *
 *   code          "Use your recovery code": the code, Open vault, Back, and
 *                 "I don't have my code - set up a new vault";
 *   new-password  "Choose a new master password", which cannot be
 *                 dismissed: the vault is held until it is set.
 */

import type { JSX } from "react";
import { RecoveryCodeView } from "./RecoveryCodeView.js";
import { RecoveryNewPasswordView } from "./RecoveryNewPasswordView.js";

export type UnlockRecoveryView = "code" | "new-password";

export interface UnlockRecoveryProps {
  readonly view: UnlockRecoveryView;
  readonly onView: (view: UnlockRecoveryView | null) => void;
  readonly onBack: () => void;
  readonly onNoCode: () => void;
  /** The new password is set: the lock screen's own success path. */
  readonly onDone: () => void;
}

export function UnlockRecovery({ view, onView, onBack, onNoCode, onDone }: UnlockRecoveryProps): JSX.Element {
  if (view === "code") {
    return <RecoveryCodeView onOpened={() => onView("new-password")} onBack={onBack} onNoCode={onNoCode} />;
  }
  return <RecoveryNewPasswordView onDone={onDone} onExit={() => onView(null)} />;
}
