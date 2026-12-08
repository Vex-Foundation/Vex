# Watchlist and price alerts (F01)

The user follows DEX tokens and Lighter perp and spot markets (Core and RHC),
and sets price alerts that notify once. Nothing here trades, signs or touches a
wallet. Every price read is public and keyless, so it works while the vault is
locked: tokens through the DexScreener read the `token_price` wake watch
already uses, Lighter markets through one catalogue read per environment on
the desk's shared client (rate limit and 5-second cache).

## Modules

| File | Owns |
| --- | --- |
| `condition.ts` | Conditions, value rules, the stored trigger level, the fire rule |
| `price-source.ts` | `priceTokens(assets, { signal?, readPools? })`, `quoteFromPools`, `assetKeyOf` |
| `lighter-price-source.ts` | `priceLighterMarkets(assets, { signal?, client? })`: perps at mark, spot at last trade, in the quote asset |
| `lighter-market.ts` | `resolveLighterMarket({ environment, market })`: symbol to market id, kind, quote asset and unit |
| `lighter-units.ts` | The verified bundle units (1000PEPE and the rest), keyed by environment, id and symbol |
| `prices.ts` | `priceAssets(assets)`: both sources in parallel, one map by `asset_key`, failures per source |
| `service.ts` | Every rule and limit; the one entry point for tools and IPC |
| `price-alert-bus.ts` | The in-process fired event, emitted after the claim commits |
| `../db/repos/price-alerts.ts` | Rows, the advisory lock, the single-shot claim |
| `../db/migrations/184_watchlist_price_alerts.sql` | `watchlist_items`, `price_alerts` |
| `../db/migrations/185_watchlist_lighter_markets.sql` | Lighter kinds, the environment and key shape, `quote_asset` |

An asset input is `{ venue: "dex", chain, tokenAddress }` or
`{ venue: "lighter", environment: "core" | "rhc", market }` (the catalogue
symbol: `BTC` for a perp, `ETH/USDC` for spot). A Lighter row stores the
environment in `chain`, the market id in `address`, the key
`lighter:<env>:<id>`, its quote asset (USDC on Core perps, USDG on RHC perps,
the pair's quote on spot) and, always, its catalogue symbol as `label`. Views
carry `assetKind`, `quoteAsset` and `bundleSize` (1000 on a verified bundled
market, worked out when read).

## Service

All functions take an optional last `deps: AlertServiceDeps` (repo, price
source, clock) for tests. Refusals are values: `{ ok: false, reason, message }`.

| Function | Result |
| --- | --- |
| `readWatchlist({ signal?, firedLimit? })` | `WatchlistSnapshot`: `items` (with `quote` and `priceStatus` `priced` / `no_price` / `unavailable`), `activeAlerts`, `firedAlerts` (newest first, 50 by default), `limits`, `pricedAt` |
| `addToWatchlist({ ...asset, label? })` | `{ ok: true, item, created }` or a refusal |
| `removeFromWatchlist({ assetKey })` | `{ ok: true, assetKey }` or `not_found` |
| `setPriceAlert({ ...asset, condition, value, note?, label?, origin, sessionId? })` | `{ ok: true, status: "created" \| "already_set", alert, price, quoteAsset, priceUsd? }` (priceUsd on tokens) or a refusal |
| `cancelPriceAlert({ alertId })` | `{ ok: true, alert }` or `not_found` |
| `acknowledgeFired({ alertIds, clear })` | `{ ok: true, acknowledged, cleared }` |

Limits: `WATCHLIST_LIMIT = 30`, `ACTIVE_ALERT_LIMIT = 20`, `NOTE_MAX_CHARS = 140`,
`LABEL_MAX_CHARS = 80`, `MAX_MOVE_PCT = "1000"`; a fall must be below 100%.

Refusal codes (`ALERT_REFUSAL_REASONS`): `unsupported_chain`, `invalid_address`,
`invalid_value`, `invalid_note`, `invalid_label`, `no_price`, `already_past`,
`too_many_alerts`, `watchlist_full`, `not_found`, `unknown_market`,
`market_inactive`.

## The poller's pieces

The poller (not in this module yet) reads `listActiveForPoll(20)`, prices the
distinct assets with `priceTokens`, and for each alert where
`alertFires(price, parse(triggerPrice), direction)` holds calls
`claimTriggered(id, priceUsd, now)`. Only a non-null claim is announced, with
`emitPriceAlertFired(...)`. A provider failure ends the tick; the alert stays
active.

## Bus

`emitPriceAlertFired(event)` and `onPriceAlertFired(listener)` (returns the
unsubscribe). Event type `engine.alerts.price_alert_fired`, payload
`PriceAlertFiredEvent`: `alertId`, `assetKey`, `assetKind`, `chain`, `label`,
`quoteAsset`, `bundleSize`, `condition`,
`value`, `direction`, `triggerPrice`, `triggeredPrice`, `triggeredAt`, `note`.

## App contract

DTO schemas live in `vex-app/src/shared/schemas/alerts.ts`:
`watchlistSnapshotSchema`, `editWatchlistInputSchema` /
`editWatchlistResultSchema`, `setPriceAlertInputSchema` /
`setPriceAlertResultSchema`, `cancelPriceAlertInputSchema` /
`cancelPriceAlertResultSchema`, `acknowledgeFiredInputSchema` /
`acknowledgeFiredResultSchema`, `alertRefusalSchema`, and
`priceAlertFiredEventSchema`. The edit result carries `action`, which the IPC
handler adds to the service's `addToWatchlist` / `removeFromWatchlist` result.

Planned channels: `CH.alerts.getWatchlist`, `CH.alerts.editWatchlist`,
`CH.alerts.setPriceAlert`, `CH.alerts.cancelPriceAlert`,
`CH.alerts.acknowledgeFired`, and the event `EV.alerts.priceAlertFired`.
`vex-app/src/main/ipc/__tests__/alerts-contract.test.ts` proves the service's
output parses with these schemas.
