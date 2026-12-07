# Keyless venue reads (`src/tools/cex-public/`)

Read-only, keyless reads of public market data for the market overview. Every
read leaves from the user's machine and IP. Nothing here signs, holds a key or
knows a wallet.

## Venues and requests

| Venue id | Host | Requests (cache) | Cost, from each venue's API reference (not measured) |
| --- | --- | --- | --- |
| `binance-spot` | `data-api.binance.vision` | `/api/v3/exchangeInfo` (1 h), `/api/v3/ticker/24hr` (60 s) | ticker with no symbol: weight 80; exchangeInfo: weight 20; budget 6000 a minute per IP |
| `binance-usdm` | `fapi.binance.com` | `/fapi/v1/exchangeInfo` (1 h), `/fapi/v1/ticker/24hr` (60 s) | ticker with no symbol: weight 40; exchangeInfo: weight 1; budget 2400 a minute per IP |
| `bybit` | `api.bybit.com` | `/v5/market/instruments-info` spot, linear paged by cursor (1 h); `/v5/market/tickers` spot and linear (60 s) | 600 requests per 5 s per IP |
| `okx` | `www.okx.com` | `/api/v5/market/tickers` SPOT and SWAP (60 s) | 20 requests per 2 s per IP |
| `lighter` | `mainnet.zklighter.elliot.ai` | `orderBookDetails?filter=all` through the shared Lighter client (60 s, on top of the client's own 5 s cache and 60 a minute budget) | 1 request |
| `hyperliquid` | `api.hyperliquid.xyz` | `POST /info` `perpDexs` (1 h); `metaAndAssetCtxs` main and `dex: "xyz"` (60 s) | weight 20 each, 1200 a minute per IP |

Rules for every venue (`read.ts`): one read per host at a time; a 60 second
cache with in-flight dedupe; a 418 or 429 closes the host until its
`Retry-After` passes (60 s when none is named); a venue never throws. A
venue that fails answers `unavailable` with one of `geo_blocked` (451 or 403),
`rate_limited` (418 or 429), `timeout`, `network`, `http` or `invalid`.

Bybit, OKX and Hyperliquid each answer as one venue: if any of their reads
fails, the whole venue is unavailable, so one half never stands in for all of
it.

## How each venue defines "24h"

| Venue | Change | Volume | Window | Evidence |
| --- | --- | --- | --- | --- |
| Binance spot, USDⓈ-M | `priceChangePercent` | `quoteVolume` | rolling 24 h | Binance API reference; not measured (host unreachable from the build machine) |
| Bybit | `price24hPcnt` x 100 (a fraction) | `turnover24h` | rolling 24 h | Bybit v5 reference; not measured |
| OKX | computed from `open24h` | `volCcy24h` (SPOT: quote; SWAP: base, x last) | rolling 24 h | OKX v5 reference; `sodUtc0` (UTC day) deliberately unused; not measured |
| Lighter | `daily_price_change` (already a percent) | `daily_quote_token_volume` | rolling 24 h | measured 2026-12-07 14:0x UTC: BTC last 46606.6, change 1.3606 implies open 45981; the 5 m candle 24 h earlier ran 46051 to 45910; the 00:00 UTC open was 46403 |
| Hyperliquid | mark over `prevDayPx` | `dayNtlVlm` | rolling 24 h | measured 2026-12-07: BTC `prevDayPx` 46121; the 5 m candle 24 h earlier ran 45909 to 46088; the 00:00 UTC open was 46405; `dayNtlVlm` 4.06 B against 4.07 B summed from 24 h of candles (2.57 B for the UTC day) |

## Live run, 2026-12-07 (`pnpm test:cex-public:live`)

Run from the build machine at 14:24 UTC (CloudFront POP LOS50):

| Venue | Answer |
| --- | --- |
| `binance-spot` | unavailable, `network`: the host did not resolve |
| `binance-usdm` | unavailable, `network`: the host did not resolve |
| `bybit` | unavailable, `network`: the host did not resolve |
| `okx` | unavailable, `network`: the host did not resolve |
| `lighter` | 221 rows: 210 perp, 11 spot (216 active perps captured, 6 with no trade price yet) |
| `hyperliquid` | 307 rows: 179 main-exchange perps, 128 `xyz` contracts (56 and 25 delisted dropped) |

The four `network` answers are NOT geo-blocks by the venues. The build
machine's sandbox refuses DNS for those hosts (`nslookup api.bybit.com`:
"no servers could be reached", while `api.hyperliquid.xyz` resolves), so the
venues were never asked. Whether Binance, Bybit and OKX answer from the
owner's location is still open, and their clients are covered only by
synthetic payloads until a run from a machine that reaches them records real
captures here.

To record that run: `pnpm test:cex-public:live` with no
`VEX_CEX_PUBLIC_EXPECT_UNAVAILABLE`. A venue that is refused where the run
happens is named there (comma separated ids) and must then answer
`unavailable` with its reason.

One observation from the run: while four hosts hung in DNS, Node's default
four-thread resolver pool was full and Lighter's own lookup timed out behind
them. The live run above used `UV_THREADPOOL_SIZE=16`. A user whose network
silently drops DNS for some venues could see the same knock-on timeout.

## Captured fixtures (`src/__tests__/cex-public/fixtures/`)

Each `.json` is the unchanged response body with a `.provenance.json` beside
it (endpoint, request, capture time, sha256, byte count):

- `lighter-order-book-details-core-2026-12-07`: Core `orderBookDetails?filter=all`.
  This capture also showed that every SPOT detail sends `open_interest` as a
  decimal string, which the shared Lighter validator refused; it now reads it
  as a number.
- `hyperliquid-perp-dexs-2026-12-07`, `hyperliquid-meta-and-asset-ctxs-2026-12-07`,
  `hyperliquid-meta-and-asset-ctxs-xyz-2026-12-07`.

No Binance, Bybit or OKX capture exists yet, for the reason above.

## Asset classes

- Binance spot, Bybit and OKX: `crypto`.
- Binance USDⓈ-M: `crypto` when `underlyingType` is `COIN`, otherwise
  `unclassified`.
- Lighter: `stock` for the verified listing identities in
  `src/lib/lighter-stock-listings.ts`, otherwise `unclassified` (Lighter also
  lists commodities and currencies that no reviewed list covers).
- Hyperliquid: main exchange `crypto`; `xyz` `rwa` (stocks, indices,
  commodities and currencies, which its data does not tell apart).
