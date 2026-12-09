/**
 * The Watchlist page (F01), Markets in the H3 nav (docs/design/H3-DESKTOP.md
 * section 4.6): a centre table page between Board and Lighter.
 *
 * The followed tokens as rows (name, chain, price and 24 hour change in mono,
 * the pool's DEX), each with "Set alert" and "Remove"; a form to follow
 * another token; the active alerts with Cancel; the fired ones with the
 * sentence (the price they fired at, said once) over the time, and Clear. The footnote says what an alert is
 * and is not: a heads-up about a minute late at worst, only while Vex runs,
 * and never a trade.
 *
 * H3 DRAWS NO MARKETS PLATE; the page follows the page frame with rows built
 * from H3's cells (section 4.9): the tabs row carries "Updated {time}", the
 * time the engine priced the list (`pricedAt`, the quotes ride in that
 * answer); the
 * followed tokens are one framed cell with caps heads and 56-high rows, the
 * name over a muted line of chain and pool, the price and the 24 hour change
 * in mono (the change in the gain or loss colour: it is a trading value,
 * section 2.2), and the row's keys as cells at its end; an alert row ends in
 * H3's status mark (an armed alert is WAITING, its square ink; a fired one
 * is green). The page's name stays in the title bar, so the page draws no head.
 *
 * THE LOOK IS VEX CLOUD'S BUILT WATCHLIST (owner decision 2026-11-09, H3-DESKTOP
 * section 4.9: Cloud's built pages are the plates, look only; Cloud's
 * `WatchlistPage`, W5 8f701ca2). From a 900 page two columns, 1.25 to 1:
 * Following (its rows, then the follow form as a framed box) at the left,
 * the alerts at the right. Each section head carries its count ("1 of 30",
 * "1 of 20 waiting"), 12 muted. The lists stand on the card ground in one
 * rule frame: a 34 caps head, rows 56 high and 16 in, the name over its chain
 * and pool (12, muted), the price over the 24 hour change. A failed refresh
 * keeps the rows with "Couldn't refresh your watchlist." and Retry
 * (`useKeptRead`). What the page holds and does stays desktop's: the keys,
 * the alert form, the fired alerts and the footnote.
 *
 * A LIGHTER MARKET reads as what it is: its sub line names the venue, the
 * environment, the product and the price it shows ("Lighter · RHC · Perp,
 * mark price"; spot shows the last trade), the bundled unit where there is one
 * ("per 1,000 PEPE"), and its prices are in its quote asset (USDC, USDG),
 * never with `$`. The footnote says what a Lighter outage means for alerts.
 *
 * A list past ten rows (Following, Active alerts, Fired) grows a filter
 * above its rows (`FilteredRows`); ten or fewer show none.
 *
 * Every read and write goes through `window.vex.alerts` to the one engine
 * service the chat tools also use, so a refusal here reads exactly as it
 * does in chat.
 */

import { useEffect, useState, type JSX, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { PriceAlertDto, WatchlistItemDto, WatchlistSnapshotDto } from "@shared/schemas/alerts.js";
import { firedAlertSentence, lighterEnvironmentLabel } from "@shared/alerts-copy.js";
import type { ShellScreenOrigin } from "../../../stores/uiStore.js";
import { EmptyBlock } from "../../../components/ui/empty-block.js";
import { invalidateWatchlist, listenWatchlistAnnouncements, useWatchlist } from "../../../lib/api/alerts.js";
import { FilteredRows } from "../watchlist/FilteredRows.js";
import { FollowedWalletsSection } from "../watchlist/FollowedWalletsSection.js";
import { RowErrorLine } from "../watchlist/RowErrorLine.js";
import { SetAlertForm } from "../watchlist/SetAlertForm.js";
import { useRowAction } from "../watchlist/useRowAction.js";
import { WatchlistAddRow } from "../watchlist/WatchlistAddRow.js";
import {
  alertChainName,
  alertRowWords,
  alertUnitWords,
  firedTimeText,
  itemChangeText,
  itemPriceText,
} from "../watchlist/watchlist-format.js";
import { StatusMark } from "./agent-scan/StatusMark.js";
import { useKeptRead } from "./kept-read.js";
import { PageBar } from "./PageBar.js";
import { RefreshFailedNotice } from "./RefreshNotice.js";
import { CoverRows, PageLoading } from "./PageLoading.js";
import { ShellScreen } from "./ShellScreen.js";

/** The page's lead, in the footnote's own terms. */
export const WATCHLIST_LEAD =
  "Follow tokens and get told when a price moves. An alert only tells you; it never trades.";

export const WATCHLIST_FOOTNOTE =
  "Prices come from DexScreener and are checked every 30 seconds, so a notice can arrive about a minute after the move. Lighter markets show the mark price on perps and the last trade on spot, in USDC or USDG, not USD; while Lighter is down, their alerts are not checked until it answers again. Alerts fire only while Vex is running. An alert only tells you; it never trades.";

/**
 * A row's muted line: "Base · uniswap" for a token; "Lighter · RHC · Perp,
 * mark price" for a Lighter market, with its unit on a bundled one.
 */
export function itemSubText(item: WatchlistItemDto): string {
  if (item.assetKind === "token") {
    return `${alertChainName(item.chain)}${item.quote?.source === "dex" ? ` · ${item.quote.dexId}` : ""}`;
  }
  const product = item.assetKind === "lighter_perp" ? "Perp, mark price" : "Spot, last trade";
  const unit = alertUnitWords(item);
  return `Lighter · ${lighterEnvironmentLabel(item.chain)} · ${product}${unit === null ? "" : ` · ${unit}`}`;
}

export function WatchlistScreen({
  origin,
  onClose,
}: {
  readonly origin: ShellScreenOrigin | null;
  readonly onClose: () => void;
}): JSX.Element {
  // The same query the page draws (one key, one cache entry). The stamp is
  // the answer's own `pricedAt`, when the engine priced the list, and the
  // read's fetch time only if that is unreadable.
  const query = useWatchlist();
  const pricedAt = query.data?.ok === true ? Date.parse(query.data.data.pricedAt) : Number.NaN;
  return (
    <ShellScreen
      title="Watchlist"
      origin={origin}
      onClose={onClose}
      chapter={null}
      busy={query.isLoading}
      bar={
        <PageBar
          updatedAt={Number.isFinite(pricedAt) ? pricedAt : query.dataUpdatedAt}
          reading={query.isFetching && !query.isLoading}
        />
      }
    >
      <WatchlistPage />
    </ShellScreen>
  );
}

export function WatchlistPage(): JSX.Element {
  return (
    <>
      <WatchlistAnnouncer />
      <WatchlistPageBody />
    </>
  );
}

/**
 * Says politely what would have been a toast anywhere else: on this page a
 * fired alert or a followed wallet's activity raises no notice over the rows
 * (`notifyFiredAlert`, `notifyWalletActivity`); the rows refresh and this
 * line speaks the sentence once.
 */
function WatchlistAnnouncer(): JSX.Element {
  const [said, setSaid] = useState("");
  useEffect(() => listenWatchlistAnnouncements(setSaid), []);
  return (
    <p className="sr-only" role="status" aria-live="polite" data-testid="watchlist-announcer">
      {said}
    </p>
  );
}

function WatchlistPageBody(): JSX.Element {
  const query = useWatchlist();
  const result = query.data;
  const kept = useKeptRead(
    "watchlist",
    result?.ok === true ? result.data : null,
    query.dataUpdatedAt,
    (result !== undefined && !result.ok) || query.isError,
  );
  if (query.isLoading) {
    // The first read in the page's shape (H3-DESKTOP section 1.9): the word
    // over three cover rows where the followed tokens will stand.
    return (
      <PageLoading label="Reading your watchlist…">
        <CoverRows rows={3} />
      </PageLoading>
    );
  }
  if (kept.value !== null) {
    return (
      <>
        {kept.failed ? (
          <RefreshFailedNotice text="Couldn't refresh your watchlist." onRetry={query.refetch} />
        ) : null}
        <WatchlistBody snapshot={kept.value} />
      </>
    );
  }
  return (
    <EmptyBlock
      scope="Watchlist"
      state="error"
      title="Your watchlist could not be read."
      detail={result?.ok === false ? result.error.message : "Try again in a moment."}
      action={{ label: "Try again", onClick: () => void query.refetch() }}
    />
  );
}

function WatchlistBody({ snapshot }: { readonly snapshot: WatchlistSnapshotDto }): JSX.Element {
  const [alertFor, setAlertFor] = useState<string | null>(null);
  const { items, activeAlerts, firedAlerts, limits } = snapshot;
  return (
    <div className="vex-mk" data-testid="watchlist-page">
      <p className="vex-mk__lead">{WATCHLIST_LEAD}</p>

      <div className="vex-mk__cols">
        <div className="vex-mk__col">
          <section aria-label="Followed tokens" className="vex-mk__sec">
            <SectionHead title="Following" level={2}>
              <span className="vex-mk__count" data-testid="watchlist-counts">
                {items.length} of {limits.watchlist}
              </span>
            </SectionHead>
            {items.length === 0 ? (
              <p className="vex-mk__note" data-testid="watchlist-empty">
                No tokens yet. Follow one below, or ask Vex in chat: "add BRETT on Base to my watchlist".
              </p>
            ) : (
              <div className="vex-mk__table">
                <div className="vex-mk__row vex-mk__row--head" aria-hidden="true">
                  <span>Token</span>
                  <span className="vex-mk__r">Price</span>
                  <span />
                </div>
                <FilteredRows
                  rows={items}
                  label="followed assets"
                  textOf={(item) => `${item.label} ${itemSubText(item)} ${item.assetKey}`}
                  testId="watchlist-following"
                >
                  {(shown) =>
                    shown.map((item) => (
                      <TokenRow
                        key={item.assetKey}
                        item={item}
                        alertOpen={alertFor === item.assetKey}
                        onToggleAlert={() => setAlertFor(alertFor === item.assetKey ? null : item.assetKey)}
                      />
                    ))
                  }
                </FilteredRows>
              </div>
            )}
            <div className="vex-mk__box">
              <WatchlistAddRow full={items.length >= limits.watchlist} />
            </div>
          </section>
          <FollowedWalletsSection />
        </div>
        <div className="vex-mk__col">
          <ActiveAlerts alerts={activeAlerts} max={limits.activeAlerts} />
          <FiredAlerts alerts={firedAlerts} />
        </div>
      </div>

      <p className="vex-mk__foot" data-testid="watchlist-footnote">
        {WATCHLIST_FOOTNOTE}
      </p>
    </div>
  );
}

/** A section's head: the 12 caps name, its count or link after it. */
function SectionHead({
  title,
  level,
  children,
}: {
  readonly title: string;
  readonly level: 2 | 3;
  readonly children?: ReactNode;
}): JSX.Element {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <div className="vex-mk__hrow">
      <Heading className="vex-mk__h">{title}</Heading>
      {children}
    </div>
  );
}

/** A 24 hour change's trading direction; none for zero or unknown. */
function changeDirection(item: WatchlistItemDto): "up" | "down" | undefined {
  const change = item.quote?.change24hPct ?? null;
  if (change === null || change === 0 || !Number.isFinite(change)) return undefined;
  return change > 0 ? "up" : "down";
}

function TokenRow({
  item,
  alertOpen,
  onToggleAlert,
}: {
  readonly item: WatchlistItemDto;
  readonly alertOpen: boolean;
  readonly onToggleAlert: () => void;
}): JSX.Element {
  const queryClient = useQueryClient();
  const remove = useRowAction(() => window.vex.alerts.editWatchlist({ action: "remove", assetKey: item.assetKey }), {
    thrown: `Couldn't remove ${item.label}. Try again.`,
    onDone: () => invalidateWatchlist(queryClient),
  });
  return (
    <div className="vex-mk__item" data-testid="watchlist-row" data-asset-key={item.assetKey}>
      <div className="vex-mk__row">
        <span className="vex-mk__name">
          <span className="vex-mk__label">{item.label}</span>
          <span className="vex-mk__sub" data-testid="watchlist-row-sub">
            {itemSubText(item)}
          </span>
        </span>
        <span className="vex-mk__r vex-mk__fig">
          {item.quote === null ? (
            <StatusMark
              status={item.priceStatus === "unavailable" ? "unknown" : "running"}
              word={itemPriceText(item)}
            />
          ) : (
            <span className="vex-num vex-mk__price" data-testid="watchlist-price">
              {itemPriceText(item)}
            </span>
          )}
          <span
            className="vex-num vex-mk__change"
            data-testid="watchlist-change"
            data-trade={changeDirection(item)}
          >
            {itemChangeText(item)}
          </span>
        </span>
        <span className="vex-mk__keys">
          <button type="button" className="vex-mk__key" onClick={onToggleAlert} aria-expanded={alertOpen}>
            Set alert
          </button>
          <button
            type="button"
            className="vex-mk__key"
            onClick={remove.start}
            disabled={remove.busy}
            aria-busy={remove.busy}
          >
            Remove
          </button>
        </span>
      </div>
      <RowErrorLine words={remove.error} testId="watchlist-row-error" />
      {alertOpen ? (
        <div className="vex-mk__form">
          <SetAlertForm item={item} onDone={onToggleAlert} />
        </div>
      ) : null}
    </div>
  );
}

function ActiveAlerts({
  alerts,
  max,
}: {
  readonly alerts: ReadonlyArray<PriceAlertDto>;
  readonly max: number;
}): JSX.Element {
  return (
    <section aria-label="Active alerts" className="vex-mk__sec" data-testid="watchlist-active">
      <SectionHead title="Active alerts" level={3}>
        <span className="vex-mk__count" data-testid="watchlist-alert-counts">
          {alerts.length} of {max} waiting
        </span>
      </SectionHead>
      {alerts.length === 0 ? (
        <p className="vex-mk__note">No alerts set.</p>
      ) : (
        <FilteredRows
          rows={alerts}
          label="active alerts"
          textOf={(alert) => `${alertRowWords(alert)} ${alert.note ?? ""}`}
          testId="watchlist-active"
        >
          {(shown) => (
            <div className="vex-mk__table">
              {shown.map((alert) => (
                <ActiveAlertRow key={alert.id} alert={alert} />
              ))}
            </div>
          )}
        </FilteredRows>
      )}
    </section>
  );
}

/** A fired alert's sentence, or its row words when no price was recorded. */
function firedWords(alert: PriceAlertDto): string {
  return alert.triggeredPrice === null
    ? alertRowWords(alert)
    : firedAlertSentence({ ...alert, triggeredPrice: alert.triggeredPrice });
}

function ActiveAlertRow({ alert }: { readonly alert: PriceAlertDto }): JSX.Element {
  const queryClient = useQueryClient();
  const cancel = useRowAction(() => window.vex.alerts.cancelPriceAlert({ alertId: alert.id }), {
    thrown: `Couldn't cancel the ${alert.label} alert. Try again.`,
    onDone: () => invalidateWatchlist(queryClient),
  });
  return (
    <div className="vex-mk__item">
      <div className="vex-mk__alert" data-testid="watchlist-active-row">
        <StatusMark status="waiting" word="Waiting" />
        <span className="vex-mk__words">
          {alertRowWords(alert)}
          {alert.note === null ? null : <span className="vex-mk__muted">{` · ${alert.note}`}</span>}
        </span>
        <span className="vex-mk__muted">{alert.origin === "chat" ? "Set from chat" : "Set here"}</span>
        <button
          type="button"
          className="vex-mk__key"
          onClick={cancel.start}
          disabled={cancel.busy}
          aria-busy={cancel.busy}
        >
          Cancel
        </button>
      </div>
      <RowErrorLine words={cancel.error} testId="watchlist-active-error" />
    </div>
  );
}

function FiredAlerts({ alerts }: { readonly alerts: ReadonlyArray<PriceAlertDto> }): JSX.Element | null {
  const queryClient = useQueryClient();
  const clearAll = useRowAction(
    () => window.vex.alerts.acknowledgeFired({ alertIds: alerts.map((alert) => alert.id), clear: true }),
    { thrown: "Couldn't clear the fired alerts. Try again.", onDone: () => invalidateWatchlist(queryClient) },
  );
  if (alerts.length === 0) return null;
  return (
    <section aria-label="Fired alerts" className="vex-mk__sec" data-testid="watchlist-fired">
      <SectionHead title="Fired" level={3}>
        <button
          type="button"
          className="vex-mk__link"
          onClick={clearAll.start}
          disabled={clearAll.busy}
          aria-busy={clearAll.busy}
        >
          Clear all
        </button>
      </SectionHead>
      <RowErrorLine words={clearAll.error} testId="watchlist-fired-error" />
      <FilteredRows rows={alerts} label="fired alerts" textOf={firedWords} testId="watchlist-fired">
        {(shown) => (
          <div className="vex-mk__table">
            {shown.map((alert) => (
              <FiredAlertRow key={alert.id} alert={alert} />
            ))}
          </div>
        )}
      </FilteredRows>
    </section>
  );
}

function FiredAlertRow({ alert }: { readonly alert: PriceAlertDto }): JSX.Element {
  const queryClient = useQueryClient();
  const clear = useRowAction(() => window.vex.alerts.acknowledgeFired({ alertIds: [alert.id], clear: true }), {
    thrown: `Couldn't clear the ${alert.label} alert. Try again.`,
    onDone: () => invalidateWatchlist(queryClient),
  });
  return (
    <div className="vex-mk__item">
      <div className="vex-mk__alert" data-testid="watchlist-fired-row">
        <StatusMark status="filled" word="Fired" />
        {/* The sentence already states the price it fired at, so the time
            stands alone; in a narrow column it drops under the words. */}
        <span className="vex-mk__fired">
          <span className="vex-mk__words">{firedWords(alert)}</span>
          {alert.triggeredAt === null ? null : (
            <span className="vex-num vex-mk__muted vex-mk__time" data-testid="watchlist-fired-time">
              {firedTimeText(alert.triggeredAt)}
            </span>
          )}
        </span>
        <button
          type="button"
          className="vex-mk__key"
          onClick={clear.start}
          disabled={clear.busy}
          aria-busy={clear.busy}
        >
          Clear
        </button>
      </div>
      <RowErrorLine words={clear.error} testId="watchlist-fired-row-error" />
    </div>
  );
}
