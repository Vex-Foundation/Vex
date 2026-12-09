/**
 * The Lookup tab: where one coin trades. Exchanges that list it and its DEX
 * pools with real liquidity, deepest first, one primary market with the
 * reason it was chosen, and every other token that uses the same symbol
 * named apart, never merged in. From `market.lookup`'s own handler in main.
 */

import { useState, type FormEvent, type JSX } from "react";
import type { LookupMarketView } from "@vex-lib/market-overview/result-schema.js";
import type { MarketLookupOutput } from "@shared/schemas/market-overview.js";
import { Input } from "../../../components/ui/input.js";
import { truncateAddress } from "../../../lib/format.js";
import { changeDirection, changeText, priceText, venueName, volumeText } from "./overview-format.js";
import { AskVexKey, lookupQuestion, tickerForPrompt } from "./AskVexKey.js";
import { VenueNotices } from "./VenueNotices.js";

export function LookupForm({
  initial,
  onSubmit,
}: {
  readonly initial: string;
  readonly onSubmit: (query: string) => void;
}): JSX.Element {
  const [text, setText] = useState(initial);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const query = text.trim();
    if (query.length > 0) onSubmit(query);
  };
  return (
    <form className="vex-mk__box vex-mk__lookup" onSubmit={submit} data-testid="overview-lookup-form">
      <label className="vex-mk__filter">
        <span className="vex-mk__sub">Coin</span>
        <Input
          aria-label="Coin to look up"
          value={text}
          maxLength={128}
          placeholder="A ticker, a name or a token address"
          onChange={(event) => setText(event.target.value)}
          className="h-10 min-w-0 flex-1 font-mono text-[13px]"
        />
      </label>
      <button type="submit" className="vex-mk__key" disabled={text.trim().length === 0}>
        Find markets
      </button>
    </form>
  );
}

export function LookupResult({ lookup }: { readonly lookup: MarketLookupOutput }): JSX.Element {
  if (lookup.markets.length === 0) {
    return (
      <>
        <VenueNotices venues={lookup.venues} />
        <p className="vex-mk__note" data-testid="overview-lookup-empty">
          {`No exchange here lists "${lookup.query}", and no pool with real liquidity was found.`}
        </p>
      </>
    );
  }
  return (
    <section aria-label="Where it trades" className="vex-mk__sec" data-testid="overview-lookup">
      <VenueNotices venues={lookup.venues} />
      {lookup.primary === null ? null : (
        <p className="vex-mk__lead" data-testid="overview-lookup-primary">
          {`Primary: ${marketName(lookup.primary.market)}, ${lookup.primary.reason}.`}
        </p>
      )}
      <div className="vex-mk__hrow">
        <h2 className="vex-mk__h">{lookup.symbol ?? lookup.query}</h2>
        <span className="vex-mk__count">
          {lookup.omittedMarkets > 0
            ? `${String(lookup.markets.length)} of ${String(lookup.markets.length + lookup.omittedMarkets)} markets`
            : `${String(lookup.markets.length)} markets`}
        </span>
      </div>
      <div className="vex-mk__table">
        <div className="vex-mk__row vex-mk__row--figs vex-mk__row--head" aria-hidden="true">
          <span>Market</span>
          <span className="vex-mk__r">Price</span>
          <span className="vex-mk__r">Depth</span>
          <span />
        </div>
        {lookup.markets.map((market) => (
          <MarketLine key={marketKey(market)} market={market} symbol={lookup.symbol} />
        ))}
      </div>
      {lookup.sameSymbolTokens.length === 0 ? null : (
        <p className="vex-mk__note" data-testid="overview-lookup-same-symbol">
          {`${String(lookup.sameSymbolTokens.length)} other ${lookup.sameSymbolTokens.length === 1 ? "token uses" : "tokens use"} this symbol and ${lookup.sameSymbolTokens.length === 1 ? "is" : "are"} not shown here: `}
          {lookup.sameSymbolTokens
            .slice(0, 3)
            .map((t) => `${t.name ?? "unnamed"} on ${t.chainId} (${truncateAddress(t.tokenAddress)})`)
            .join(", ")}
          {lookup.sameSymbolTokens.length > 3 ? ", and more" : ""}. Check the address before you trade.
        </p>
      )}
      {lookup.pools.status === "unavailable" ? (
        <p className="vex-mk__note" data-testid="overview-lookup-pools-down">
          The DEX pool search did not answer, so on-chain pools are not included.
        </p>
      ) : null}
    </section>
  );
}

export function marketKey(market: LookupMarketView): string {
  return market.type === "exchange" ? `${market.venue}:${market.symbol}` : `${market.chainId}:${market.pairAddress}`;
}

export function marketName(market: LookupMarketView): string {
  return market.type === "exchange"
    ? `${venueName(market.venue)} ${market.symbol}`
    : `${market.dexId} on ${market.chainId}, ${market.symbol ?? "?"}/${market.quoteSymbol ?? "?"}`;
}

/** The market as a drafted question may name it: plain tickers and an address only. */
function promptMarket(market: LookupMarketView): string {
  if (market.type === "exchange") {
    const symbol = tickerForPrompt(market.symbol);
    return symbol === null ? venueName(market.venue) : `${venueName(market.venue)} ${symbol}`;
  }
  const dex = tickerForPrompt(market.dexId) ?? "a DEX";
  const chain = tickerForPrompt(market.chainId) ?? "its chain";
  const pair = /^[A-Za-z0-9]{20,128}$/.test(market.pairAddress) ? ` (pool ${market.pairAddress})` : "";
  return `${dex} on ${chain}${pair}`;
}

function MarketLine({
  market,
  symbol,
}: {
  readonly market: LookupMarketView;
  readonly symbol: string | null;
}): JSX.Element {
  const price = market.type === "exchange" ? market.price : market.priceUsd;
  const sub =
    market.type === "exchange"
      ? `${market.kind === "perp" ? "Perpetual" : "Spot"} · ${market.quote}`
      : `Pool ${truncateAddress(market.pairAddress)}`;
  const depth =
    market.type === "exchange"
      ? `${volumeText(market.volume24hUsd)} 24h`
      : `${volumeText(market.liquidityUsd)} liquidity`;
  return (
    <div className="vex-mk__item" data-testid="overview-lookup-market" data-type={market.type}>
      <div className="vex-mk__row vex-mk__row--figs">
        <span className="vex-mk__name">
          <span className="vex-mk__label">{marketName(market)}</span>
          <span className="vex-mk__sub">{sub}</span>
        </span>
        <span className="vex-mk__r vex-mk__fig">
          <span className="vex-num vex-mk__price">{price === null ? "-" : priceText(price)}</span>
          {market.type === "exchange" ? (
            <span className="vex-num vex-mk__change" data-trade={changeDirection(market.changePct24h)}>
              {changeText(market.changePct24h)}
            </span>
          ) : null}
        </span>
        <span className="vex-mk__r vex-num">{depth}</span>
        <span className="vex-mk__keys">
          <AskVexKey message={lookupQuestion(symbol, promptMarket(market))} label={marketName(market)} />
        </span>
      </div>
    </div>
  );
}
