/**
 * The audit log's query (Settings > Records > Audit log): the user's record of
 * changes, newest first, one page of at most 30 at a time ("Show older").
 *
 * Read-only through `window.vex.auditLog`. A page that fails throws inside the
 * query, so a failed first read is an error state with Retry, never the empty
 * state, and a failed "Show older" leaves the rows already read standing.
 */

import { useInfiniteQuery, type InfiniteData, type UseInfiniteQueryResult } from "@tanstack/react-query";
import type { AuditLogGroup, AuditLogPage } from "@shared/schemas/audit-log.js";
import { auditLogKeys } from "./queryKeys.js";

export class AuditLogReadError extends Error {
  override readonly name = "AuditLogReadError";
}

export function useAuditLog(
  group: AuditLogGroup | null,
): UseInfiniteQueryResult<InfiniteData<AuditLogPage, number | null>> {
  return useInfiniteQuery({
    queryKey: auditLogKeys.list(group),
    queryFn: async ({ pageParam }): Promise<AuditLogPage> => {
      const result = await window.vex.auditLog.list({ group, before: pageParam });
      if (!result.ok) throw new AuditLogReadError(result.error.message);
      return result.data;
    },
    initialPageParam: null as number | null,
    getNextPageParam: (lastPage) => lastPage.next,
    // A preload or harness without the bridge reads nothing.
    enabled: typeof window.vex?.auditLog?.list === "function",
    retry: 0,
    // Every open of the page reads the log again: it only grows.
    staleTime: 0,
  });
}
