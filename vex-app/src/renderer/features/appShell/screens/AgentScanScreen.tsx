/**
 * AGENT SCAN - the full-history ledger of everything Vex has executed
 * on-chain, a nav row of its own (docs/design/H3-DESKTOP.md section 4.6;
 * R3-MINIMAL.md section 9.2: the title bar's "Agent Scan", the lead, four
 * named filter menus, rows by day, every row ending in a word). Opened from the profile
 * menu or Portfolio (the whole feed) or PRESET to a scope: one session, or
 * one Vex Studio project's own wallets (the Vex sidebar's "This project"
 * link). The preset is a scope, not a user filter - it survives Clear and
 * shows as its own non-clearable chip.
 *
 * Where `TokenHistoryScreen` answers "what happened to THIS token?", this
 * screen answers "what has the agent DONE?": every `agent_activity` row AND
 * every attributed Lighter fill, newest first, filterable, each carrying its
 * own receipt. The two ledgers arrive as ONE time-ordered page from main
 * (`AgentScanEntry` is discriminated on `source`); the screen never merges,
 * filters or sorts them itself.
 *
 * VIRTUALIZED (`@tanstack/react-virtual`). This is an unbounded feed: it pages
 * forever and must never retain a DOM node per fetched row, or a long-running
 * install's audit page becomes the slowest surface in the app. Only the
 * visible window (plus a small overscan) is mounted; row heights are MEASURED
 * rather than assumed, because a row grows when its audit detail expands.
 *
 * The screen is the GATE only - filters, query, states matrix, windowing.
 * Row rendering, the audit detail, and the honest field readers live beside it
 * in `agent-scan/`.
 *
 * FAIL-CLOSED STATES, following the token-history precedent exactly: a page
 * that timed out arrives as `"unavailable"` and renders the calm try-again
 * block, NEVER the empty state - a timeout must not read as "the agent has done
 * nothing". An empty result while FILTERS ARE ACTIVE says so explicitly, so a
 * narrowed feed is never mistaken for an empty history. A failed REFRESH over
 * rows already shown keeps them, with "Couldn't refresh activity." and Retry
 * above the feed (`useKeptRead`, H3-DESKTOP section 1.9).
 */

import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type {
  AgentScanActivityEntry,
  AgentScanDto,
  AgentScanEntry,
} from "@shared/schemas/agent-scan-feed.js";
import type { AgentScanLighterFillEntry } from "@shared/schemas/agent-scan-lighter-entry.js";
import type { Result } from "@shared/ipc/result.js";
import { useAgentScanInfinite } from "../../../lib/api/portfolio.js";
import { useProject } from "../../../lib/api/projects.js";
import type { ShellScreenOrigin } from "../../../stores/uiStore.js";
import type { AgentScanRouteScope } from "../../../stores/uiStore/shell-route.js";
import { ShellScreen } from "./ShellScreen.js";
import { PageBar } from "./PageBar.js";
import { useKeptRead } from "./kept-read.js";
import { LoadFailedBlock, RefreshFailedNotice } from "./RefreshNotice.js";
import { CoverRows, PageLoading } from "./PageLoading.js";
import {
  activeFilterCount,
  AgentScanFilterBar,
  EMPTY_FILTER_STATE,
  isFeedNarrowed,
  toAgentScanFilters,
  type AgentScanFilterState,
} from "./agent-scan/AgentScanFilterBar.js";
import { AgentScanLighterRow } from "./agent-scan/AgentScanLighterRow.js";
import { AgentScanRow } from "./agent-scan/AgentScanRow.js";
import { dayKey, dayLabel } from "./agent-scan/agent-scan-display.js";

const SCREEN_TITLE = "Agent Scan";

/**
 * Header subtitle - it must say when, and to WHAT, the feed is narrowed.
 * Exhaustive over the scope union: a new member is a compile error rather than
 * a narrowed feed described as the whole history.
 */
function screenSubtitle(scope: AgentScanRouteScope): string {
  switch (scope.kind) {
    case "global":
      return "Every action Vex executed on-chain, newest first - each row carries its own receipt.";
    case "session":
      return "Everything Vex executed on-chain in THIS session, newest first - each row carries its own receipt.";
    case "project":
      return "Everything Vex executed on-chain with THIS project's wallets, newest first - each row carries its own receipt.";
  }
}

/** Starting height guess per row (the 56 min height plus its rule); real heights are measured after mount. */
const ESTIMATED_ROW_PX = 60;

/** Rows kept mounted beyond the visible window, to cover fast scrolling. */
const OVERSCAN_ROWS = 8;

/**
 * A day divider or ONE entry from either ledger - the flat list the
 * virtualizer indexes.
 *
 * The two entry members are the row TEMPLATES of a heterogeneous list: the
 * kind is decided once, here, from the DTO's `source` discriminator, and the
 * render branch then mounts the one component that knows that shape. This is
 * the shape VS Code's list gives a mixed feed (`getTemplateId` picking one
 * `IListRenderer` per kind) and it is why the screen never grows a row that
 * branches on every field of two unrelated ledgers.
 */
type FeedRow =
  | { readonly kind: "day"; readonly key: string; readonly label: string }
  | {
      readonly kind: "activity";
      readonly key: string;
      readonly entry: AgentScanActivityEntry;
    }
  | {
      readonly kind: "lighter";
      readonly key: string;
      readonly entry: AgentScanLighterFillEntry;
    };

const NO_PAGES: readonly Result<AgentScanDto>[] = [];
const NO_ENTRIES: readonly AgentScanEntry[] = [];

/** Narrow one query page to its available payload, else null. */
function availablePage(
  page: Result<AgentScanDto> | undefined,
): Extract<AgentScanDto, { status: "available" }> | null {
  if (page === undefined || !page.ok) return null;
  return page.data.status === "available" ? page.data : null;
}

/**
 * Flatten entries into day-grouped rows. Grouping happens HERE, not in the
 * render tree, so the virtualizer can index dividers and rows uniformly -
 * a nested "group → rows" tree cannot be windowed.
 */
function buildFeedRows(entries: readonly AgentScanEntry[]): readonly FeedRow[] {
  const rows: FeedRow[] = [];
  let currentDay: string | null = null;
  for (const entry of entries) {
    const key = dayKey(entry.createdAt);
    if (key !== currentDay) {
      currentDay = key;
      rows.push({ kind: "day", key: `day:${key}`, label: dayLabel(entry.createdAt) });
    }
    // IDENTITY IS `(source, id)`, NEVER THE ID ALONE. The two ledgers have
    // separate BIGSERIAL sequences and therefore share id space: `agent_activity`
    // row 42 and `lighter_fills` row 42 can both be on one page, and a key
    // collision in a virtualized list silently reuses the wrong measured row.
    // TypeScript cannot catch this - both ids are strings.
    const rowKey = `entry:${entry.source}:${entry.id}`;
    // Exhaustive over the union: a third ledger is a compile error here rather
    // than an entry that is silently dropped from the feed.
    switch (entry.source) {
      case "agent_activity":
        rows.push({ kind: "activity", key: rowKey, entry });
        break;
      case "lighter_fill":
        rows.push({ kind: "lighter", key: rowKey, entry });
        break;
    }
  }
  return rows;
}

export function AgentScanScreen({
  origin,
  scope,
  onClose,
}: {
  readonly origin: ShellScreenOrigin | null;
  /**
   * SCOPE PRESET - `global` opens the full feed, `session` narrows the read to
   * one session and `project` to one Vex Studio project's own wallets. It
   * seeds the filter state once and is preserved across every filter change
   * and across Clear (`AgentScanFilterBar`), so the scope the caller asked for
   * cannot be lost mid-session. `ShellScreens` remounts this screen when the
   * scope changes, which is why seeding once is safe.
   */
  readonly scope: AgentScanRouteScope;
  readonly onClose: () => void;
}): JSX.Element {
  const [filterState, setFilterState] = useState<AgentScanFilterState>(() => ({
    ...EMPTY_FILTER_STATE,
    scope,
  }));

  // A LABEL for the scope chip, nothing more: it never reaches the read, which
  // is narrowed by the project ID in main. Disabled for every other scope.
  const projectQuery = useProject(scope.kind === "project" ? scope.projectId : null);
  const projectName =
    projectQuery.data !== undefined &&
    projectQuery.data.ok &&
    projectQuery.data.data !== null
      ? projectQuery.data.data.name
      : null;

  // Memoized on the selection: the filters object is part of the query key, so
  // a fresh object per render would refetch the whole feed every render.
  const filters = useMemo(() => toAgentScanFilters(filterState), [filterState]);
  const query = useAgentScanInfinite(filters);

  const pages = query.data?.pages ?? NO_PAGES;
  const firstPage = pages[0];
  // The newest read's rows, or null when its first page has none to give
  // (refused, timed out, or nothing answered yet).
  const freshEntries = useMemo(
    () =>
      availablePage(pages[0]) === null
        ? null
        : pages.flatMap((page) => availablePage(page)?.entries ?? []),
    [pages],
  );
  const firstPageFailed =
    firstPage !== undefined && (!firstPage.ok || firstPage.data.status !== "available");
  // A failed refresh keeps the rows already shown (H3-DESKTOP section 1.9):
  // the feed's first page resolves as a refusal or a timeout, which would
  // otherwise replace them.
  const kept = useKeptRead(
    JSON.stringify(filters),
    freshEntries,
    query.dataUpdatedAt,
    firstPageFailed || query.isError,
  );
  const entries = kept.value ?? NO_ENTRIES;
  const rows = useMemo(() => buildFeedRows(entries), [entries]);

  // A LATER page can fail or time out after rows already rendered - pagination
  // stops and a quiet note appears instead of wiping the feed.
  const lastPage = pages.length > 1 ? pages[pages.length - 1] : undefined;
  const laterPageDegraded =
    lastPage !== undefined && (!lastPage.ok || lastPage.data.status !== "available");

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ESTIMATED_ROW_PX,
    overscan: OVERSCAN_ROWS,
    getItemKey: (index) => rows[index]?.key ?? index,
  });

  const virtualRows = virtualizer.getVirtualItems();
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;

  // Infinite scroll: reaching the last windowed row pulls the next page.
  const lastVirtualIndex = virtualRows[virtualRows.length - 1]?.index ?? -1;
  useEffect(() => {
    if (lastVirtualIndex < rows.length - 1) return;
    if (!hasNextPage || isFetchingNextPage) return;
    void fetchNextPage();
  }, [lastVirtualIndex, rows.length, hasNextPage, isFetchingNextPage, fetchNextPage]);

  const onFiltersChange = useCallback((next: AgentScanFilterState): void => {
    setFilterState(next);
    // A new query means a new list - start it at the top rather than leaving
    // the user mid-feed at an offset that no longer means anything. Plain
    // property assignment, not `scrollTo`: it needs no smooth-scroll support
    // and works in every environment the renderer is exercised in.
    const scroller = scrollRef.current;
    if (scroller !== null) scroller.scrollTop = 0;
  }, []);

  // Includes the session preset: an empty SESSION feed must read as "nothing
  // in this session", never as "the agent has never done anything".
  const filtersActive = isFeedNarrowed(filterState);
  const scopeNarrowed = scope.kind !== "global";

  const retry = query.refetch;
  let body: JSX.Element;
  if (query.isLoading) {
    // The first read in the feed's shape (H3-DESKTOP section 1.9): the word
    // over five cover rows, one status.
    body = (
      <PageLoading label="Loading activity…">
        <CoverRows rows={5} />
      </PageLoading>
    );
  } else if (kept.value === null && kept.failed) {
    // Nothing was read for these filters: the block, with Retry. A timeout
    // is NEVER rendered as an empty history.
    body =
      firstPage !== undefined && firstPage.ok && firstPage.data.status === "unavailable" ? (
        <LoadFailedBlock
          scope="Agent Scan"
          state="concerned"
          text="Activity is unavailable right now - try again shortly."
          onRetry={retry}
        />
      ) : (
        <LoadFailedBlock scope="Agent Scan" text="Couldn't load activity." onRetry={retry} />
      );
  } else if (rows.length === 0) {
    body = filtersActive ? (
      // A narrowed feed must never read as an empty history.
      <FeedNote tone="quiet">
        {scopeNarrowed && activeFilterCount(filterState) === 0
          ? scope.kind === "project"
            ? "Vex hasn't executed anything on-chain for this project yet."
            : "Vex hasn't executed anything on-chain in this session yet."
          : "No activity matches these filters."}
      </FeedNote>
    ) : (
      <FeedNote tone="quiet">
        No activity recorded yet - everything Vex executes appears here.
      </FeedNote>
    );
  } else {
    body = (
      <ul
        aria-label="Activity"
        className="vex-scan-rows relative w-full list-none"
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualRows.map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (row === undefined) return null;
          return (
            <li
              key={virtualRow.key}
              data-index={virtualRow.index}
              ref={virtualizer.measureElement}
              className="absolute left-0 top-0 w-full"
              style={{ transform: `translateY(${virtualRow.start}px)` }}
            >
              {row.kind === "day" ? (
                <div className="vex-scan-day">{row.label}</div>
              ) : row.kind === "lighter" ? (
                <AgentScanLighterRow entry={row.entry} />
              ) : (
                <AgentScanRow entry={row.entry} />
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <ShellScreen
      title={SCREEN_TITLE}
      origin={origin}
      onClose={onClose}
      chapter={null}
      width="wide"
      fill
      busy={query.isLoading}
      // The H3 frame's row (docs/design/H3-DESKTOP.md section 1.9): no tabs
      // (the four filter menus narrow the feed, they do not switch pages),
      // and "Updated" at the fetch time of the rows on screen (after a failed
      // refresh, the time of the rows kept, never the failure's).
      bar={<PageBar updatedAt={kept.at} reading={query.isFetching && !query.isLoading} />}
    >
      <div className="flex min-h-0 w-full flex-1 flex-col">
        <p className="vex-scan-lead">{screenSubtitle(scope)}</p>
        <AgentScanFilterBar
          state={filterState}
          onChange={onFiltersChange}
          projectName={projectName}
        />
        {kept.value !== null && kept.failed ? (
          <RefreshFailedNotice text="Couldn't refresh activity." onRetry={retry} />
        ) : null}
        <div ref={scrollRef} className="vex-scroll min-h-0 flex-1 overflow-y-auto">
          {body}
          {laterPageDegraded ? (
            <p className="vex-scan-note">Couldn&apos;t load more activity right now.</p>
          ) : null}
          {hasNextPage ? (
            <button
              type="button"
              onClick={() => void fetchNextPage()}
              disabled={isFetchingNextPage}
              className="vex-scan-more"
            >
              {isFetchingNextPage ? "Loading…" : "Load more"}
            </button>
          ) : null}
        </div>
      </div>
    </ShellScreen>
  );
}

/** The screen's non-list states, in one voice (a failure in ink, never a hue). */
function FeedNote({
  tone,
  children,
}: {
  readonly tone: "quiet" | "calm" | "warn";
  readonly children: React.ReactNode;
}): JSX.Element {
  return (
    <p className="vex-scan-note" data-tone={tone}>
      {children}
    </p>
  );
}
