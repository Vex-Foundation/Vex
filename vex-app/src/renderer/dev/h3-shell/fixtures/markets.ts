/**
 * MARKETS FIXTURES - the watchlist the Markets page reads (`alerts.getWatchlist`)
 * for the install the other states stand in: three followed Base tokens, one
 * up, one down and one the pool cannot price yet, one armed alert set from
 * chat and one that fired this morning. WETH's price is the swap chat's ETH
 * price; the rest are invented and consistent with each other.
 *
 * Below it, the Market overview page's movers and heatmap reads, with a
 * variant whose refresh fails (`marketOverviewAnswers`).
 */

import type { Result } from "@shared/ipc/result.js";
import type { AcknowledgeFiredInput, PriceAlertDto, WatchlistSnapshotDto } from "@shared/schemas/alerts.js";
import type { FollowedWalletsSnapshotDto } from "@shared/schemas/followed-wallets.js";
import type { MarketHeatmapOutput, MarketMoversOutput } from "@shared/schemas/market-overview.js";
import type { AbortableInvocation } from "@shared/types/bridge/common.js";
import type { HeatmapCellView, MoverRow } from "@vex-lib/market-overview/result-schema.js";
import { ok, type BridgeAnswers } from "../bridge.js";
import { H3_NOW, HOUR, isoAt, MINUTE } from "../clock.js";
import { fixture, H3_HARNESS_MARK } from "../mark.js";

const WETH = "0x4200000000000000000000000000000000000006";
const BRETT = "0x532f27101965dd16442e59d40670faf5ebb142e4";
const DEGEN = "0x4ed4e862860bed51a9570b96d89af5e1b0efefed";

function alert(over: Partial<PriceAlertDto>): PriceAlertDto {
  return {
    id: "6f1c2a4e-8b3d-4c5e-9f10-1a2b3c4d5e6f",
    assetKind: "token",
    chain: "base",
    address: WETH,
    assetKey: `base:${WETH}`,
    label: "WETH",
    quoteAsset: null,
    bundleSize: null,
    condition: "above",
    value: "3800",
    referencePrice: "3500.25",
    triggerPrice: "3800",
    direction: "above",
    note: null,
    origin: "chat",
    sessionId: null,
    status: "active",
    triggeredAt: null,
    triggeredPrice: null,
    acknowledgedAt: null,
    createdAt: isoAt(-26 * HOUR),
    ...over,
  };
}

const WATCHLIST: WatchlistSnapshotDto = fixture("watchlist", {
  items: [
    {
      assetKey: `base:${WETH}`,
      assetKind: "token",
      chain: "base",
      address: WETH,
      label: "WETH",
      quoteAsset: null,
      bundleSize: null,
      createdAt: isoAt(-30 * HOUR),
      quote: { source: "dex", price: "3500.25", quoteAsset: "USD", priceKind: "dex", priceUsd: "3500.25", change24hPct: -1.25, pairAddress: "0xpool-weth", dexId: "uniswap" },
      priceStatus: "priced",
    },
    {
      assetKey: `base:${BRETT}`,
      assetKind: "token",
      chain: "base",
      address: BRETT,
      label: "BRETT",
      quoteAsset: null,
      bundleSize: null,
      createdAt: isoAt(-20 * HOUR),
      quote: { source: "dex", price: "0.004663", quoteAsset: "USD", priceKind: "dex", priceUsd: "0.004663", change24hPct: 4.82, pairAddress: "0xpool-brett", dexId: "aerodrome" },
      priceStatus: "priced",
    },
    {
      assetKey: `base:${DEGEN}`,
      assetKind: "token",
      chain: "base",
      address: DEGEN,
      label: "DEGEN",
      quoteAsset: null,
      bundleSize: null,
      createdAt: isoAt(-3 * MINUTE),
      quote: null,
      priceStatus: "no_price",
    },
  ],
  activeAlerts: [alert({})],
  firedAlerts: [
    alert({
      id: "7a2d3b5f-9c4e-4d6f-8a21-2b3c4d5e6f70",
      address: BRETT,
      assetKey: `base:${BRETT}`,
      label: "BRETT",
      condition: "rises_pct",
      value: "4",
      referencePrice: "0.004448",
      triggerPrice: "0.004626",
      origin: "app",
      status: "triggered",
      triggeredAt: isoAt(-5 * HOUR),
      triggeredPrice: "0.004631",
    }),
  ],
  limits: { watchlist: 50, activeAlerts: 20 },
  pricedAt: isoAt(-20_000),
});

/**
 * The Watchlist acknowledges the fired alert itself while it is open (it
 * raises no toast there, section 5.1), so the harness answers that write too.
 */
export function marketsAnswers(): BridgeAnswers {
  return {
    alerts: {
      getWatchlist: () => ok(WATCHLIST),
      acknowledgeFired: (input: AcknowledgeFiredInput) =>
        ok({ ok: true as const, acknowledged: input.alertIds.length, cleared: input.clear ? input.alertIds.length : 0 }),
    },
  };
}

/**
 * THE CALM WATCHLIST (owner decision 2026-12-13): two followed tokens, WETH
 * with its armed alert and BRETT without one, and nothing fired; the same
 * with no tokens at all; and one followed wallet that saw activity.
 */
const TWO_TOKENS: WatchlistSnapshotDto = fixture("watchlist.two", {
  ...WATCHLIST,
  items: WATCHLIST.items.slice(0, 2),
  firedAlerts: [],
  limits: { watchlist: 30, activeAlerts: 20 },
});

const NO_TOKENS: WatchlistSnapshotDto = fixture("watchlist.empty", {
  ...WATCHLIST,
  items: [],
  activeAlerts: [],
  firedAlerts: [],
  limits: { watchlist: 30, activeAlerts: 20 },
});

const VITALIK = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";
const WALLET_ID = "3b0f6c1e-2a4d-4e5f-8a9b-0c1d2e3f4a5b";
const SEEN_TX = "0x9f2c4a1b7e3d5f6a8b0c2d4e6f8a1b3c5d7e9f0a2b4c6d8e0f1a3b5c7d9e1f2a";

const ONE_WALLET: FollowedWalletsSnapshotDto = fixture("followed-wallets.one", {
  wallets: [
    {
      id: WALLET_ID,
      chain: "base",
      chainId: 8453,
      address: VITALIK,
      label: "vitalik.eth",
      cursor: SEEN_TX,
      checkedAt: isoAt(-3 * MINUTE),
      readStatus: "ok",
      readReason: null,
      origin: "app",
      sessionId: null,
      createdAt: isoAt(-30 * HOUR),
      latestActivity: {
        id: "4c1a7d2e-5b3f-4a6c-9d8e-1f2a3b4c5d6e",
        walletId: WALLET_ID,
        chain: "base",
        chainId: 8453,
        address: VITALIK,
        label: "vitalik.eth",
        latest: SEEN_TX,
        count: 2,
        capped: false,
        direction: "received",
        detectedAt: isoAt(-2 * HOUR),
        acknowledgedAt: null,
      },
    },
  ],
  chains: {
    available: [
      { chain: "base", chainId: 8453, name: "Base", family: "evm", source: "blockscout" },
      { chain: "solana", chainId: null, name: "Solana", family: "solana", source: "solana_rpc" },
    ],
    unavailable: [
      { chain: "bsc", chainId: 56, name: "BNB Chain", reason: "no_keyless_source", message: "Vex has no free transaction source for BNB Chain." },
    ],
  },
  limits: { wallets: 10, labelChars: 40 },
  unacknowledged: [],
});

/** The calm Watchlist's reads: two tokens or none, and one followed wallet or none. */
export function watchlistAnswers({
  tokens,
  wallet,
}: {
  readonly tokens: "two" | "none";
  readonly wallet: boolean;
}): BridgeAnswers {
  return {
    alerts: {
      getWatchlist: () => ok(tokens === "two" ? TWO_TOKENS : NO_TOKENS),
      acknowledgeFired: (input: AcknowledgeFiredInput) =>
        ok({ ok: true as const, acknowledged: input.alertIds.length, cleared: input.clear ? input.alertIds.length : 0 }),
    },
    ...(wallet ? { followedWallets: { list: () => ok(ONE_WALLET) } } : {}),
  };
}

/**
 * MARKET OVERVIEW - the movers and heatmap reads (`market.readOverviewMovers`,
 * `market.readOverviewHeatmap`) as main's handlers answer them, merged over
 * every venue with Stocks off: six gainers, five losers and twelve heatmap
 * tiles, every venue answering, read 20 seconds before `H3_NOW`. The prices
 * are the swap chat's ETH and plausible, invented figures for the rest.
 */

type OverviewVenue = MoverRow["venue"];

const OVERVIEW_AT = H3_NOW - 20_000;

const ALL_VENUES: readonly OverviewVenue[] = [
  "binance-spot",
  "binance-usdm",
  "bybit",
  "okx",
  "lighter",
  "hyperliquid",
];

function mover(
  base: string,
  venue: OverviewVenue,
  kind: MoverRow["kind"],
  price: number,
  changePct24h: number,
  quoteVolume24h: number,
  otherVenues: readonly OverviewVenue[],
  maxPriceGapPct: number | null,
): MoverRow {
  return {
    base,
    venue,
    symbol: `${base}USDT`,
    kind,
    quote: "USDT",
    assetClass: "crypto",
    price,
    changePct24h,
    quoteVolume24h,
    otherVenues: [...otherVenues],
    maxPriceGapPct,
    observedAt: OVERVIEW_AT,
  };
}

const VENUES_ANSWERED: MarketMoversOutput["venues"] = ALL_VENUES.map((venue) => ({
  venue,
  status: "ok",
  observedAt: OVERVIEW_AT,
}));

const WINDOW_WORDS = "24h is each venue's own rolling 24 hour window.";

const MOVERS: MarketMoversOutput = fixture("market-overview.movers", {
  scope: "merged",
  includeStocks: false,
  minVolume24h: 1_000_000,
  // MOG: a sub-0.0001 price ("$0.0₇4428") listed on every other venue, the
  // longest venue line the rows hold to one line.
  gainers: [
    mover("MOG", "binance-usdm", "perp", 0.00000004428, 41.48, 126_400_000, ["binance-spot", "bybit", "okx", "lighter", "hyperliquid"], 0.38),
    mover("WIF", "binance-usdm", "perp", 2.184, 18.42, 412_800_000, ["bybit", "okx", "hyperliquid"], 0.21),
    mover("SUI", "binance-spot", "spot", 4.912, 11.06, 688_300_000, ["bybit", "okx", "lighter"], 0.08),
    mover("ENA", "bybit", "perp", 1.0634, 9.71, 156_200_000, ["binance-usdm", "okx"], 0.12),
    mover("TAO", "binance-usdm", "perp", 512.3, 7.48, 98_400_000, ["bybit", "hyperliquid"], 0.05),
    mover("HYPE", "hyperliquid", "perp", 41.27, 6.13, 274_900_000, ["bybit", "okx", "lighter"], 0.09),
  ],
  losers: [
    mover("PEPE", "binance-spot", "spot", 0.00001842, -9.86, 301_500_000, ["bybit", "okx"], 0.14),
    mover("ARB", "binance-usdm", "perp", 0.7421, -7.12, 88_700_000, ["bybit", "okx", "lighter"], 0.07),
    mover("APT", "okx", "perp", 9.884, -5.94, 61_200_000, ["binance-usdm", "bybit"], 0.11),
    mover("LINK", "binance-spot", "spot", 18.66, -4.31, 214_600_000, ["bybit", "okx", "hyperliquid"], 0.04),
    mover("DOGE", "binance-usdm", "perp", 0.3912, -3.27, 905_100_000, ["bybit", "okx", "lighter", "hyperliquid"], 0.03),
  ],
  venues: VENUES_ANSWERED,
  observedAt: OVERVIEW_AT,
  window: WINDOW_WORDS,
});

function cell(row: MoverRow, weight: number): HeatmapCellView {
  return { ...row, weight };
}

const HEATMAP: MarketHeatmapOutput = fixture("market-overview.heatmap", {
  scope: "merged",
  includeStocks: false,
  minVolume24h: 1_000_000,
  // The scale's spread (owner, 2026-12-13): -8, -3, -1, -0.05, +0.5, +1,
  // +2, +5 and +27%, with three more for the long tail; FARTCOIN is the
  // long ticker on a small tile.
  cells: [
    cell(mover("BTC", "binance-usdm", "perp", 96_412.5, 1, 18_400_000_000, ["bybit", "okx", "lighter", "hyperliquid"], 0.02), 0.38),
    cell(mover("ETH", "binance-usdm", "perp", 3500.25, 0.5, 9_800_000_000, ["bybit", "okx", "lighter", "hyperliquid"], 0.02), 0.2),
    cell(mover("SOL", "binance-usdm", "perp", 212.84, -0.05, 4_100_000_000, ["bybit", "okx", "lighter", "hyperliquid"], 0.03), 0.085),
    cell(mover("XRP", "binance-spot", "spot", 2.318, -1, 3_300_000_000, ["bybit", "okx"], 0.04), 0.068),
    cell(mover("DOGE", "binance-usdm", "perp", 0.3912, -3, 2_400_000_000, ["bybit", "okx", "lighter", "hyperliquid"], 0.03), 0.05),
    cell(mover("SUI", "binance-spot", "spot", 4.912, 2, 1_900_000_000, ["bybit", "okx", "lighter"], 0.08), 0.039),
    cell(mover("BNB", "binance-spot", "spot", 688.4, 5, 1_500_000_000, ["bybit", "okx"], 0.02), 0.031),
    cell(mover("WIF", "binance-usdm", "perp", 2.184, 27, 1_200_000_000, ["bybit", "okx", "hyperliquid"], 0.21), 0.025),
    cell(mover("HYPE", "hyperliquid", "perp", 41.27, -8, 1_050_000_000, ["bybit", "okx", "lighter"], 0.09), 0.022),
    cell(mover("PEPE", "binance-spot", "spot", 0.00001842, -9.86, 980_000_000, ["bybit", "okx"], 0.14), 0.02),
    cell(mover("LINK", "binance-spot", "spot", 18.66, -4.31, 870_000_000, ["bybit", "okx", "hyperliquid"], 0.04), 0.018),
    cell(mover("FARTCOIN", "binance-usdm", "perp", 1.284, 0.04, 610_000_000, ["bybit", "okx", "lighter"], 0.05), 0.012),
  ],
  breadth: {
    up: 6,
    down: 6,
    flat: 0,
    volumeWeightedChangePct: 0.75,
    totalQuoteVolume24h: 46_110_000_000,
  },
  venues: VENUES_ANSWERED,
  observedAt: OVERVIEW_AT,
  window: WINDOW_WORDS,
});

/** An answer as an `AbortableInvocation`, the shape these three members return. */
function settled<T>(result: Promise<Result<T>>): AbortableInvocation<T> {
  return { promise: result, cancel: () => undefined };
}

/** How many overview reads were refused, for a state that waits on the failure. */
let refusals = 0;

export function overviewRefusals(): number {
  return refusals;
}

/**
 * What main answers when the venues cannot be read at all: the handler threw
 * and `register-handler` returned its redacted internal error.
 */
function overviewFailure<T>(): Promise<Result<T>> {
  refusals += 1;
  return Promise.resolve({
    ok: false,
    error: {
      code: "internal.unexpected",
      message: "Vex could not read the exchanges right now.",
      correlationId: H3_HARNESS_MARK,
    },
  } as Result<T>);
}

/**
 * The Market overview reads. With `refreshFails` the venues answer every read
 * made at `H3_NOW` and refuse every later one, so the page's first read lands
 * and the next one, the poll a minute on, fails. The answer is decided by the
 * clock and not by a count, so StrictMode's replayed first read is still a
 * first read.
 */
export function marketOverviewAnswers({ refreshFails }: { readonly refreshFails: boolean }): BridgeAnswers {
  const late = (): boolean => refreshFails && Date.now() > H3_NOW;
  return {
    market: {
      readOverviewMovers: () => settled(late() ? overviewFailure<MarketMoversOutput>() : ok(MOVERS)),
      readOverviewHeatmap: () => settled(late() ? overviewFailure<MarketHeatmapOutput>() : ok(HEATMAP)),
    },
  };
}
