/**
 * Settings > Records > Audit log (VEX Cloud's built `ActivitySettings` and
 * `ActivityItem`; docs/design/H3-DESKTOP.md section 4.20): every recorded
 * change to the user's setup, newest first, as a ruled log of the time and
 * what changed.
 *
 * - The head is the section head (its name, the lead) with the Show filter at
 *   the end of the lead row: "Show" as a caption beside the kit menu, whose
 *   own name is "Show". Changing it reads that group from the newest row.
 * - The log is a list of rows under the column heads Time and What changed:
 *   the local date and time in mono; the sentence ("Exchange key verified
 *   (unverified → verified)") over a muted mono line with the actor ("You",
 *   "Vex", or the service) and the row's tags (the network, the venue, ...).
 * - First read: the page kit's loading block. Empty: "Nothing here yet." for
 *   all activity, "No activity of this kind yet." for a group. A first read
 *   that fails is the error block with Retry, never the empty state; a
 *   refresh that fails keeps the rows under a notice with Retry.
 * - Paging is "Show older" under the log. A page that fails leaves the rows
 *   and the key as they were and says so under the key.
 *
 * Read-only: nothing on this page changes anything.
 */

import { useId, useState, type JSX } from "react";
import type { AuditLogItem } from "@shared/schemas/audit-log.js";
import { Button } from "../../../../components/ui/button.js";
import { EmptyBlock } from "../../../../components/ui/empty-block.js";
import { SelectMenu } from "../../../../components/ui/select-menu.js";
import { useAuditLog } from "../../../../lib/api/audit-log.js";
import { CoverRows, PageLoading } from "../PageLoading.js";
import { LoadFailedBlock, RefreshFailedNotice } from "../RefreshNotice.js";
import {
  AUDIT_LOG_EMPTY_ALL,
  AUDIT_LOG_EMPTY_GROUP,
  AUDIT_LOG_FILTERS,
  AUDIT_LOG_LEAD,
  AUDIT_LOG_LOAD_FAILED,
  AUDIT_LOG_LOADING,
  AUDIT_LOG_OLDER,
  AUDIT_LOG_OLDER_FAILED,
  AUDIT_LOG_OLDER_LOADING,
  AUDIT_LOG_REFRESH_FAILED,
  AUDIT_LOG_SHOW,
  AUDIT_LOG_TIME,
  AUDIT_LOG_TITLE,
  AUDIT_LOG_WHAT,
  auditMeta,
  auditSentence,
  type AuditLogFilter,
} from "./audit-log-copy.js";

/** The log's stamp: the local date and time, numeric and short. */
const STAMP = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" });

function isFilter(value: string): value is AuditLogFilter {
  return AUDIT_LOG_FILTERS.some((filter) => filter.value === value);
}

function AuditLogRow({ item }: { readonly item: AuditLogItem }): JSX.Element {
  return (
    <li className="vex-audit__row" data-vex-audit-row={item.entityType}>
      <time className="vex-audit__time" dateTime={item.at}>
        {STAMP.format(new Date(item.at))}
      </time>
      <p className="vex-audit__what">{auditSentence(item)}</p>
      <span className="vex-audit__by">{auditMeta(item)}</span>
    </li>
  );
}

export function AuditLogSection(): JSX.Element {
  const showId = useId();
  const [filter, setFilter] = useState<AuditLogFilter>("all");
  const query = useAuditLog(filter === "all" ? null : filter);
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  const populated = items.length > 0;
  // A failed "Show older" is `isError` too, but the rows stand and the pager
  // says so: it is not a failed refresh.
  const olderFailed = query.isFetchNextPageError && !query.isFetchingNextPage;
  const refreshFailed = query.isError && !query.isFetchNextPageError;

  return (
    <div className="flex w-full flex-col gap-4" data-vex-audit-log>
      <header className="vex-set__head" data-vex-settings-head>
        <h2 className="vex-set__title">{AUDIT_LOG_TITLE}</h2>
        <div className="vex-audit__leadrow">
          <p className="vex-set__lead" data-vex-settings-head-lead>
            {AUDIT_LOG_LEAD}
          </p>
          <span className="vex-audit__show">
            <span className="vex-audit__show-word" id={showId} aria-hidden="true">
              {AUDIT_LOG_SHOW}
            </span>
            <SelectMenu
              className="vex-audit__show-select"
              value={filter}
              options={AUDIT_LOG_FILTERS}
              ariaLabel={AUDIT_LOG_SHOW}
              onChange={(value) => {
                if (isFilter(value)) setFilter(value);
              }}
            />
          </span>
        </div>
      </header>

      {query.isPending ? (
        <PageLoading label={AUDIT_LOG_LOADING}>
          <CoverRows rows={3} />
        </PageLoading>
      ) : refreshFailed && !populated ? (
        <LoadFailedBlock scope="Audit log" text={AUDIT_LOG_LOAD_FAILED} onRetry={() => query.refetch()} />
      ) : !populated ? (
        <EmptyBlock
          scope="Audit log"
          glyph="list"
          title={filter === "all" ? AUDIT_LOG_EMPTY_ALL : AUDIT_LOG_EMPTY_GROUP}
        />
      ) : (
        <>
          {refreshFailed ? (
            <RefreshFailedNotice text={AUDIT_LOG_REFRESH_FAILED} onRetry={() => query.refetch()} />
          ) : null}
          <div className="vex-audit">
            <div className="vex-audit__cols" aria-hidden="true">
              <span>{AUDIT_LOG_TIME}</span>
              <span>{AUDIT_LOG_WHAT}</span>
            </div>
            <ol className="vex-audit__list" aria-label={AUDIT_LOG_TITLE} aria-busy={query.isFetchingNextPage || undefined}>
              {items.map((item) => (
                <AuditLogRow key={item.id} item={item} />
              ))}
            </ol>
          </div>
          {query.hasNextPage || olderFailed ? (
            <div className="vex-audit__pager">
              <Button
                variant="quiet"
                size="sm"
                disabled={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
                data-vex-audit-older
              >
                {query.isFetchingNextPage ? AUDIT_LOG_OLDER_LOADING : AUDIT_LOG_OLDER}
              </Button>
              {olderFailed ? (
                <p className="vex-audit__pager-error" role="alert">
                  {AUDIT_LOG_OLDER_FAILED}
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
