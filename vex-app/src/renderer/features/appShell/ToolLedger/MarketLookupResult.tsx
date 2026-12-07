/**
 * The visible result of `market.lookup`: where one coin trades, under the
 * act, because the act row is collapsed and the answer the user asked for
 * would otherwise sit behind a disclosure.
 *
 * Read fail-closed with the shared contract (`market-card-shared.tsx`). The
 * figures are the tool's own; the card reads nothing itself. The primary
 * market and its reason come first, then every market found, deepest first.
 * Other tokens that use the same symbol are named apart with their address,
 * never merged in, and the card says to check the address before trading. A
 * chat card is not a trading-colour surface (docs/design/R3-MINIMAL.md
 * section 1.2): the change is ink with its sign.
 */

import type { JSX } from "react";
import type { LookupMarketView } from "@vex-lib/market-overview/result-schema.js";
import { marketLookupOutputSchema, type MarketLookupOutput } from "@shared/schemas/market-overview.js";
import { truncateAddress } from "../../../lib/format.js";
import type { ToolCallActView } from "../transcriptRowModel/act-ledger.js";
import { marketKey, marketName } from "../marketOverview/LookupTab.js";
import { changeText, priceText, volumeText } from "../marketOverview/overview-format.js";
import { CardVenueLine, readMarketAct } from "./market-card-shared.js";

/** The lookup this act returned, or `null` for any other act. */
export function readMarketLookupResult(act: ToolCallActView): MarketLookupOutput | null {
  return readMarketAct(act, "market.lookup", marketLookupOutputSchema);
}

function detailOf(market: LookupMarketView): string {
  if (market.type === "exchange") {
    return `${market.kind === "perp" ? "perpetual" : "spot"}, ${volumeText(market.volume24hUsd)} in 24 hours`;
  }
  return `pool ${truncateAddress(market.pairAddress)}, ${volumeText(market.liquidityUsd)} liquidity`;
}

export function MarketLookupResult({ result }: { readonly result: MarketLookupOutput }): JSX.Element {
  const others = result.sameSymbolTokens;
  return (
    <div data-vex-area="market-lookup-result" className="mb-4 mt-1 border border-rule bg-surface-base px-[18px] py-4">
      <b className="text-[16px] font-medium leading-6 text-ink-primary">{`Where ${result.symbol ?? result.query} trades`}</b>
      {result.primary === null ? null : (
        <p data-vex-area="market-lookup-primary" className="mt-2 text-[13px] leading-[1.45] text-ink-secondary">
          {`Primary: ${marketName(result.primary.market)}, ${result.primary.reason}.`}
        </p>
      )}
      {result.markets.length === 0 ? (
        <p className="mt-3 text-[13px] text-ink-tertiary">No exchange here lists it, and no pool with real liquidity was found.</p>
      ) : (
        <ol className="m-0 mt-3 list-none p-0">
          {result.markets.map((market) => {
            const price = market.type === "exchange" ? market.price : market.priceUsd;
            return (
              <li
                key={marketKey(market)}
                data-vex-area="market-lookup-market"
                data-type={market.type}
                className="flex items-baseline justify-between gap-3 border-b border-rule-quiet py-1"
              >
                <span className="min-w-0 truncate text-[13px] text-ink-primary">
                  {marketName(market)}
                  <span className="ml-2 text-[12px] text-ink-tertiary">{detailOf(market)}</span>
                </span>
                <span className="flex shrink-0 items-baseline gap-3">
                  <span className="font-mono text-[13px] text-ink-secondary vex-num">{price === null ? "-" : priceText(price)}</span>
                  <span className="w-[72px] text-right font-mono text-[13px] text-ink-primary vex-num">
                    {market.type === "exchange" ? changeText(market.changePct24h) : ""}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {result.omittedMarkets > 0 ? (
        <p className="mt-2 text-[12px] text-ink-tertiary">{`${String(result.omittedMarkets)} more markets were found and left out.`}</p>
      ) : null}
      {others.length === 0 ? null : (
        <p data-vex-area="market-lookup-same-symbol" className="mt-3 text-[12px] leading-[1.45] text-ink-secondary">
          {`${String(others.length)} other ${others.length === 1 ? "token uses" : "tokens use"} this symbol and ${others.length === 1 ? "is" : "are"} not shown: `}
          {others
            .slice(0, 3)
            .map((t) => `${t.name ?? "unnamed"} on ${t.chainId} (${truncateAddress(t.tokenAddress)})`)
            .join(", ")}
          {others.length > 3 ? ", and more" : ""}. Check the address before you trade.
        </p>
      )}
      <CardVenueLine venues={result.venues} />
      {result.pools.status === "unavailable" ? (
        <p data-vex-area="market-lookup-pools-down" className="mt-1 text-[12px] leading-[1.45] text-ink-secondary">
          The DEX pool search did not answer, so on-chain pools are not included.
        </p>
      ) : null}
    </div>
  );
}
