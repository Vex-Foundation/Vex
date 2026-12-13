/**
 * A followed row as the token modal and the row's price show it, from the
 * watchlist answer alone: nothing here reads or fetches.
 *
 * A row has its label (the ticker), its chain or Lighter environment, the
 * pool's DEX, its price (USD on a token, the quote asset on a Lighter market)
 * and the pool's 24 hour change when the pool can say it. It has no name, no
 * volume and no 24 hour high or low, so the modal leaves those out.
 */

import type { WatchlistItemDto } from "@shared/schemas/alerts.js";
import { lighterEnvironmentLabel } from "@shared/alerts-copy.js";
import { priceParts, SUBSCRIPT_BELOW, type PriceParts } from "../../../lib/price-subscript.js";
import type { TokenDetail } from "../tokenDetail/TokenDetailDialog.js";
import type { WatchTarget } from "../tokenDetail/useWatchToggle.js";
import { alertChainName, alertUnitWords, itemPriceText } from "./watchlist-format.js";

/**
 * The row's price: the engine's exact decimal as the page has always shown
 * it, and under 0.0001 the zero count as a subscript with the engine's
 * whole decimal kept for the title. No quote: the words for why.
 */
export function itemPriceParts(item: WatchlistItemDto): PriceParts {
  const exact = itemPriceText(item);
  const quote = item.quote;
  if (quote === null) return { text: exact, full: exact, subscript: false };
  const value = Number(quote.price);
  if (!Number.isFinite(value) || value === 0 || value >= SUBSCRIPT_BELOW) return { text: exact, full: exact, subscript: false };
  const tiny =
    quote.source === "dex" ? priceParts(value) : priceParts(value, { suffix: ` ${quote.quoteAsset}` });
  // The engine's own decimal, every digit of it, for the title.
  const full = quote.source === "dex" ? `$${quote.price}` : `${quote.price} ${quote.quoteAsset}`;
  return { text: tiny.text, full, subscript: true };
}

/** "uniswap on Base", "Lighter Core": where the row's price comes from. */
function priceSource(item: WatchlistItemDto): string | null {
  if (item.quote === null) return null;
  if (item.quote.source === "dex") return `${item.quote.dexId} on ${alertChainName(item.chain)}`;
  return `Lighter ${lighterEnvironmentLabel(item.chain)}`;
}

export function watchlistDetail(item: WatchlistItemDto, sub: string, pricedAt: string): TokenDetail {
  const price = itemPriceParts(item);
  const unit = alertUnitWords(item);
  const source = priceSource(item);
  const at = Date.parse(pricedAt);
  return {
    ticker: item.label,
    name: null,
    source: sub,
    price: item.quote === null ? null : price,
    changePct: item.quote?.change24hPct ?? null,
    volume24hUsd: null,
    share: null,
    venues: source === null ? [] : [{ name: source, figure: unit === null ? price.text : `${price.text} ${unit}` }],
    venuesNote: null,
    high24h: null,
    low24h: null,
    updatedAt: Number.isFinite(at) ? at : null,
  };
}

/** The followed row itself, for the modal's In watchlist and Remove. */
export function watchlistTarget(item: WatchlistItemDto): WatchTarget {
  if (item.assetKind === "token") return { kind: "dex", chain: item.chain, address: item.address, label: item.label };
  return { kind: "lighter", environment: item.chain === "rhc" ? "rhc" : "core", market: item.label };
}
