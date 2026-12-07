/**
 * The visible result of `market.heatmap`: the market's breadth and the most
 * traded markets the reply is about, under the act, because the act row is
 * collapsed and the figures the user asked for would otherwise sit behind a
 * disclosure.
 *
 * Read fail-closed with the shared contract (`market-card-shared.tsx`). The
 * figures are the tool's own; the card reads nothing itself. A chat card is
 * not a trading-colour surface (docs/design/R3-MINIMAL.md section 1.2), so
 * the heatmap is drawn here as a ledger: each market's share of the volume
 * shown and its change as ink with its sign. The coloured tiles are the
 * Market overview page's. At most twelve rows; the rest are counted.
 */

import type { JSX } from "react";
import { marketHeatmapOutputSchema, type MarketHeatmapOutput } from "@shared/schemas/market-overview.js";
import type { ToolCallActView } from "../transcriptRowModel/act-ledger.js";
import { changeText, marketWords, venueName, volumeText } from "../marketOverview/overview-format.js";
import { CardVenueLine, cardClock, readMarketAct } from "./market-card-shared.js";

const SHOWN = 12;

/** The heatmap this act returned, or `null` for any other act. */
export function readMarketHeatmapResult(act: ToolCallActView): MarketHeatmapOutput | null {
  return readMarketAct(act, "market.heatmap", marketHeatmapOutputSchema);
}

function breadthLine(result: MarketHeatmapOutput): string {
  const { breadth } = result;
  const weighted =
    breadth.volumeWeightedChangePct === null ? "" : `, volume-weighted ${changeText(breadth.volumeWeightedChangePct)}`;
  return `${String(breadth.up)} up, ${String(breadth.down)} down, ${String(breadth.flat)} flat${weighted}, ${volumeText(breadth.totalQuoteVolume24h)} traded`;
}

export function MarketHeatmapResult({ result }: { readonly result: MarketHeatmapOutput }): JSX.Element {
  const where = result.scope === "merged" ? "Across exchanges, merged by asset" : venueName(result.scope);
  const shown = result.cells.slice(0, SHOWN);
  const more = result.cells.length - shown.length;
  return (
    <div data-vex-area="market-heatmap-result" className="mb-4 mt-1 border border-rule bg-surface-base px-[18px] py-4">
      <b className="text-[16px] font-medium leading-6 text-ink-primary">
        {`${where} · most traded${result.includeStocks ? ", stocks included" : ""}`}
      </b>
      <p data-vex-area="market-heatmap-breadth" className="mt-2 font-mono text-[13px] text-ink-secondary vex-num">
        {breadthLine(result)}
      </p>
      {shown.length === 0 ? (
        <p className="mt-3 text-[13px] text-ink-tertiary">None passed the filters.</p>
      ) : (
        <ol className="m-0 mt-3 grid list-none grid-cols-1 gap-x-8 p-0 sm:grid-cols-2">
          {shown.map((cell) => (
            <li
              key={`${cell.venue}:${cell.symbol}`}
              data-vex-area="market-heat-cell"
              className="flex items-baseline justify-between gap-3 border-b border-rule-quiet py-1"
              title={`${marketWords(cell.venue, cell.symbol)}, ${volumeText(cell.quoteVolume24h)} in 24 hours`}
            >
              <span className="min-w-0 truncate text-[13px] text-ink-primary">{cell.base}</span>
              <span className="flex shrink-0 items-baseline gap-3">
                <span className="font-mono text-[13px] text-ink-tertiary vex-num">{`${(cell.weight * 100).toFixed(1)}% of volume`}</span>
                <span className="w-[72px] text-right font-mono text-[13px] text-ink-primary vex-num">{changeText(cell.changePct24h)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
      {more > 0 ? (
        <p className="mt-2 text-[12px] text-ink-tertiary">{`${String(more)} more in the reply's data; the Market overview page draws them all.`}</p>
      ) : null}
      <CardVenueLine venues={result.venues} />
      <p className="mt-3 text-[12px] leading-[1.45] text-ink-tertiary">
        {`Read at ${cardClock(result.observedAt)}. Each venue's own rolling 24 hours; pairs under ${volumeText(result.minVolume24h)} of volume are left out.`}
      </p>
    </div>
  );
}
