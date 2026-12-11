import type { Result } from "../../../ipc/result.js";
import type { AuditLogPage, ListAuditLogInput } from "../../../schemas/audit-log.js";

/**
 * Settings > Records > Audit log: the user's own record of changes, newest
 * first, a page at a time. Read-only: nothing here writes, edits or deletes a
 * row, and the agent never sees it.
 */
export interface AuditLogBridge {
  readonly list: (input: ListAuditLogInput) => Promise<Result<AuditLogPage>>;
}
