/**
 * The Movers tab: the biggest 24 hour gainers and losers, merged by asset or
 * on one venue, from `market.topMovers`'s own handler in main.
 *
 * TWO EQUAL COLUMNS (owner decision 2026-12-13), Gainers then Losers, on one
 * row template shared by both lists (`.vex-mv__row`, `market-heat.css`), so
 * the two tables line up cell for cell; under a 900 wide page they stack.
 * Every row is one height: the rank, the mark cell, the ticker over one
 * muted line ("Binance futures · +3 venues", never wrapping, the whole venue
 * list and the pair in its title), the 24 hour change in its own column with
 * a thin bar under it, then the price and the 24 hour volume, right-aligned
 * in tabular figures.
 *
 * THE BAR is the move against the largest move in either list, in twenty
 * steps (`data-bar`): movers are large moves by definition, so against the
 * heatmap's 5% cap nearly every bar would be full and say nothing; against
 * the lists' own largest, the bars rank the moves, and one scale for both
 * lists keeps a 10% gain and a 10% loss the same length.
 *
 * A row is a button named in one line ("PORTO, up 41.48%, price $0.3820");
 * a click, Enter or Space opens the token modal (`TokenDetailModal`), which
 * holds Ask Vex, the watchlist key and Open in Lookup.
 */

import { useCallback, useState, type JSX } from "react";
import type { MoverRow } from "@vex-lib/market-overview/result-schema.js";
import type { MarketMoversOutput } from "@shared/schemas/market-overview.js";
import { priceParts } from "../../../lib/price-subscript.js";
import { TokenDetailModal } from "../tokenDetail/TokenDetailDialog.js";
import { overviewDetail, overviewWatchTarget } from "./overview-detail.js";
import { changeDirection, changeText, marketWords, venueName, volumeText } from "./overview-format.js";

/** How many widths a bar can take. */
export const MOVER_BAR_STEPS = 20;

/** A move's bar, 1 to 20 against the largest move shown; 0 for none. */
export function moverBarStep(changePct: number, largest: number): number {
  if (!Number.isFinite(changePct) || !Number.isFinite(largest) || largest <= 0 || changePct === 0) return 0;
  return Math.max(1, Math.min(MOVER_BAR_STEPS, Math.round((Math.abs(changePct) / largest) * MOVER_BAR_STEPS)));
}

/** "Binance futures", "Bybit perp", "OKX spot": the venue and the kind. */
export function moverVenueKind(row: Pick<MoverRow, "venue" | "kind">): string {
  // Binance's two venues already say which they are.
  if (row.venue === "binance-spot" || row.venue === "binance-usdm") return venueName(row.venue);
  return `${venueName(row.venue)} ${row.kind === "perp" ? "perp" : "spot"}`;
}

/** The muted line under the ticker: "Binance futures · +3 venues". */
export function moverSubLine(row: Pick<MoverRow, "venue" | "kind" | "otherVenues">): string {
  const others = row.otherVenues.length;
  if (others === 0) return moverVenueKind(row);
  return `${moverVenueKind(row)} · +${String(others)} ${others === 1 ? "venue" : "venues"}`;
}

/** The whole venue list and the pair, for the line's title. */
export function moverVenueTitle(row: Pick<MoverRow, "venue" | "symbol" | "kind" | "otherVenues">): string {
  const also = row.otherVenues.length === 0 ? "" : `; also ${row.otherVenues.map(venueName).join(", ")}`;
  return `${marketWords(row.venue, row.symbol)}, ${row.kind === "perp" ? "perpetual" : "spot"}${also}`;
}

/** The row's name: "PORTO, up 41.48%, price $0.3820". */
export function moverRowLabel(row: Pick<MoverRow, "base" | "changePct24h" | "price">): string {
  const direction = changeDirection(row.changePct24h);
  const move =
    direction === undefined
      ? `flat ${changeText(row.changePct24h)}`
      : `${direction} ${Math.abs(row.changePct24h).toFixed(2)}%`;
  // The price as the row writes it; a subscript price as its full decimal.
  const price = priceParts(row.price);
  return `${row.base}, ${move}, price ${price.subscript ? price.full : price.text}`;
}

function rowKey(row: Pick<MoverRow, "venue" | "symbol">): string {
  return `${row.venue}:${row.symbol}`;
}

export function MoversTab({
  movers,
  onOpenLookup,
}: {
  readonly movers: MarketMoversOutput;
  /** Switch to the Lookup tab on a coin. */
  readonly onOpenLookup?: (query: string) => void;
}): JSX.Element {
  const [opened, setOpened] = useState<MoverRow | null>(null);
  const all = [...movers.gainers, ...movers.losers];
  const largest = all.reduce((most, row) => Math.max(most, Math.abs(row.changePct24h)), 0);
  const current = opened === null ? null : (all.find((row) => rowKey(row) === rowKey(opened)) ?? opened);
  const close = useCallback(() => setOpened(null), []);
  return (
    <div className="vex-mv" data-testid="overview-movers">
      <MoverList title="Gainers" rows={movers.gainers} largest={largest} onOpen={setOpened} testId="overview-gainers" />
      <MoverList title="Losers" rows={movers.losers} largest={largest} onOpen={setOpened} testId="overview-losers" />
      <TokenDetailModal
        kicker="Overview"
        detail={current === null ? null : overviewDetail(current, null, movers.scope === "merged")}
        target={current === null ? null : overviewWatchTarget(current)}
        onClose={close}
        onOpenLookup={
          onOpenLookup === undefined || current === null
            ? undefined
            : () => {
                close();
                onOpenLookup(current.base);
              }
        }
      />
    </div>
  );
}

function MoverList({
  title,
  rows,
  largest,
  onOpen,
  testId,
}: {
  readonly title: string;
  readonly rows: readonly MoverRow[];
  readonly largest: number;
  readonly onOpen: (row: MoverRow) => void;
  readonly testId: string;
}): JSX.Element {
  return (
    <section aria-label={title} className="vex-mk__sec vex-mv__list" data-testid={testId}>
      <div className="vex-mk__hrow">
        <h2 className="vex-mk__h">{title}</h2>
        <span className="vex-mk__count">{rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <p className="vex-mk__note">Nothing passes the filters right now.</p>
      ) : (
        <div className="vex-mv__table">
          <div className="vex-mv__row vex-mv__row--head" aria-hidden="true" data-testid="overview-movers-head">
            <span className="vex-mv__rank">#</span>
            <span />
            <span>Asset</span>
            <span className="vex-mv__r">24h</span>
            <span className="vex-mv__r">Price</span>
            <span className="vex-mv__r">Volume</span>
          </div>
          <ol className="vex-mv__rows" aria-label={`${title}, largest move first`}>
            {rows.map((row, index) => (
              <MoverLine key={rowKey(row)} row={row} rank={index + 1} largest={largest} onOpen={onOpen} />
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

function MoverLine({
  row,
  rank,
  largest,
  onOpen,
}: {
  readonly row: MoverRow;
  readonly rank: number;
  readonly largest: number;
  readonly onOpen: (row: MoverRow) => void;
}): JSX.Element {
  const price = priceParts(row.price);
  const direction = changeDirection(row.changePct24h);
  return (
    <li className="vex-mv__item">
      <button
        type="button"
        className="vex-mv__row"
        aria-label={moverRowLabel(row)}
        aria-haspopup="dialog"
        data-testid="overview-mover"
        data-base={row.base}
        onClick={(event) => {
          // So the dialog hands focus back to this row when it closes.
          event.currentTarget.focus();
          onOpen(row);
        }}
      >
        <span className="vex-num vex-mv__rank" aria-hidden="true">
          {rank}
        </span>
        <span className="vex-mv__mark" aria-hidden="true">
          {row.base.charAt(0).toUpperCase()}
        </span>
        <span className="vex-mv__name" aria-hidden="true">
          <span className="vex-mv__tk">{row.base}</span>
          <span className="vex-mv__sub" title={moverVenueTitle(row)} data-testid="overview-mover-sub">
            {moverSubLine(row)}
          </span>
        </span>
        <span
          className="vex-num vex-mv__pct"
          aria-hidden="true"
          data-trade={direction}
          data-bar={String(moverBarStep(row.changePct24h, largest))}
          data-testid="overview-mover-change"
        >
          {changeText(row.changePct24h)}
        </span>
        <span
          className="vex-num vex-mv__r vex-mv__price"
          aria-hidden="true"
          title={price.subscript ? price.full : undefined}
          data-testid="overview-mover-price"
        >
          {price.text}
        </span>
        <span className="vex-num vex-mv__r vex-mv__vol" aria-hidden="true">
          {volumeText(row.quoteVolume24h)}
        </span>
      </button>
    </li>
  );
}
