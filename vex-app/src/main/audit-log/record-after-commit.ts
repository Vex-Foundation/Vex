/**
 * Main's way into the audit log (migration 191) for a change that has
 * already committed: a vault or file write, a remote call, or a database
 * write main does not hold the transaction of.
 *
 * Fire and forget. The caller's result never waits on it, and nothing it
 * does can fail, repeat or change the caller's action: it waits for the
 * engine database (at most a minute, so a wallet made in the first-run
 * wizard is still recorded once the database is up), then writes through
 * `recordAuditEvent`, which itself never throws. A write that cannot happen
 * is logged and dropped.
 *
 * The engine module loads on first use, never at IPC registration.
 */

import type { AuditEvent } from "@vex-agent/db/repos/audit-events.js";
import { whenEngineDbReady } from "../database/engine-db-readiness.js";
import { log } from "../logger/index.js";

/** How long a write waits for the engine database before it is dropped. */
export const AUDIT_DB_WAIT_MS = 60_000;

/** The pending writes, for tests and for a quiet shutdown. */
const pending = new Set<Promise<void>>();

async function write(event: AuditEvent): Promise<void> {
  try {
    await whenEngineDbReady({ signal: AbortSignal.timeout(AUDIT_DB_WAIT_MS) });
    const { recordAuditEvent } = await import("@vex-agent/db/repos/audit-events.js");
    await recordAuditEvent(event);
  } catch (cause) {
    log.warn(
      `[audit] not recorded: ${event.entityType} ${event.action}`,
      cause instanceof Error ? cause.message : String(cause),
    );
  }
}

/** Record `event` after the change it describes has committed. Returns at once. */
export function recordAuditAfterCommit(event: AuditEvent): void {
  const job = write(event);
  pending.add(job);
  void job.finally(() => pending.delete(job));
}

/** Settles once every write started so far has finished (tests). */
export async function auditWritesSettled(): Promise<void> {
  await Promise.all([...pending]);
}
