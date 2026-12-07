/**
 * The Profile tool: the name Vex calls the user and their time zone.
 *
 * A local write behind an approval card in every access mode (the handler
 * raises it, `tools/internal/profile/profile.ts`). Hidden in mission setup and
 * mission runs, where the handler refuses anyway. Kept short on purpose: it
 * is an internal tool, so it is always loaded and paid on every turn.
 */

import type { ToolDef } from "../types.js";
import { READ_ONLY_NO_VEX_FEE } from "../vex-fee-notes.js";

export const PROFILE_TOOLS: readonly ToolDef[] = [
  {
    name: "Profile", kind: "internal", mutating: false, pressureSafety: "read_only", actionKind: "local_write",
    visibility: { hiddenInMissionSetup: true, hiddenInMissionRun: true },
    description: "Set the name Vex calls the user or their time zone. Use this when the user asks. Always waits for approval on a card. Returns a status.",
    returns: "RETURNS `status`: 'saved' or 'unchanged' with the stored `displayName` and `timezone` (null follows the device), or 'refused' with `reason` (invalid_name, invalid_timezone, invalid_arguments, not_here) and `message`.",
    vexFee: READ_ONLY_NO_VEX_FEE,
    parameters: { type: "object", properties: {
      displayName: { type: "string", description: "One line, no links." },
      timezone: { type: "string", description: "IANA zone, or 'device'." },
    } },
  },
];
