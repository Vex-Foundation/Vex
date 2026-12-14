/**
 * The working sessions: every session a runner holds a live lease for right
 * now, read in one statement (`runtime.listWorking`, the chats list's marks,
 * docs/design/H3-DESKTOP.md section 1.4).
 *
 * A lease is exactly what `EV.engine.controlState` reports as `leaseActive`
 * (`emitSessionControlState`: a lease row whose `expires_at` has not passed),
 * so the seed this read gives and the pushes that follow it agree on what
 * "working" means. Nothing else of the lease crosses: no owner, no claim
 * token, no expiry.
 *
 * A row whose session id is not a UUID (no session the chats list could
 * hold) is skipped rather than failing the read, so one odd row never blanks
 * every mark.
 */

import { z } from "zod";
import type { Client } from "pg";

import { ok, type Result, type VexError } from "@shared/ipc/result.js";
import { RUNTIME_WORKING_SESSIONS_MAX } from "@shared/schemas/runtime.js";
import { runtimeDbError, withRuntimeDbClient } from "./runtime-db-client.js";

const WORKING_SESSIONS_SQL = `
  SELECT session_id
    FROM runner_leases
   WHERE expires_at >= NOW()
   ORDER BY session_id
   LIMIT ${String(RUNTIME_WORKING_SESSIONS_MAX)}`;

const sessionIdSchema = z.string().uuid();

/** The session ids of the rows, UUIDs only, in the read's order. */
export function workingSessionIdsOf(rows: readonly { readonly session_id: unknown }[]): string[] {
  const ids: string[] = [];
  for (const row of rows) {
    const parsed = sessionIdSchema.safeParse(row.session_id);
    if (parsed.success) ids.push(parsed.data);
  }
  return ids;
}

export async function listWorkingSessionIds(
  correlationId: string,
): Promise<Result<readonly string[], VexError>> {
  return withRuntimeDbClient(correlationId, async (client: Client) => {
    try {
      const result = await client.query<{ session_id: unknown }>(WORKING_SESSIONS_SQL);
      return ok(workingSessionIdsOf(result.rows));
    } catch (cause) {
      return runtimeDbError(correlationId, "listWorkingSessionIds query failed", cause);
    }
  });
}
