/**
 * The Heatmap tab: the most traded markets, each tile sized by its share of
 * the 24 hour volume shown and coloured by its 24 hour change, with the
 * market's breadth and the colour scale's legend above them. From
 * `market.heatmap`'s own handler in main.
 *
 * COLOUR is a fixed diverging scale capped at 5% (`heat-scale.ts`): a move of
 * 0.1% or less is the flat grey, then a step from 0.1, 0.5, 1, 2, 3 and 5%,
 * green up and red down. The same move wears the same colour whatever else
 * moved this session. A tile carries its step as `data-heat` and the ink its
 * type takes as `data-ink`; the stylesheet paints both (`book.css`).
 *
 * SIZE is the tile's `weight`, the share the handler computed. It is the one
 * figure per tile the stylesheet cannot hold as a class, so it is set as the
 * `--vex-heat-share` custom property through the CSSOM (`style.setProperty`),
 * which the renderer's CSP (`style-src 'self'`) allows; no `style` attribute
 * is written by React.
 *
 * A tile is a button named in one line ("BTC, up 1.04%, 48.0% of volume").
 * A click, Enter or Space opens the token modal (`TokenDetailDialog`) on it;
 * the arrow keys move between tiles (left and right in reading order, up and
 * down to the nearest tile in the next row), Home and End to the ends.
 */

import { useCallback, useRef, useState, type JSX, type KeyboardEvent } from "react";
import type { HeatmapCellView } from "@vex-lib/market-overview/result-schema.js";
import type { MarketHeatmapOutput } from "@shared/schemas/market-overview.js";
import { TokenDetailDialog } from "../tokenDetail/TokenDetailDialog.js";
import { useWatchToggle } from "../tokenDetail/useWatchToggle.js";
import { changeText, marketWords, priceText, volumeText } from "./overview-format.js";
import { HEAT_STEP_INK, HEAT_STEPS, heatStep, heatTileSize } from "./heat-scale.js";
import { overviewDetail, overviewWatchTarget } from "./overview-detail.js";

export function HeatmapTab({
  heatmap,
  onOpenLookup,
}: {
  readonly heatmap: MarketHeatmapOutput;
  /** Switch to the Lookup tab on a coin. */
  readonly onOpenLookup?: (query: string) => void;
}): JSX.Element {
  const { breadth, cells } = heatmap;
  const [openKey, setOpenKey] = useState<string | null>(null);
  // The figures the modal opened on stay while it is open, refreshed when
  // the next read still lists the tile.
  const [openedCell, setOpenedCell] = useState<HeatmapCellView | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const current = openKey === null ? null : (cells.find((cell) => cellKey(cell) === openKey) ?? openedCell);

  const openTile = useCallback((cell: HeatmapCellView) => {
    setOpenKey(cellKey(cell));
    setOpenedCell(cell);
  }, []);
  const close = useCallback(() => {
    const key = openKey;
    setOpenKey(null);
    setOpenedCell(null);
    // The dialog gives focus back to what opened it; a tile clicked without
    // taking focus (a platform that does not focus buttons on click) is
    // focused here instead.
    if (key !== null) focusTile(listRef.current, key);
  }, [openKey]);

  return (
    <section aria-label="Heatmap" className="vex-mk__sec" data-testid="overview-heatmap">
      <div className="vex-mk__hrow vex-mk__hrow--heat">
        <h2 className="vex-mk__h">Most traded</h2>
        <span className="vex-mk__count" data-testid="overview-breadth">
          {`${String(breadth.up)} up, ${String(breadth.down)} down, ${String(breadth.flat)} flat`}
          {breadth.volumeWeightedChangePct === null
            ? ""
            : ` · volume-weighted ${changeText(breadth.volumeWeightedChangePct)}`}
          {` · ${volumeText(breadth.totalQuoteVolume24h)} traded`}
        </span>
        <HeatLegend />
      </div>
      {cells.length === 0 ? (
        <p className="vex-mk__note">Nothing passes the filters right now.</p>
      ) : (
        <ul
          ref={listRef}
          className="vex-mk__heat"
          aria-label="Markets by 24 hour volume"
          onKeyDown={(event) => moveFocus(event, listRef.current)}
        >
          {cells.map((cell) => (
            <HeatTile key={cellKey(cell)} cell={cell} onOpen={openTile} />
          ))}
        </ul>
      )}
      <HeatDetail
        cell={current}
        merged={heatmap.scope === "merged"}
        onClose={close}
        onOpenLookup={onOpenLookup}
      />
    </section>
  );
}

function HeatDetail({
  cell,
  merged,
  onClose,
  onOpenLookup,
}: {
  readonly cell: HeatmapCellView | null;
  readonly merged: boolean;
  readonly onClose: () => void;
  readonly onOpenLookup: ((query: string) => void) | undefined;
}): JSX.Element {
  const watch = useWatchToggle(
    cell === null ? { kind: "none", reason: "" } : overviewWatchTarget(cell),
  );
  return (
    <TokenDetailDialog
      kicker="Overview"
      detail={cell === null ? null : overviewDetail(cell, cell.weight, merged)}
      onClose={onClose}
      watch={watch}
      onOpenLookup={
        onOpenLookup === undefined || cell === null
          ? undefined
          : () => {
              onClose();
              onOpenLookup(cell.base);
            }
      }
    />
  );
}

export function cellKey(cell: Pick<HeatmapCellView, "venue" | "symbol">): string {
  return `${cell.venue}:${cell.symbol}`;
}

/** A tile's figures in one sentence, for the record and the chat cards. */
export function heatTileSentence(cell: HeatmapCellView): string {
  return `${cell.base}: ${priceText(cell.price)}, ${changeText(cell.changePct24h)}, ${volumeText(cell.quoteVolume24h)} in 24 hours (${heatShareText(cell)} of the volume shown), from ${marketWords(cell.venue, cell.symbol)}`;
}

/** The tile's name: "BTC, up 1.04%, 48.0% of volume". */
export function heatTileLabel(cell: HeatmapCellView): string {
  const step = heatStep(cell.changePct24h);
  const move =
    step === "flat"
      ? `flat ${changeText(cell.changePct24h)}`
      : `${cell.changePct24h > 0 ? "up" : "down"} ${Math.abs(cell.changePct24h).toFixed(2)}%`;
  return `${cell.base}, ${move}, ${heatShareText(cell)} of volume`;
}

function heatShareText(cell: HeatmapCellView): string {
  return `${(cell.weight * 100).toFixed(1)}%`;
}

function HeatTile({
  cell,
  onOpen,
}: {
  readonly cell: HeatmapCellView;
  readonly onOpen: (cell: HeatmapCellView) => void;
}): JSX.Element {
  const step = heatStep(cell.changePct24h);
  const weight = cell.weight;
  // The share is the tile's flex weight: a custom property through the
  // CSSOM, never a style attribute.
  const shareRef = useCallback(
    (node: HTMLLIElement | null) => {
      node?.style.setProperty("--vex-heat-share", String(weight));
    },
    [weight],
  );
  return (
    <li ref={shareRef} className="vex-mk__cell" data-size={heatTileSize(weight)}>
      <button
        type="button"
        className="vex-mk__tile"
        data-heat={step}
        data-ink={HEAT_STEP_INK[step]}
        data-testid="overview-heat-tile"
        data-base={cell.base}
        data-key={cellKey(cell)}
        aria-label={heatTileLabel(cell)}
        aria-haspopup="dialog"
        onClick={(event) => {
          // So the dialog hands focus back to this tile when it closes.
          event.currentTarget.focus();
          onOpen(cell);
        }}
      >
        <span className="vex-mk__tk" aria-hidden="true">
          {cell.base}
        </span>
        <span className="vex-num vex-mk__pct" aria-hidden="true">
          {changeText(cell.changePct24h)}
        </span>
        <span className="vex-num vex-mk__share" aria-hidden="true">
          {heatShareText(cell)}
        </span>
      </button>
    </li>
  );
}

/** The scale under the header: thirteen steps, "-5%", "0" and "+5%". */
export function HeatLegend(): JSX.Element {
  return (
    <div
      className="vex-mk__legend"
      role="img"
      aria-label="Colour scale: red for a fall, green for a rise, grey for a move of 0.1% or less. Steps at 0.5, 1, 2, 3 and 5%; 5% or more is the brightest."
      data-testid="overview-heat-legend"
    >
      <span className="vex-mk__legend-bar" aria-hidden="true">
        {HEAT_STEPS.map((step) => (
          <span key={step} className="vex-mk__legend-step" data-heat={step} />
        ))}
      </span>
      <span className="vex-mk__legend-ticks" aria-hidden="true">
        <span>-5%</span>
        <span>0</span>
        <span>+5%</span>
      </span>
    </div>
  );
}

function tilesOf(list: HTMLUListElement | null): HTMLButtonElement[] {
  if (list === null) return [];
  return Array.from(list.querySelectorAll<HTMLButtonElement>("button.vex-mk__tile"));
}

function focusTile(list: HTMLUListElement | null, key: string): void {
  const tile = tilesOf(list).find((candidate) => candidate.dataset.key === key);
  tile?.focus();
}

/** The nearest tile in the row above or below, by its centre. */
function verticalNeighbour(tiles: readonly HTMLButtonElement[], from: HTMLButtonElement, down: boolean): HTMLButtonElement | null {
  const here = from.getBoundingClientRect();
  if (here.height === 0) return null;
  const centre = here.left + here.width / 2;
  let best: HTMLButtonElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const tile of tiles) {
    if (tile === from) continue;
    const box = tile.getBoundingClientRect();
    const beyond = down ? box.top >= here.bottom - 1 : box.bottom <= here.top + 1;
    if (!beyond) continue;
    const gap = down ? box.top - here.bottom : here.top - box.bottom;
    const across = Math.abs(box.left + box.width / 2 - centre);
    const score = gap * 4 + across;
    if (score < bestScore) {
      best = tile;
      bestScore = score;
    }
  }
  return best;
}

function moveFocus(event: KeyboardEvent<HTMLUListElement>, list: HTMLUListElement | null): void {
  const tiles = tilesOf(list);
  const from = tiles.findIndex((tile) => tile === event.target);
  if (from < 0) return;
  const current = tiles[from];
  if (current === undefined) return;
  let next: HTMLButtonElement | null | undefined = null;
  switch (event.key) {
    case "ArrowRight":
      next = tiles[from + 1];
      break;
    case "ArrowLeft":
      next = tiles[from - 1];
      break;
    case "ArrowDown":
      // Laid out with no geometry (a test document), the next row is the next tile.
      next = verticalNeighbour(tiles, current, true) ?? tiles[from + 1];
      break;
    case "ArrowUp":
      next = verticalNeighbour(tiles, current, false) ?? tiles[from - 1];
      break;
    case "Home":
      next = tiles[0];
      break;
    case "End":
      next = tiles[tiles.length - 1];
      break;
    default:
      return;
  }
  event.preventDefault();
  next?.focus();
}
