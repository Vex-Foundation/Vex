/**
 * Market overview: the market across exchanges, read keyless from this
 * machine. Movers and a heatmap, with one venue filter for both, and a
 * lookup of where one coin trades.
 *
 * Every figure is the answer of the same handler the agent's `market.*` tool
 * runs, read in main over the cache the tools share, so the page and the chat
 * never disagree. The read repeats every 60 seconds while the page is open,
 * the next one armed only when the last settled (`useOverviewPoll`), and
 * stops when the page closes. A venue that did not answer gets its own
 * notice; the list never pretends to cover it. A refresh that fails keeps the
 * figures on screen under one "Couldn't refresh the market." line with Retry;
 * only a view that never loaded shows the failure in place of its rows.
 */

import { useId, useState, type JSX } from "react";
import { MARKET_VENUES, type MarketVenue } from "@vex-lib/market-overview/ticker.js";
import type { MoversScope } from "@vex-lib/market-overview/result-schema.js";
import type { ShellScreenOrigin } from "../../../stores/uiStore.js";
import { SelectMenu } from "../../../components/ui/select-menu.js";
import {
  useOverviewHeatmap,
  useOverviewLookup,
  useOverviewMovers,
  type OverviewPollState,
} from "../../../lib/api/market-overview.js";
import { HeatmapTab } from "../marketOverview/HeatmapTab.js";
import { LookupForm, LookupResult } from "../marketOverview/LookupTab.js";
import { StocksFilter } from "../marketOverview/StocksFilter.js";
import { MoversTab } from "../marketOverview/MoversTab.js";
import { venueName } from "../marketOverview/overview-format.js";
import { VenueNotices } from "../marketOverview/VenueNotices.js";
import { PageBar, PageTabs } from "./PageBar.js";
import { CoverRows, PageLoading } from "./PageLoading.js";
import { LoadFailedBlock, RefreshFailedNotice } from "./RefreshNotice.js";
import { ShellScreen } from "./ShellScreen.js";

export type OverviewTab = "movers" | "heatmap" | "lookup";

const TABS = [
  { key: "movers", label: "Movers" },
  { key: "heatmap", label: "Heatmap" },
  { key: "lookup", label: "Lookup" },
] as const;

export const MARKET_OVERVIEW_FOOTNOTE =
  "Read from each exchange's public data on this machine, without a key, and refreshed every minute while this page is open. \"24h\" is each venue's own rolling window, so two venues can differ a little for the same coin. Only USD and stablecoin pairs with at least $1M of 24 hour volume are listed. Stock and other real-world contracts are left out unless you turn Stocks on.";

export function MarketOverviewScreen({
  origin,
  onClose,
}: {
  readonly origin: ShellScreenOrigin | null;
  readonly onClose: () => void;
}): JSX.Element {
  const [tab, setTab] = useState<OverviewTab>("movers");
  const [venue, setVenue] = useState<MoversScope>("merged");
  // Stock, index and other real-world contracts join only when asked.
  const [includeStocks, setIncludeStocks] = useState(false);
  // Only the tab on screen polls; the other is idle until it is chosen.
  const movers = useOverviewMovers({ venue, includeStocks }, tab === "movers");
  const heatmap = useOverviewHeatmap({ venue, includeStocks }, tab === "heatmap");
  const [lookupQuery, setLookupQuery] = useState<string | null>(null);
  const lookup = useOverviewLookup(tab === "lookup" ? lookupQuery : null);
  // The token modal's Open in Lookup: the Lookup tab, read on that coin.
  const openLookup = (query: string): void => {
    setLookupQuery(query);
    setTab("lookup");
  };
  const current: OverviewPollState<unknown> & { readonly refresh: () => Promise<void> } =
    tab === "movers" ? movers : tab === "heatmap" ? heatmap : lookup;

  const answered = current.result?.ok === true;
  // A lookup is read once; its stamp is when that read settled. Movers and
  // the heatmap carry the time the venues were read.
  const updatedAt =
    tab === "lookup"
      ? lookup.settledAt
      : tab === "movers"
        ? movers.result?.ok === true ? movers.result.data.observedAt : null
        : heatmap.result?.ok === true ? heatmap.result.data.observedAt : null;
  return (
    <ShellScreen
      title="Overview"
      origin={origin}
      onClose={onClose}
      busy={current.reading && current.result === undefined && current.refreshFailed === null}
      bar={
        <PageBar
          tabs={
            <PageTabs label="Overview view" tabs={TABS} selectedKey={tab} onSelect={(key) => setTab(key as OverviewTab)} />
          }
          updatedAt={updatedAt}
          reading={current.reading && answered}
          keys={
            tab === "lookup" ? null : (
              <>
                <StocksFilter on={includeStocks} onChange={setIncludeStocks} nowMs={updatedAt ?? Date.now()} />
                <VenueFilter venue={venue} onChange={setVenue} />
              </>
            )
          }
        />
      }
    >
      <div className="vex-mk" data-testid="market-overview-page">
        {tab === "lookup" ? (
          <LookupForm initial={lookupQuery ?? ""} onSubmit={setLookupQuery} />
        ) : null}
        {tab === "lookup" && lookupQuery === null ? (
          <p className="vex-mk__note" data-testid="overview-lookup-hint">
            Name a coin to see which exchanges list it and where its deepest pools are.
          </p>
        ) : current.result?.ok === true ? (
          <>
            {current.refreshFailed === null ? null : (
              // The figures stay; one line says the newest read failed.
              <RefreshFailedNotice text="Couldn't refresh the market." onRetry={current.refresh} />
            )}
            {tab === "movers" && movers.result?.ok === true ? (
              <>
                <VenueNotices venues={movers.result.data.venues} />
                <MoversTab movers={movers.result.data} onOpenLookup={openLookup} />
              </>
            ) : tab === "heatmap" && heatmap.result?.ok === true ? (
              <>
                <VenueNotices venues={heatmap.result.data.venues} />
                <HeatmapTab heatmap={heatmap.result.data} onOpenLookup={openLookup} />
              </>
            ) : tab === "lookup" && lookup.result?.ok === true ? (
              <LookupResult lookup={lookup.result.data} />
            ) : null}
          </>
        ) : current.refreshFailed === null ? (
          <PageLoading label="Reading the exchanges…">
            <CoverRows rows={5} />
          </PageLoading>
        ) : (
          // Nothing has loaded for this view: the block in place of the rows.
          <LoadFailedBlock
            scope="Overview"
            text="Couldn't read the exchanges."
            detail={current.refreshFailed.message}
            onRetry={current.refresh}
          />
        )}
        <p className="vex-mk__foot" data-testid="market-overview-footnote">
          {MARKET_OVERVIEW_FOOTNOTE}
        </p>
      </div>
    </ShellScreen>
  );
}

/** The venue filter's choices: every venue merged, then each venue alone. */
export const VENUE_OPTIONS: ReadonlyArray<{ readonly value: MoversScope; readonly label: string }> = [
  { value: "merged", label: "All venues, merged" },
  ...MARKET_VENUES.map((v: MarketVenue) => ({ value: v, label: venueName(v) })),
];

function VenueFilter({
  venue,
  onChange,
}: {
  readonly venue: MoversScope;
  readonly onChange: (venue: MoversScope) => void;
}): JSX.Element {
  const labelId = useId();
  return (
    <div className="vex-mk__filter" data-testid="overview-venue-filter">
      <span id={labelId} className="vex-mk__sub">
        Venue
      </span>
      <SelectMenu
        value={venue}
        options={VENUE_OPTIONS}
        onChange={(next) => {
          const picked = VENUE_OPTIONS.find((option) => option.value === next);
          if (picked !== undefined) onChange(picked.value);
        }}
        ariaLabelledBy={labelId}
        className="h-9 w-52 text-[13px]"
      />
    </div>
  );
}
