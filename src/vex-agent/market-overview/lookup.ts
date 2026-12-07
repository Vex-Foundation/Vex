/**
 * Where a coin trades: exchange markets and DEX pools for a ticker, a name or
 * a token address.
 *
 * Two sources, both read-only and keyless:
 *
 *  - the venue rows the overview already reads (`src/tools/cex-public/`),
 *    through the same 60 second cache, so a lookup after a movers read costs
 *    no exchange request at all;
 *  - DexScreener's pair search (`src/tools/dexscreener/endpoints/search.ts`),
 *    with a liquidity floor so a dust pool never reads as a market.
 *
 * The answer holds at most 8 markets, deepest first by 24 hour volume, and
 * one primary market with the reason it was chosen. Exchanges list a coin by
 * symbol only, so an exchange match is a SYMBOL match, and the answer says
 * so. DEX pools carry a token address, so tokens that share the symbol on
 * other chains or contracts are flagged instead of merged.
 *
 * Every venue that was asked is named in `venues`, with its reason when it
 * did not answer, so a missing Binance never reads as "Binance does not list
 * it".
 */

import type {
  AssetClass,
  MarketKind,
  MarketVenue,
  TickerRow,
  UnavailableReason,
} from "../../lib/market-overview/ticker.js";
import { LOOKUP_MAX_MARKETS } from "../../lib/market-overview/result-schema.js";
import type { VenuesSnapshot } from "../../tools/cex-public/venues.js";
import { searchPairs } from "../../tools/dexscreener/endpoints/search.js";
import { readSearchPairs } from "../../tools/dexscreener/price-read.js";
import { boundIssuerText, sanitizeIssuerText } from "../../tools/dexscreener/sanitize.js";
import { projectPairRow } from "../../tools/dexscreener/screen-core/project.js";
import type { DexScreenerTransport } from "../../tools/dexscreener/transport.js";
import type { DexPair } from "../../tools/dexscreener/types.js";

export { LOOKUP_MAX_MARKETS };
export const DEFAULT_POOL_LIQUIDITY_FLOOR_USD = 50_000;
const SYMBOL_MAX_CHARS = 32;
const NAME_MAX_CHARS = 96;
const POOL_SEARCH_TIMEOUT_MS = 15_000;

/** One DEX pool, already reduced to what a lookup needs. */
export interface LookupPool {
  readonly chainId: string;
  readonly dexId: string;
  readonly pairAddress: string;
  readonly tokenAddress: string;
  readonly symbol: string | null;
  readonly name: string | null;
  readonly quoteSymbol: string | null;
  readonly priceUsd: number | null;
  readonly liquidityUsd: number | null;
  readonly volume24hUsd: number | null;
}

export type PoolSearchAnswer =
  | { readonly status: "ok"; readonly pools: readonly LookupPool[]; readonly providerCapped: boolean }
  | { readonly status: "unavailable"; readonly detail: string };

export interface ExchangeMarket {
  readonly type: "exchange";
  readonly venue: MarketVenue;
  readonly kind: MarketKind;
  readonly symbol: string;
  readonly base: string;
  readonly quote: string;
  readonly assetClass: AssetClass;
  /** Price of one unit of the asset. */
  readonly price: number;
  readonly changePct24h: number;
  readonly volume24hUsd: number;
  readonly observedAt: number;
}

export interface PoolMarket {
  readonly type: "pool";
  readonly chainId: string;
  readonly dexId: string;
  readonly pairAddress: string;
  readonly tokenAddress: string;
  readonly symbol: string | null;
  readonly name: string | null;
  readonly quoteSymbol: string | null;
  readonly priceUsd: number | null;
  readonly liquidityUsd: number;
  readonly volume24hUsd: number | null;
}

export type LookupMarket = ExchangeMarket | PoolMarket;

export interface SameSymbolToken {
  readonly chainId: string;
  readonly tokenAddress: string;
  readonly name: string | null;
  readonly liquidityUsd: number;
}

export interface LookupVenueStatus {
  readonly venue: MarketVenue;
  readonly status: "ok" | "unavailable";
  readonly reason?: UnavailableReason;
}

export interface LookupResult {
  readonly query: string;
  readonly queryKind: "address" | "text";
  /** The symbol the lookup settled on, or null when nothing matched. */
  readonly symbol: string | null;
  /**
   * Exchange markets are always matched by SYMBOL, the only identity an
   * exchange ticker carries; pools are matched by token address on an
   * address query and by symbol otherwise.
   */
  readonly exchangeMatch: "symbol";
  readonly markets: readonly LookupMarket[];
  /** Markets found beyond the 8 shown. */
  readonly omittedMarkets: number;
  readonly primary: { readonly market: LookupMarket; readonly reason: string } | null;
  readonly sameSymbolTokens: readonly SameSymbolToken[];
  readonly venues: readonly LookupVenueStatus[];
  readonly pools:
    | { readonly status: "ok"; readonly providerCapped: boolean; readonly belowLiquidityFloor: number }
    | { readonly status: "unavailable"; readonly detail: string };
}

export interface LookupDeps {
  readonly readVenues: () => Promise<VenuesSnapshot>;
  readonly searchPools: (query: string) => Promise<PoolSearchAnswer>;
}

export interface LookupOptions {
  readonly minPoolLiquidityUsd?: number;
}

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function isAddressQuery(query: string): boolean {
  return EVM_ADDRESS.test(query) || BASE58_ADDRESS.test(query);
}

function sameAddress(a: string, b: string): boolean {
  return EVM_ADDRESS.test(a) ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function normaliseSymbol(value: string): string {
  return value.trim().replace(/^\$/, "").toUpperCase();
}

function exchangeMarketOf(row: TickerRow): ExchangeMarket {
  return {
    type: "exchange",
    venue: row.venue,
    kind: row.kind,
    symbol: row.symbol,
    base: row.base,
    quote: row.quote,
    assetClass: row.assetClass,
    price: row.last / row.unitMultiplier,
    changePct24h: row.changePct24h,
    volume24hUsd: row.quoteVolume24h,
    observedAt: row.observedAt,
  };
}

function poolMarketOf(pool: LookupPool & { readonly liquidityUsd: number }): PoolMarket {
  return { type: "pool", ...pool };
}

function volumeOf(market: LookupMarket): number {
  return market.volume24hUsd ?? 0;
}

function settleSymbol(
  query: string,
  queryKind: "address" | "text",
  rows: readonly TickerRow[],
  pools: readonly LookupPool[],
): string | null {
  if (queryKind === "address") {
    const own = pools
      .filter((p) => sameAddress(p.tokenAddress, query) && p.symbol !== null)
      .sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))[0];
    return own?.symbol === null || own === undefined ? null : normaliseSymbol(own.symbol);
  }
  const asSymbol = normaliseSymbol(query);
  if (rows.some((r) => r.base.toUpperCase() === asSymbol)) return asSymbol;
  if (pools.some((p) => p.symbol !== null && normaliseSymbol(p.symbol) === asSymbol)) return asSymbol;
  const byName = pools
    .filter((p) => p.name !== null && p.name.trim().toLowerCase() === query.trim().toLowerCase() && p.symbol !== null)
    .sort((a, b) => (b.liquidityUsd ?? 0) - (a.liquidityUsd ?? 0))[0];
  return byName?.symbol === null || byName === undefined ? null : normaliseSymbol(byName.symbol);
}

export async function lookupMarkets(
  rawQuery: string,
  deps: LookupDeps,
  options: LookupOptions = {},
): Promise<LookupResult> {
  const query = rawQuery.trim();
  const queryKind = isAddressQuery(query) ? "address" : "text";
  const floor = options.minPoolLiquidityUsd ?? DEFAULT_POOL_LIQUIDITY_FLOOR_USD;

  const [snapshot, poolAnswer] = await Promise.all([deps.readVenues(), deps.searchPools(query)]);
  const rows = snapshot.answers.flatMap((a) => (a.status === "ok" ? a.rows : []));
  const pools = poolAnswer.status === "ok" ? poolAnswer.pools : [];
  const symbol = settleSymbol(query, queryKind, rows, pools);

  const exchangeMarkets: ExchangeMarket[] =
    symbol === null ? [] : rows.filter((r) => r.base.toUpperCase() === symbol).map(exchangeMarketOf);

  const matchingPools = pools.filter((p) =>
    queryKind === "address"
      ? sameAddress(p.tokenAddress, query)
      : symbol !== null && p.symbol !== null && normaliseSymbol(p.symbol) === symbol,
  );
  const deepPools = matchingPools.filter(
    (p): p is LookupPool & { liquidityUsd: number } => p.liquidityUsd !== null && p.liquidityUsd >= floor,
  );

  // The token this lookup is about, among same-symbol pools: the queried
  // address, or the token with the most pooled liquidity.
  const liquidityByToken = new Map<string, SameSymbolToken>();
  const symbolPools = symbol === null
    ? []
    : pools.filter((p) => p.symbol !== null && normaliseSymbol(p.symbol) === symbol);
  for (const p of symbolPools) {
    const key = `${p.chainId}:${EVM_ADDRESS.test(p.tokenAddress) ? p.tokenAddress.toLowerCase() : p.tokenAddress}`;
    const previous = liquidityByToken.get(key);
    liquidityByToken.set(key, {
      chainId: p.chainId,
      tokenAddress: p.tokenAddress,
      name: p.name,
      liquidityUsd: (previous?.liquidityUsd ?? 0) + (p.liquidityUsd ?? 0),
    });
  }
  const tokens = [...liquidityByToken.values()].sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  const mainToken =
    queryKind === "address"
      ? tokens.find((t) => sameAddress(t.tokenAddress, query))
      : tokens[0];
  const sameSymbolTokens = tokens.filter((t) => t !== mainToken);

  const poolMarkets = deepPools
    .filter((p) =>
      queryKind === "address" || mainToken === undefined
        ? true
        : p.chainId === mainToken.chainId && sameAddress(p.tokenAddress, mainToken.tokenAddress),
    )
    .map(poolMarketOf);

  const all: LookupMarket[] = [...exchangeMarkets, ...poolMarkets].sort(
    (a, b) => volumeOf(b) - volumeOf(a),
  );
  const markets = all.slice(0, LOOKUP_MAX_MARKETS);

  const coinMarkets = exchangeMarkets
    .filter((m) => m.assetClass !== "stock" && m.assetClass !== "rwa")
    .sort((a, b) => b.volume24hUsd - a.volume24hUsd);
  const deepestPool = [...poolMarkets].sort((a, b) => b.liquidityUsd - a.liquidityUsd)[0];
  let primary: LookupResult["primary"] = null;
  if (coinMarkets[0] !== undefined) {
    primary = {
      market: coinMarkets[0],
      reason: `the most 24 hour volume of the exchange markets found (${coinMarkets[0].venue} ${coinMarkets[0].symbol})`,
    };
  } else if (deepestPool !== undefined) {
    primary = {
      market: deepestPool,
      reason: `no exchange lists it by this symbol; the DEX pool with the most liquidity (${deepestPool.dexId} on ${deepestPool.chainId})`,
    };
  } else if (exchangeMarkets[0] !== undefined) {
    const top = [...exchangeMarkets].sort((a, b) => b.volume24hUsd - a.volume24hUsd)[0];
    if (top !== undefined) {
      primary = {
        market: top,
        reason: `only stock or real-world contracts list this symbol; the one with the most 24 hour volume (${top.venue} ${top.symbol})`,
      };
    }
  }

  return {
    query,
    queryKind,
    symbol,
    exchangeMatch: "symbol",
    markets,
    omittedMarkets: all.length - markets.length,
    primary,
    sameSymbolTokens,
    venues: snapshot.answers.map((a) =>
      a.status === "ok" ? { venue: a.venue, status: "ok" } : { venue: a.venue, status: "unavailable", reason: a.reason },
    ),
    pools:
      poolAnswer.status === "ok"
        ? {
            status: "ok",
            providerCapped: poolAnswer.providerCapped,
            belowLiquidityFloor: matchingPools.length - deepPools.length,
          }
        : { status: "unavailable", detail: poolAnswer.detail },
  };
}

function issuerText(raw: string | null, maxChars: number): string | null {
  if (raw === null) return null;
  const clean = sanitizeIssuerText(raw).value.trim();
  return clean.length === 0 ? null : boundIssuerText(clean, maxChars).value;
}

function finiteOrNull(value: string | number | null): number | null {
  if (value === null) return null;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** The public JSON search answers one window of about 30 pairs, no more. */
const PUBLIC_SEARCH_WINDOW = 30;

function poolFromPublicPair(pair: DexPair): LookupPool {
  return {
    chainId: pair.chainId,
    dexId: pair.dexId,
    pairAddress: pair.pairAddress,
    tokenAddress: pair.baseToken.address,
    symbol: issuerText(pair.baseToken.symbol, SYMBOL_MAX_CHARS),
    name: issuerText(pair.baseToken.name, NAME_MAX_CHARS),
    quoteSymbol: issuerText(pair.quoteToken.symbol, SYMBOL_MAX_CHARS),
    priceUsd: finiteOrNull(pair.priceUsd),
    liquidityUsd: finiteOrNull(pair.liquidity?.usd ?? null),
    volume24hUsd: finiteOrNull(pair.volume["h24"] ?? null),
  };
}

/**
 * DexScreener pair search as lookup pools, issuer text cleaned of invisible
 * characters and bounded. It never throws; a refused or failed search is
 * `unavailable`.
 *
 * Two sources, as in the Watchlist's token search (`alerts/token-search.ts`):
 * the site search needs the site bridge, which only the desktop app's main
 * process mounts, so when it cannot answer the public JSON search
 * (`api.dexscreener.com/latest/dex/search`) answers instead. Both are one
 * unscoped request with a window of about 30 pairs.
 */
export async function searchPoolsWithDexScreener(
  query: string,
  transport: DexScreenerTransport,
  signal?: AbortSignal,
  publicSearch: typeof readSearchPairs = readSearchPairs,
): Promise<PoolSearchAnswer> {
  const siteAnswer = await searchPoolsOnSite(query, transport, signal);
  if (siteAnswer.status === "ok") return siteAnswer;
  try {
    const result = await publicSearch(query, {
      timeoutMs: POOL_SEARCH_TIMEOUT_MS,
      ...(signal === undefined ? {} : { signal }),
    });
    return {
      status: "ok",
      pools: result.pairs.map(poolFromPublicPair),
      providerCapped: result.pairs.length >= PUBLIC_SEARCH_WINDOW,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message.slice(0, 160) : "the pool search failed";
    return { status: "unavailable", detail: `site search: ${siteAnswer.detail}; public search: ${detail}`.slice(0, 300) };
  }
}

async function searchPoolsOnSite(
  query: string,
  transport: DexScreenerTransport,
  signal?: AbortSignal,
): Promise<PoolSearchAnswer> {
  try {
    const result = await searchPairs({
      query,
      transport,
      timeoutMs: POOL_SEARCH_TIMEOUT_MS,
      ...(signal === undefined ? {} : { signal }),
    });
    const nowMs = Date.now();
    const pools: LookupPool[] = [];
    for (const raw of result.rows) {
      try {
        const row = projectPairRow(raw, { window: "h24", nowMs });
        pools.push({
          chainId: row.chainId,
          dexId: row.dexId,
          pairAddress: row.pairAddress,
          tokenAddress: row.baseToken.address,
          symbol: issuerText(row.baseToken.symbol, SYMBOL_MAX_CHARS),
          name: issuerText(row.baseToken.name, NAME_MAX_CHARS),
          quoteSymbol: issuerText(row.quoteToken.symbol, SYMBOL_MAX_CHARS),
          priceUsd: finiteOrNull(row.priceUsd),
          liquidityUsd: finiteOrNull(row.liquidityUsd),
          volume24hUsd: finiteOrNull(row.volumeUsd),
        });
      } catch {
        // A row without chain, dex or pair address is not a pool to list.
      }
    }
    return { status: "ok", pools, providerCapped: result.providerCapped };
  } catch (err) {
    const detail = err instanceof Error ? err.message.slice(0, 160) : "the pool search failed";
    return { status: "unavailable", detail };
  }
}
