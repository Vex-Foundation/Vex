/**
 * The "Password" row in Settings > Vault, above Lock Vex and drawn like it
 * (`SettingsLockRow`): the name and help at the left, a quiet key at the
 * right, under a hairline rule. The key opens `ChangePasswordDialog`.
 */

import { useState, type JSX } from "react";
import { Button } from "../../../../../components/ui/button.js";
import { ChangePasswordDialog } from "./ChangePasswordDialog.js";
import { PASSWORD_ROW_HELP, PASSWORD_ROW_KEY, PASSWORD_ROW_TITLE } from "./password-change-copy.js";

export function SettingsPasswordRow(): JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={PASSWORD_ROW_TITLE} className="vex-pref vex-pref--top" data-vex-settings-password>
      <div>
        <h2 className="vex-pref__title">{PASSWORD_ROW_TITLE}</h2>
        <p className="vex-pref__help">{PASSWORD_ROW_HELP}</p>
      </div>
      <div className="vex-pref__control">
        <Button variant="quiet" size="sm" onClick={() => setOpen(true)} data-vex-settings-password-key>
          {PASSWORD_ROW_KEY}
        </Button>
      </div>
      <ChangePasswordDialog open={open} onClose={() => setOpen(false)} />
    </section>
  );
}
