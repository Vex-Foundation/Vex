import { CH } from "../../shared/ipc/channels.js";
import { listAuditLogInputSchema, type ListAuditLogInput } from "../../shared/schemas/audit-log.js";
import type { AuditLogBridge } from "../../shared/types/bridge/agent/audit-log.js";
import { invokeWithSchema } from "../_dispatch.js";

/** vex.auditLog.* - Settings > Records > Audit log; read-only, validated here and again in main. */
export const auditLog = {
  list(input: ListAuditLogInput) {
    return invokeWithSchema(CH.auditLog.list, input, listAuditLogInputSchema);
  },
} satisfies AuditLogBridge;
