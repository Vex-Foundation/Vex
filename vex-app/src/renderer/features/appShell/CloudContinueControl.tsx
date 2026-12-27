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

export function CloudContinueControl({ activeSessionId }: { readonly activeSessionId: string | null }): JSX.Element {
  const { data } = useSession(activeSessionId);
  /** The chat the dialog was opened for: it stays that one's when another chat comes up behind it. */
  const [chat, setChat] = useState<string | null>(null);
  const session = activeSessionId !== null && data?.ok ? data.data : null;
  return (
    <>
      {session === null || session.mode === "mission" ? null : (
        <button type="button" aria-label={CONTINUE.name} title={CONTINUE.name} onClick={() => setChat(session.id)} className="vex-tb-key">
          <Glyph name="cloud" size={16} />
        </button>
      )}
      {chat === null ? null : <CloudContinueDialog key={chat} sessionId={chat} open onClose={() => setChat(null)} />}
    </>
  );
}
