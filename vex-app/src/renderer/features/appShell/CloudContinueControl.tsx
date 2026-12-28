/**
 * "Continue in VEX Cloud": a key beside the export key in the title bar's
 * right cluster. It only opens the dialog, where nothing is sent before a
 * second press. A mission has its own dialog: it stops here first.
 */

import { useState, type JSX } from "react";
import { Glyph } from "../../components/icons/glyph/Glyph.js";
import { useSession } from "../../lib/api/sessions.js";
import { CloudContinueDialog } from "./CloudContinueDialog.js";
import { CloudMissionDialog } from "./CloudMissionDialog.js";
import { CONTINUE } from "./cloud-continue-copy.js";

export function CloudContinueControl({ activeSessionId }: { readonly activeSessionId: string | null }): JSX.Element {
  const { data } = useSession(activeSessionId);
  /** The chat the dialog was opened for: it stays that one's when another chat comes up behind it. */
  const [chat, setChat] = useState<{ readonly id: string; readonly mission: boolean } | null>(null);
  const session = activeSessionId !== null && data?.ok ? data.data : null;
  return (
    <>
      {session === null ? null : (
        <button type="button" aria-label={CONTINUE.name} title={CONTINUE.name} onClick={() => setChat({ id: session.id, mission: session.mode === "mission" })} className="vex-tb-key">
          <Glyph name="cloud" size={16} />
        </button>
      )}
      {chat === null ? null : chat.mission ? (
        <CloudMissionDialog key={chat.id} sessionId={chat.id} onClose={() => setChat(null)} />
      ) : (
        <CloudContinueDialog key={chat.id} sessionId={chat.id} open onClose={() => setChat(null)} />
      )}
    </>
  );
}
