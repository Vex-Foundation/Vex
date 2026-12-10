/**
 * The audit rows one profile save makes (migration 191): one per field that
 * changed among the three the log keeps, the name Vex calls the person, the
 * time zone, and the risk appetite. A save that changed none of them makes
 * none. Instructions, style and characteristics are the person's own words
 * to Vex and stay out of the log.
 */

import type { AuditActor, AuditEvent } from "./catalogue.js";

export interface ProfileAuditFields {
  readonly displayName: string | null;
  readonly timezone: string | null;
  readonly riskAppetite: string | null;
}

/** The profile singleton's id in the log. */
export const PROFILE_ENTITY_ID = "profile";

export function profileAuditEvents(
  before: ProfileAuditFields,
  after: ProfileAuditFields,
  actor: AuditActor,
): AuditEvent[] {
  const events: AuditEvent[] = [];
  if (before.displayName !== after.displayName) {
    events.push({
      entityType: "profile",
      entityId: PROFILE_ENTITY_ID,
      action: after.displayName === null ? "removed" : "renamed",
      actor,
      ...(after.displayName === null ? {} : { details: { name: after.displayName } }),
    });
  }
  if (before.timezone !== after.timezone) {
    events.push({
      entityType: "time_zone",
      entityId: PROFILE_ENTITY_ID,
      action: "changed",
      actor,
      // Null follows this device's zone.
      details: { timezone: after.timezone ?? "device" },
    });
  }
  if (before.riskAppetite !== after.riskAppetite) {
    events.push({
      entityType: "risk_appetite",
      entityId: PROFILE_ENTITY_ID,
      action: "changed",
      ...(before.riskAppetite !== null && after.riskAppetite !== null
        ? { from: before.riskAppetite, to: after.riskAppetite }
        : {}),
      actor,
    });
  }
  return events;
}
