/**
 * "Continue in VEX Cloud": a key beside the export key in the title bar's
 * right cluster. It only opens the dialog, where nothing is sent before a
 * second press. A mission has no such key: it would have to stop here first.
 */

import { useState, type JSX } from "react";
import { Glyph } from "../../components/icons/glyph/Glyph.js";
import { useSession } from "../../lib/api/sessions.js";
import { CloudContinueDialog } from "./CloudContinueDialog.js";
import { CONTINUE } from "./cloud-continue-copy.js";

export function CloudContinueControl({ activeSessionId }: { readonly activeSessionId: string | null }): JSX.Element | null {
  const { data } = useSession(activeSessionId);
  const [open, setOpen] = useState(false);
  const session = activeSessionId !== null && data?.ok ? data.data : null;
  if (session === null || session.mode === "mission") return null;
  return (
    <>
      <button type="button" aria-label={CONTINUE.name} title={CONTINUE.name} onClick={() => setOpen(true)} className="vex-tb-key">
        <Glyph name="cloud" size={16} />
      </button>
      <CloudContinueDialog key={session.id} sessionId={session.id} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
