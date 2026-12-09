/**
 * The Heatmap tab: the most traded markets, each tile sized by its share of
 * the 24 hour volume shown and coloured by its 24 hour change, with the
 * market's breadth above them. From `market.heatmap`'s own handler in main.
 *
 * A tile's area is its `weight`, the share the handler computed, so the
 * drawing needs no arithmetic of its own; its colour strength grows with the
 * size of the move and stops growing at 10%, so one outlier cannot wash every
 * other tile to grey.
 *
 * A tile is focusable and carries its figures as one sentence for screen
 * readers; focus and hover show the same words in the kit tooltip.
 */

import type { CSSProperties, JSX } from "react";
import type { HeatmapCellView } from "@vex-lib/market-overview/result-schema.js";
import type { MarketHeatmapOutput } from "@shared/schemas/market-overview.js";
import { Tooltip } from "../../../components/ui/tooltip.js";
import { changeDirection, changeText, marketWords, priceText, volumeText } from "./overview-format.js";

const FULL_COLOUR_AT_PCT = 10;

export function HeatmapTab({ heatmap }: { readonly heatmap: MarketHeatmapOutput }): JSX.Element {
  const { breadth, cells } = heatmap;
  return (
    <section aria-label="Heatmap" className="vex-mk__sec" data-testid="overview-heatmap">
      <div className="vex-mk__hrow">
        <h2 className="vex-mk__h">Most traded</h2>
        <span className="vex-mk__count" data-testid="overview-breadth">
          {`${String(breadth.up)} up, ${String(breadth.down)} down, ${String(breadth.flat)} flat`}
          {breadth.volumeWeightedChangePct === null
            ? ""
            : ` · volume-weighted ${changeText(breadth.volumeWeightedChangePct)}`}
          {` · ${volumeText(breadth.totalQuoteVolume24h)} traded`}
        </span>
      </div>
      {cells.length === 0 ? (
        <p className="vex-mk__note">Nothing passes the filters right now.</p>
      ) : (
        <ul className="vex-mk__heat" aria-label="Markets by 24 hour volume">
          {cells.map((cell) => (
            <HeatTile key={`${cell.venue}:${cell.symbol}`} cell={cell} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** A tile's figures in one sentence, for screen readers and the tooltip. */
export function heatTileSentence(cell: HeatmapCellView): string {
  return `${cell.base}: ${priceText(cell.price)}, ${changeText(cell.changePct24h)}, ${volumeText(cell.quoteVolume24h)} in 24 hours (${heatShareText(cell)} of the volume shown), from ${marketWords(cell.venue, cell.symbol)}`;
}

function heatShareText(cell: HeatmapCellView): string {
  return `${(cell.weight * 100).toFixed(1)}%`;
}

function HeatTile({ cell }: { readonly cell: HeatmapCellView }): JSX.Element {
  const strength = Math.min(1, Math.abs(cell.changePct24h) / FULL_COLOUR_AT_PCT);
  const style = {
    "--vex-heat-share": String(cell.weight),
    "--vex-heat-strength": strength.toFixed(3),
  } as CSSProperties;
  const sentence = heatTileSentence(cell);
  // A tile is reached by Tab and read as one sentence (the hidden span); the
  // drawn figures are decoration for it. Focus and hover show the same words
  // in the kit tooltip.
  return (
    <Tooltip label={sentence} side="top" maxWidth={320}>
      <li
        className="vex-mk__tile"
        style={style}
        tabIndex={0}
        data-trade={changeDirection(cell.changePct24h)}
        data-testid="overview-heat-tile"
        data-base={cell.base}
      >
        <span className="sr-only" data-testid="overview-heat-tile-words">
          {sentence}
        </span>
        <span className="vex-mk__label" aria-hidden="true">
          {cell.base}
        </span>
        <span className="vex-num vex-mk__change" aria-hidden="true">
          {changeText(cell.changePct24h)}
        </span>
        <span className="vex-num vex-mk__sub" aria-hidden="true">
          {heatShareText(cell)}
        </span>
      </li>
    </Tooltip>
  );
}
