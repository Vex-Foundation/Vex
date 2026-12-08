/**
 * The visible result of `market.topMovers`: the gainers and losers the reply
 * is about, under the act, because the act row is collapsed and the list the
 * user asked for would otherwise sit behind a disclosure.
 *
 * Read fail-closed with the shared contract (`market-card-shared.tsx`). The
 * figures are the tool's own; the card reads nothing itself. In H3's faces,
 * as the analysis card: words in the sans, figures in the mono, and the change
 * as ink with its sign, because a chat card is not a trading-colour surface
 * (docs/design/R3-MINIMAL.md section 1.2). Each venue that did not answer is
 * named, so the list never reads as covering it.
 */

import type { JSX } from "react";
import type { MoverRow } from "@vex-lib/market-overview/result-schema.js";
import { marketMoversOutputSchema, type MarketMoversOutput } from "@shared/schemas/market-overview.js";
import type { ToolCallActView } from "../transcriptRowModel/act-ledger.js";
import { changeText, marketWords, priceText, venueName, volumeText } from "../marketOverview/overview-format.js";
import { CardVenueLine, cardClock, readMarketAct } from "./market-card-shared.js";

/** The movers this act returned, or `null` for any other act. */
export function readMarketMoversResult(act: ToolCallActView): MarketMoversOutput | null {
  return readMarketAct(act, "market.topMovers", marketMoversOutputSchema);
}

function scopeLine(result: MarketMoversOutput): string {
  const where = result.scope === "merged" ? "Across exchanges, merged by asset" : venueName(result.scope);
  return `${where} · 24h movers${result.includeStocks ? ", stocks included" : ""}`;
}

export function MarketMoversResult({ result }: { readonly result: MarketMoversOutput }): JSX.Element {
  return (
    <div data-vex-area="market-movers-result" className="mb-4 mt-1 border border-rule bg-surface-base px-[18px] py-4">
      <b className="text-[16px] font-medium leading-6 text-ink-primary">{scopeLine(result)}</b>
      <div className="mt-3 grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
        <MoverColumn title="Gainers" rows={result.gainers} />
        <MoverColumn title="Losers" rows={result.losers} />
      </div>
      <CardVenueLine venues={result.venues} />
      <p className="mt-3 text-[12px] leading-[1.45] text-ink-tertiary">
        {`Read at ${cardClock(result.observedAt)}. Each venue's own rolling 24 hours; pairs under ${volumeText(result.minVolume24h)} of volume are left out.`}
      </p>
    </div>
  );
}

function MoverColumn({ title, rows }: { readonly title: string; readonly rows: readonly MoverRow[] }): JSX.Element {
  return (
    <section aria-label={title}>
      <h3 className="m-0 text-[12px] font-medium uppercase tracking-[0.04em] text-ink-secondary">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-1 text-[13px] text-ink-tertiary">None passed the filters.</p>
      ) : (
        <ol className="m-0 mt-1 list-none p-0">
          {rows.map((row) => (
            <li
              key={`${row.venue}:${row.symbol}`}
              data-vex-area="market-mover"
              className="flex items-baseline justify-between gap-3 border-b border-rule-quiet py-1"
              title={`${marketWords(row.venue, row.symbol)}, ${volumeText(row.quoteVolume24h)} in 24 hours`}
            >
              <span className="min-w-0 truncate text-[13px] text-ink-primary">
                {row.base}
                <span className="ml-2 text-[12px] text-ink-tertiary">{venueName(row.venue)}</span>
              </span>
              <span className="flex shrink-0 items-baseline gap-3">
                <span className="font-mono text-[13px] text-ink-secondary vex-num">{priceText(row.price)}</span>
                <span className="w-[72px] text-right font-mono text-[13px] text-ink-primary vex-num">{changeText(row.changePct24h)}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
