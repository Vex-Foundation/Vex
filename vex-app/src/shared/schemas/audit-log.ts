/**
 * The audit log's DTOs: Settings > Records > Audit log reads the user's own
 * record of changes (migration 191, `src/vex-agent/db/repos/audit-events.ts`),
 * newest first, a page at a time.
 *
 * Read-only. There is no channel that writes, edits or deletes a row, and
 * nothing here reaches the agent: the log is not a tool, and Studio and MCP
 * never read it. A row carries codes and short public words only (a network,
 * a venue, a public address, a label), never a key or a password.
 *
 * Channel: `CH.auditLog.list`.
 */

import { z } from "zod";

/** The Show filter's groups; "all" is no group. Kept in step with the engine's `AUDIT_GROUPS`. */
export const AUDIT_LOG_GROUPS = [
  "accounts",
  "controls",
  "missions",
  "approvals",
  "funding",
  "watchlist",
  "tools",
] as const;
export const auditLogGroupSchema = z.enum(AUDIT_LOG_GROUPS);
export type AuditLogGroup = z.infer<typeof auditLogGroupSchema>;

/** The most rows one page carries. */
export const AUDIT_LOG_PAGE_SIZE = 30;

export const listAuditLogInputSchema = z
  .object({
    group: auditLogGroupSchema.nullable(),
    /** The previous page's `next`; null for the newest page. */
    before: z.number().int().positive().nullable(),
  })
  .strict();
export type ListAuditLogInput = z.infer<typeof listAuditLogInputSchema>;

const code = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

export const auditLogItemSchema = z
  .object({
    id: z.string().uuid(),
    seq: z.number().int().positive(),
    entityType: code,
    action: code,
    fromState: z.string().min(1).max(64).nullable(),
    toState: z.string().min(1).max(64).nullable(),
    actorType: z.enum(["user", "agent", "service"]),
    actorService: code.nullable(),
    /** Short public words by key (`network`, `venue`, `address`, `name`, ...). */
    details: z.record(z.string().min(1).max(32), z.string().min(1).max(120)),
    at: z.string().datetime({ offset: true }),
  })
  .strict();
export type AuditLogItem = z.infer<typeof auditLogItemSchema>;

export const auditLogPageSchema = z
  .object({
    items: z.array(auditLogItemSchema).max(AUDIT_LOG_PAGE_SIZE),
    /** The `before` for the next (older) page; null when this was the last. */
    next: z.number().int().positive().nullable(),
  })
  .strict();
export type AuditLogPage = z.infer<typeof auditLogPageSchema>;
