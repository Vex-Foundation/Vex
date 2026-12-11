/**
 * Profile: set the name Vex calls the user, or their time zone, from chat.
 *
 * A local write (`actionKind: local_write`, `mutating: false`): nothing is
 * signed and no funds move. It is still never written without the user's
 * approval, because the name is model-written text that lands in the system
 * prompt. The generic gate (`dispatcher/protocol-route.ts`) raises a card only
 * for a mutating tool in Restricted access, so this handler raises its own, in
 * Restricted AND Full access, as `tools/user-mcp/route.ts` does.
 *
 * EVERY CALL, IN ORDER:
 *  1. refused outside an interactive agent session or inside a mission run;
 *  2. the arguments are parsed by the profile rule (`profile/rules.ts`): a
 *     refused name is `invalid_name`, a refused zone `invalid_timezone`;
 *  3. the stored profile is read: a call that asks for what is already
 *     stored returns `unchanged`, with no card;
 *  4. unless this is the approved resume, the call stops on an approval card
 *     that shows the PARSED values (`profileChangePreview`);
 *  5. on the approved resume the arguments were parsed again and the profile
 *     re-read in steps 2 and 3; the write is a patch of exactly the fields the
 *     card showed, so it never clears a field the call left out.
 */

import type { ToolResult } from "../../types.js";
import type { InternalToolContext } from "../types.js";
import { parseDisplayName, parseTimezone } from "@vex-agent/profile/rules.js";

/** The `timezone` value that means "follow this device's zone". */
export const DEVICE_TIMEZONE = "device";

interface ProfileRequest {
  readonly displayName?: string;
  readonly timezone?: string | null;
}

function result(success: boolean, body: Record<string, unknown>): ToolResult {
  return { success, actionKind: "local_write", output: JSON.stringify(body), data: body };
}

function refused(reason: "invalid_arguments" | "invalid_name" | "invalid_timezone" | "not_here", message: string): ToolResult {
  return result(false, { status: "refused", reason, message });
}

/** The request after the profile rule, or the refusal that names why not. */
function parseRequest(args: Record<string, unknown>): ProfileRequest | ToolResult {
  const unknownKeys = Object.keys(args).filter((key) => key !== "displayName" && key !== "timezone");
  if (unknownKeys.length > 0) {
    return refused("invalid_arguments", `Profile takes only displayName and timezone, not ${unknownKeys.join(", ")}.`);
  }
  const request: { displayName?: string; timezone?: string | null } = {};
  if (args.displayName !== undefined) {
    const name = parseDisplayName(args.displayName);
    if (!name.ok) {
      return refused("invalid_name", "The name must be one line of 1 to 40 characters with no link. Nothing was changed.");
    }
    request.displayName = name.value;
  }
  if (args.timezone !== undefined) {
    if (args.timezone === null || (typeof args.timezone === "string" && args.timezone.trim().toLowerCase() === DEVICE_TIMEZONE)) {
      request.timezone = null;
    } else {
      const zone = parseTimezone(args.timezone);
      if (!zone.ok) {
        return refused("invalid_timezone", "That is not a time zone this computer knows (use an IANA name like Africa/Lagos). Nothing was changed.");
      }
      request.timezone = zone.value;
    }
  }
  if (request.displayName === undefined && request.timezone === undefined) {
    return refused("invalid_arguments", "Give displayName, timezone, or both.");
  }
  return request;
}

function isRefusal(value: ProfileRequest | ToolResult): value is ToolResult {
  return "output" in value;
}

export async function handleProfile(
  args: Record<string, unknown>,
  context: InternalToolContext,
): Promise<ToolResult> {
  if (context.sessionKind !== "agent" || context.missionRunId !== null) {
    return refused("not_here", "Profile changes the user's profile only in an interactive chat, not here. Nothing was changed.");
  }
  const parsed = parseRequest(args);
  if (isRefusal(parsed)) return parsed;

  // Dynamic, as the other DB-backed handlers read: no static tool -> DB edge.
  const { getUserProfile, setUserProfile } = await import("@vex-agent/db/repos/soul.js");
  const stored = await getUserProfile();
  const sameName = parsed.displayName === undefined || parsed.displayName === stored.displayName;
  const sameZone = parsed.timezone === undefined || parsed.timezone === stored.timezone;
  if (sameName && sameZone) {
    return result(true, { status: "unchanged", displayName: stored.displayName, timezone: stored.timezone });
  }

  if (context.approved !== true) {
    return {
      success: false,
      pendingApproval: true,
      actionKind: "local_write",
      profileChangePreview: parsed,
      output: "This profile change needs the user's approval on the card before it is saved.",
    };
  }

  await setUserProfile(parsed);
  const saved = await getUserProfile();
  // The audit log, after the save committed; the user approved the card.
  const [{ recordAuditEvent }, { profileAuditEvents }] = await Promise.all([
    import("@vex-agent/db/repos/audit-events.js"),
    import("@vex-agent/db/repos/audit-events/profile.js"),
  ]);
  for (const event of profileAuditEvents(stored, saved, "agent")) await recordAuditEvent(event);
  return result(true, { status: "saved", displayName: saved.displayName, timezone: saved.timezone });
}
