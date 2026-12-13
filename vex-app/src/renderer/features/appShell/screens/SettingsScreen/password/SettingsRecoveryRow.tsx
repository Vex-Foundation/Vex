/**
 * The "Recovery code" row in Settings > Vault, between Password and Touch ID
 * and drawn like them (`SettingsPasswordRow`): the name and whether a code is
 * set up at the left, a quiet key at the right ("Create code", or "Make a new
 * code" once one exists). The key opens `RecoveryCodeDialog`. When a password
 * change could not seal the new password to the code, the code lapsed and the
 * help says a new one is needed.
 */

import { useState, type JSX } from "react";
import { Button } from "../../../../../components/ui/button.js";
import { useVaultRecoveryStatus } from "../../../../secrets/recovery/useVaultRecoveryStatus.js";
import {
  ROW_HELP_LAPSED,
  ROW_HELP_OFF,
  ROW_HELP_ON,
  ROW_KEY_CREATE,
  ROW_KEY_REPLACE,
  ROW_TITLE,
} from "../../../../secrets/recovery/recovery-copy.js";
import { RecoveryCodeDialog } from "./RecoveryCodeDialog.js";

export function SettingsRecoveryRow(): JSX.Element {
  const { status, setStatus } = useVaultRecoveryStatus();
  const [open, setOpen] = useState(false);
  const configured = status?.configured === true;
  const lapsed = !configured && status?.lapsed === true;
  const state = configured ? "on" : lapsed ? "lapsed" : "off";
  return (
    <section aria-label={ROW_TITLE} className="vex-pref vex-pref--top" data-vex-settings-recovery={state}>
      <div>
        <h2 className="vex-pref__title">{ROW_TITLE}</h2>
        {lapsed ? (
          <p role="status" className="vex-pref__help vex-pref__alert" data-vex-settings-recovery-lapsed="">
            {ROW_HELP_LAPSED}
          </p>
        ) : (
          <p className="vex-pref__help">{configured ? ROW_HELP_ON : ROW_HELP_OFF}</p>
        )}
      </div>
      <div className="vex-pref__control">
        <Button variant="quiet" size="sm" onClick={() => setOpen(true)} data-vex-settings-recovery-key="">
          {configured ? ROW_KEY_REPLACE : ROW_KEY_CREATE}
        </Button>
      </div>
      <RecoveryCodeDialog
        open={open}
        replacing={configured}
        onClose={() => setOpen(false)}
        onMade={() => setStatus({ configured: true, lapsed: false })}
      />
    </section>
  );
}
