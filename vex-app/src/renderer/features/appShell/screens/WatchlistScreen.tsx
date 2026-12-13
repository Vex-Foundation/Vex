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
 * is green). The page draws its visible title, with the lead under it
 * (`ShellScreen`).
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
import { FOLLOWED_WALLETS_PRIVACY, FollowedWalletsSection } from "../watchlist/FollowedWalletsSection.js";
import { FoldedForm } from "../watchlist/FoldedForm.js";
import { itemPriceParts, watchlistDetail, watchlistTarget } from "../watchlist/watchlist-detail.js";
import { TokenDetailModal } from "../tokenDetail/TokenDetailDialog.js";
import { LineBell, LineMore } from "../../../components/icons/line/index.js";
import { Menu } from "../../../components/ui/menu.js";
import { RowErrorLine } from "../watchlist/RowErrorLine.js";
import { SetAlertForm } from "../watchlist/SetAlertForm.js";
import { useRowAction } from "../watchlist/useRowAction.js";
import { WatchlistAddRow } from "../watchlist/WatchlistAddRow.js";
import {
  alertChainName,
  alertConditionWords,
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

/** The one line under the page; the rest stands behind "How this works". */
export const WATCHLIST_FOOTLINE =
  "Prices from DexScreener, checked every 30 seconds. Alerts only tell you; they never trade.";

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
      lead={WATCHLIST_LEAD}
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
  // The row the token modal is open on; its figures follow the list while
  // it stays open, and stand as they were if the row is removed meanwhile.
  const [opened, setOpened] = useState<WatchlistItemDto | null>(null);
  const { items, activeAlerts, firedAlerts, limits } = snapshot;
  const current = opened === null ? null : (items.find((item) => item.assetKey === opened.assetKey) ?? opened);
  return (
    <div className="vex-mk vex-wl" data-testid="watchlist-page">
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
          <FilteredRows
            rows={items}
            label="followed assets"
            textOf={(item) => `${item.label} ${itemSubText(item)} ${item.assetKey}`}
            testId="watchlist-following"
          >
            {(shown) => (
              <ul className="vex-wl__list" aria-label="Followed tokens">
                {shown.map((item) => (
                  <TokenRow
                    key={item.assetKey}
                    item={item}
                    alerts={activeAlerts.filter((alert) => alert.assetKey === item.assetKey)}
                    alertOpen={alertFor === item.assetKey}
                    onToggleAlert={() => setAlertFor(alertFor === item.assetKey ? null : item.assetKey)}
                    onOpen={() => setOpened(item)}
                  />
                ))}
              </ul>
            )}
          </FilteredRows>
        )}
        <FoldedForm label="Follow a token" testId="watchlist-add-fold">
          <WatchlistAddRow full={items.length >= limits.watchlist} />
        </FoldedForm>
      </section>
      <FollowedWalletsSection />
      <AlertsSection active={activeAlerts} fired={firedAlerts} max={limits.activeAlerts} />
      <WatchlistFootnote />
      <TokenDetailModal
        kicker="Watchlist"
        detail={current === null ? null : watchlistDetail(current, itemSubText(current), snapshot.pricedAt)}
        target={current === null ? null : watchlistTarget(current)}
        onClose={() => setOpened(null)}
      />
    </div>
  );
}

/** The one line under the page, and the full words behind "How this works". */
function WatchlistFootnote(): JSX.Element {
  return (
    <div className="vex-wl__foot">
      <p className="vex-wl__footline" data-testid="watchlist-footline">
        {WATCHLIST_FOOTLINE}
      </p>
      <details className="vex-wl__how" data-testid="watchlist-how">
        <summary>How this works</summary>
        <p className="vex-mk__foot" data-testid="watchlist-footnote">
          {WATCHLIST_FOOTNOTE}
        </p>
        <p className="vex-mk__foot" data-testid="followed-wallets-privacy">
          {FOLLOWED_WALLETS_PRIVACY}
        </p>
      </details>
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

/** The row's name for a screen reader: "WETH, $3500.25, -1.25% over 24 hours". */
export function tokenRowLabel(item: WatchlistItemDto): string {
  const change = itemChangeText(item);
  return `${item.label}, ${itemPriceText(item)}${change === "n/a" ? "" : `, ${change} over 24 hours`}`;
}

/** "Alert above $3800", the words of one alert under its row. */
export function inlineAlertWords(alert: PriceAlertDto): string {
  return `Alert ${alertConditionWords(alert.condition, alert.value, alert)}`;
}

function TokenRow({
  item,
  alerts,
  alertOpen,
  onToggleAlert,
  onOpen,
}: {
  readonly item: WatchlistItemDto;
  readonly alerts: readonly PriceAlertDto[];
  readonly alertOpen: boolean;
  readonly onToggleAlert: () => void;
  readonly onOpen: () => void;
}): JSX.Element {
  const queryClient = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const remove = useRowAction(() => window.vex.alerts.editWatchlist({ action: "remove", assetKey: item.assetKey }), {
    thrown: `Couldn't remove ${item.label}. Try again.`,
    onDone: () => invalidateWatchlist(queryClient),
  });
  const sub = itemSubText(item);
  const price = itemPriceParts(item);
  const bellName =
    alerts.length === 0
      ? `Set alert for ${item.label}`
      : `Set alert for ${item.label}, ${String(alerts.length)} set`;
  return (
    <li className="vex-wl__item" data-testid="watchlist-row" data-asset-key={item.assetKey}>
      <div className="vex-wl__row">
        <button
          type="button"
          className="vex-wl__open"
          aria-label={tokenRowLabel(item)}
          aria-haspopup="dialog"
          onClick={(event) => {
            event.currentTarget.focus();
            onOpen();
          }}
          data-testid="watchlist-row-open"
        >
          <span className="vex-wl__mark" aria-hidden="true">
            {item.label.charAt(0).toUpperCase()}
          </span>
          <span className="vex-wl__id">
            <span className="vex-wl__tk">{item.label}</span>
            <span className="vex-wl__sub" title={sub} data-testid="watchlist-row-sub">
              {sub}
            </span>
          </span>
          <span className="vex-wl__fig">
            {item.quote === null ? (
              <StatusMark
                status={item.priceStatus === "unavailable" ? "unknown" : "running"}
                word={itemPriceText(item)}
              />
            ) : (
              <span className="vex-num vex-wl__price" data-testid="watchlist-price" title={price.subscript ? price.full : undefined}>
                {price.text}
              </span>
            )}
            <span className="vex-num vex-wl__change" data-testid="watchlist-change" data-trade={changeDirection(item)}>
              {itemChangeText(item)}
            </span>
          </span>
        </button>
        <span className="vex-wl__keys">
          <button
            type="button"
            className="vex-wl__bell"
            onClick={onToggleAlert}
            aria-expanded={alertOpen}
            aria-label={bellName}
            data-testid="watchlist-bell"
          >
            <LineBell size={16} />
            {alerts.length === 0 ? null : (
              <span className="vex-num vex-wl__bell-n" aria-hidden="true">
                {alerts.length}
              </span>
            )}
          </button>
          <Menu
            open={menuOpen}
            portal
            align="end"
            items={[{ id: "remove", label: "Remove", disabled: remove.busy }]}
            onSelect={(id) => {
              setMenuOpen(false);
              if (id === "remove") remove.start();
            }}
            onClose={() => setMenuOpen(false)}
            anchor={
              <button
                type="button"
                className="vex-wl__more"
                aria-label={`More for ${item.label}`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-busy={remove.busy}
                onClick={() => setMenuOpen((open) => !open)}
                data-testid="watchlist-more"
              >
                <LineMore size={16} />
              </button>
            }
          />
        </span>
      </div>
      {alerts.length === 0 ? null : (
        <ul className="vex-wl__alerts" aria-label={`Alerts for ${item.label}`}>
          {alerts.map((alert) => (
            <InlineAlert key={alert.id} alert={alert} />
          ))}
        </ul>
      )}
      <RowErrorLine words={remove.error} testId="watchlist-row-error" />
      {alertOpen ? (
        <div className="vex-wl__form">
          <SetAlertForm item={item} onDone={onToggleAlert} />
        </div>
      ) : null}
    </li>
  );
}

/** One alert under its row: its words and a quiet Remove (the alert's Cancel). */
function InlineAlert({ alert }: { readonly alert: PriceAlertDto }): JSX.Element {
  const queryClient = useQueryClient();
  const cancel = useRowAction(() => window.vex.alerts.cancelPriceAlert({ alertId: alert.id }), {
    thrown: `Couldn't cancel the ${alert.label} alert. Try again.`,
    onDone: () => invalidateWatchlist(queryClient),
  });
  const words = inlineAlertWords(alert);
  return (
    <li className="vex-wl__alert" data-testid="watchlist-inline-alert">
      <span>{words}</span>
      <span aria-hidden="true">·</span>
      <button
        type="button"
        className="vex-wl__link"
        onClick={cancel.start}
        disabled={cancel.busy}
        aria-busy={cancel.busy}
        aria-label={`Remove the alert: ${words}`}
      >
        Remove
      </button>
      <RowErrorLine words={cancel.error} testId="watchlist-inline-alert-error" />
    </li>
  );
}

/**
 * Every alert, only when there is one: the waiting ones with their count in
 * the head, then the fired ones. No section, and no empty half page, when
 * there is none.
 */
function AlertsSection({
  active,
  fired,
  max,
}: {
  readonly active: ReadonlyArray<PriceAlertDto>;
  readonly fired: ReadonlyArray<PriceAlertDto>;
  readonly max: number;
}): JSX.Element | null {
  if (active.length === 0 && fired.length === 0) return null;
  return (
    <section aria-label="Alerts" className="vex-mk__sec" data-testid="watchlist-alerts">
      <SectionHead title="Alerts" level={2}>
        <span className="vex-mk__count" data-testid="watchlist-alert-counts">
          {active.length} of {max} waiting
        </span>
      </SectionHead>
      {active.length === 0 ? null : <ActiveAlerts alerts={active} />}
      <FiredAlerts alerts={fired} />
    </section>
  );
}

function ActiveAlerts({ alerts }: { readonly alerts: ReadonlyArray<PriceAlertDto> }): JSX.Element {
  return (
    <section aria-label="Active alerts" className="vex-wl__sub-sec" data-testid="watchlist-active">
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
