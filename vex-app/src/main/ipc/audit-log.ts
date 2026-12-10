/**
 * vex.auditLog.* - Settings > Records > Audit log.
 *
 * One read-only channel: the audit log (migration 191), newest first, a page
 * at a time, all of it or one of the Show filter's groups. It waits for the
 * engine database, then reads through the engine repo, loaded on first use.
 * Nothing here writes: the log is written only by the changes it records.
 */

import { CH } from "@shared/ipc/channels.js";
import { err, ok, type Result, type VexError } from "@shared/ipc/result.js";
import { auditLogPageSchema, listAuditLogInputSchema, type AuditLogPage } from "@shared/schemas/audit-log.js";
import { whenEngineDbReady } from "../database/engine-db-readiness.js";
import { log } from "../logger/index.js";
import { cancelledError, isAbortError } from "./cancel-helpers.js";
import { registerHandler } from "./register-handler.js";

function unexpectedError(correlationId: string): VexError {
  return {
    code: "internal.unexpected",
    domain: "auditLog",
    message: "Could not load the audit log.",
    retryable: true,
    userActionable: false,
    redacted: true,
    correlationId,
  };
}

export function registerAuditLogHandlers(): Array<() => void> {
  return [
    registerHandler({
      channel: CH.auditLog.list,
      domain: "auditLog",
      inputSchema: listAuditLogInputSchema,
      outputSchema: auditLogPageSchema,
      handle: async (input, ctx): Promise<Result<AuditLogPage>> => {
        try {
          await whenEngineDbReady({ signal: ctx.signal });
          const { listAuditEvents } = await import("@vex-agent/db/repos/audit-events.js");
          const page = await listAuditEvents({ group: input.group, before: input.before });
          // The row's id stays in main: the page names what changed, not which row.
          return ok({
            items: page.items.map(({ entityId: _entityId, ...item }) => item),
            next: page.next,
          });
        } catch (cause) {
          if (ctx.signal.aborted || isAbortError(cause)) return err(cancelledError("auditLog", ctx.requestId));
          log.warn(`[ipc:vex:auditLog:list] failed correlationId=${ctx.requestId}`, cause instanceof Error ? cause.name : "non_error");
          return err(unexpectedError(ctx.requestId));
        }
      },
    }),
  ];
}
