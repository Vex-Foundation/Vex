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
| Lighter | `daily_price_change` (already a percent) | `daily_quote_token_volume` | rolling 24 h, start not exact | measured 2026-12-07 14:0x UTC: BTC last 46606.6, change 1.3606 implies open 45981; the 5 m candle 24 h earlier ran 46051 to 45910; the 00:00 UTC open was 46403. At 14:43 SOL's implied open (61.68) matched the price 23 to 24 h earlier, 1.17% from the close exactly 24 h earlier |
| Hyperliquid | mark over `prevDayPx` | `dayNtlVlm` | rolling 24 h, in steps | measured 2026-12-07: BTC `prevDayPx` 46121 at 14:05 UTC; the 5 m candle 24 h earlier ran 45909 to 46088; the 00:00 UTC open was 46405; `dayNtlVlm` 4.06 B against 4.07 B summed from 24 h of candles (2.57 B for the UTC day). `prevDayPx` was 46285 at both 14:38 and 14:43, so it moves in steps; at 14:43 it sat 0.63% from the close exactly 24 h earlier |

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

## Merged movers spot-check, 2026-12-07 14:43 UTC

`VEX_CEX_PUBLIC_LIVE=1 pnpm exec vitest run src/__tests__/vex-agent/market-overview/merge-live.test.ts`
(run with `VEX_CEX_PUBLIC_EXPECT_UNAVAILABLE=binance-spot,binance-usdm,bybit,okx`
and `UV_THREADPOOL_SIZE=16`, for the reason above). Each merged coin's legs
were checked against the venue's OWN 5 minute candles, a separate public read
(Lighter `candles`, Hyperliquid `candleSnapshot`). The plan asked for the
exchanges' web pages; those were not opened, and Binance, Bybit and OKX were
not compared at all because they were unreachable.

| Coin | Merged (from the deepest market) | Venues, max price gap | Leg checks: price vs latest candle; implied open vs close exactly 24 h earlier |
| --- | --- | --- | --- |
| BTC | 46565, +0.605% from Hyperliquid BTC | Hyperliquid, Lighter; 0.069% | HL 0.009%, 0.628%; Lighter 0.098%, 0.752% |
| ETH | 1452.5, +1.262% from Hyperliquid ETH | Hyperliquid, Lighter; 0.060% | HL 0.021%, 0.441%; Lighter 0.091%, 0.481% |
| SOL | 60.766, -0.367% from Hyperliquid SOL | Hyperliquid, Lighter; 0.051% | HL 0.018%, 0.049%; Lighter 0.058%, 1.170% |
| HYPE | 58.833, -6.269% from Hyperliquid HYPE | Hyperliquid, Lighter; 0.013% | HL 0.034%, 0.604%; Lighter 0.059%, 1.125% |
| PEPE | 0.000003632 per PEPE, +3.094% from Hyperliquid kPEPE | Hyperliquid, Lighter; 0.000% | HL kPEPE 0.110%, 0.142%; Lighter 1000PEPE 0.000%, 0.085% |

Every implied open lay inside the closes from 25 to 22 hours earlier, which is
what the test asserts; none matched the 00:00 UTC open more closely. PEPE
merged `kPEPE` and `1000PEPE` to one price per PEPE with no gap, which proves
the unit multipliers. Two venues disagree on "24h" by up to about 1% of price
because neither starts its window exactly 24 hours back; the merged change is
always the deepest market's own figure, never a blend.

## The three agent tools live, 2026-12-07 16:50 UTC

`UV_THREADPOOL_SIZE=16 VEX_CEX_PUBLIC_EXPECT_UNAVAILABLE=binance-spot,binance-usdm,bybit,okx pnpm test:market:live`
calls the real `market.topMovers`, `market.heatmap` and `market.lookup`
handlers through the shared reader and the real DexScreener search. 4 of 4
passed.

- `market.topMovers {limit: 5}`: gainers ZETA +36.30% and AZTEC +33.97%
  (Hyperliquid), SOPH +16.64%, SOXS +15.14% (Lighter), PONS +9.84%; losers
  STRK -17.65%, SNDK -15.44% (Lighter), ALGO -14.90%, SOXL -14.90% (Lighter),
  ZEC -12.19%. Every venue was named: Lighter and Hyperliquid `ok`, the other
  four `unavailable (network)`.
- `market.heatmap {}`: 30 cells, 5 up, 25 down, 0 flat, volume-weighted change
  -0.345%; BTC 63.8% of the volume shown, ETH 17.5%, HYPE 5.9%, ZEC 3.7%,
  SOL 3.7%.
- `market.lookup {query: "PEPE"}`: primary Hyperliquid `kPEPE` ("the most 24
  hour volume of the exchange markets found"), then Lighter `1000PEPE` and
  three Ethereum pools above the 50000 USD floor (the deepest about 21.8M);
  4 pools under the floor, 24 other tokens using the PEPE symbol listed apart,
  and the search window reported as capped. The pools came from the public
  JSON search: the site search needs the bridge only the desktop app mounts,
  and the first run of this test found that a headless lookup had no pools at
  all. The lookup now falls back as the Watchlist's token search does.
- A venue blocked on purpose: every request to `api.bybit.com` failed the way
  an unresolvable name does (the stand-in for a hosts-file block), and
  `market.topMovers` named `bybit` `unavailable` with reason `network` and an
  `unavailableNote` telling the model to say so. On this machine Bybit was
  already unreachable, so this run shows the report, not a change from `ok`.

The real-chat check, "top movers", "heatmap" and "where does PEPE trade" in
the running app with `api.bybit.com` blocked in `/etc/hosts`, was NOT RUN: it
needs a model key, which this build environment does not hold, and editing
`/etc/hosts` needs the machine owner. It needs a desktop build with a model
configured, the hosts entry `0.0.0.0 api.bybit.com`, the three prompts in one
chat, and a transcript excerpt recorded here.

## The Market overview page's reads for ten minutes, 2026-12-07 17:42 UTC

`UV_THREADPOOL_SIZE=16 VEX_MARKET_OVERVIEW_LIVE=1 VEX_MARKET_OVERVIEW_LIVE_OUT=<file> pnpm --dir vex-app exec vitest run src/main/market/__tests__/market-overview-live.test.ts`
drives the shipped `MarketOverviewService` the way the page does: one read
of the merged movers, the next 60 seconds after it settles, and a second
window asking for the same view at the same moment. Every request to
`www.okx.com` failed the way an unresolvable name does (the stand-in for a
hosts-file block). Passed, 17:42 to 17:56 UTC.

By this run the build machine's DNS answered for Binance and Bybit (it had
refused them at 16:50), so this is the first run here with five venues
answering: every one of the 10 polls named `binance-spot`, `binance-usdm`,
`bybit`, `lighter` and `hyperliquid` `ok` and `okx` `unavailable (network)`,
with an `unavailableNote` naming OKX.

- 10 polls, 4.2 to 8.4 s each, starting 64 to 70 s apart; no poll began
  while another ran.
- Requests over the run: Binance spot 12, Binance USDⓈ-M 12, Bybit 24,
  OKX 11 (refused), Hyperliquid 23, Lighter 11. Never more than one open to a
  host at a time. The first poll also filled the hour-long catalogue caches
  (Binance `exchangeInfo`, Bybit instruments, Hyperliquid `perpDexs`); every
  later poll asked each host one request per ticker read and no more, so the
  second window cost nothing.
- Closed while idle: zero requests in the 90 s after.
- Closed mid-read: the abandoned read left the service at once (no read in
  flight), but two requests it had already queued behind a busy host
  (Hyperliquid's second `metaAndAssetCtxs`, Bybit's linear tickers) still
  started within the 30 s it took to settle; they fill the shared cache. Zero
  requests in the 90 s after it settled.
- The top gainer stayed ZETA throughout, +42.58% to +53.88%.

The run in the app with `www.okx.com` blocked in `/etc/hosts` was NOT RUN:
editing `/etc/hosts` needs the machine owner, and the page needs a desktop
build. It needs the hosts entry `0.0.0.0 www.okx.com`, the Market overview
page open for ten minutes, and the OKX notice and the read time recorded here.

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
