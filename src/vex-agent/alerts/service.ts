/**
 * The watchlist and price alert service (F01): the ONE owner of the rules.
 *
 * The `Watchlist` and `PriceAlert` engine tools and the Watchlist page's IPC
 * channels both call these functions, so the limits, the validation and the
 * refusals are identical whichever way an alert is made. Nothing here trades,
 * signs or touches a wallet: an alert only notifies.
 *
 * An asset is a DEX token (`{ venue: "dex", chain, tokenAddress }`) or a
 * Lighter perp or spot market (`{ venue: "lighter", environment, market }`).
 * A Lighter market is resolved against its environment's catalogue, stored
 * under its catalogue symbol as its label, priced in its own quote asset
 * (never USD) and, on a verified bundled market, in its own units
 * (`bundleSize`). The limits and the dedupe are the same for both.
 *
 * Refusals are values, never throws: `{ ok: false, reason, message }`, where
 * `reason` is a fixed code ({@link AlertRefusalReason}) and `message` a plain
 * sentence a tool result or the page can show as is.
 */

import { isPositiveDecimal } from "../../tools/dexscreener/token-watch-price/decimal.js";
import {
  addressShapeHint,
  isValidAddressForFamily,
  normalizeAddressForFamily,
  resolveWatchChain,
} from "../engine/wake/watch/token-price/chain-domain.js";
import * as alertRepo from "../db/repos/price-alerts.js";
import { recordAuditEvent, type AuditEvent } from "../db/repos/audit-events.js";
import type { AlertAssetKind, PriceAlertOrigin, PriceAlertRow, WatchlistItemRow } from "../db/repos/price-alerts.js";
import {
  alertLevel,
  alreadyPast,
  formatAlertDecimal,
  isPriceAlertCondition,
  parseAlertValue,
  type PriceAlertCondition,
} from "./condition.js";
import { lighterEnvironmentName, resolveLighterMarket, type ResolveLighterMarketInput } from "./lighter-market.js";
import type { LighterCatalogueOptions } from "./lighter-price-source.js";
import { lighterBundleUnit } from "./lighter-units.js";
import { assetKeyOf } from "./price-source.js";
import {
  allFailed,
  priceAssets as readPrices,
  pricedAssetOfRow,
  type AssetQuote,
  type PricedAsset,
  type PriceAssetsResult,
} from "./prices.js";

/** How many tokens may be followed, and how many alerts may wait at once. */
export const WATCHLIST_LIMIT = 30;
export const ACTIVE_ALERT_LIMIT = 20;
export const NOTE_MAX_CHARS = 140;
export const LABEL_MAX_CHARS = 80;
/** Fired alerts the snapshot carries, newest first. */
export const FIRED_LIST_LIMIT = 50;

export const ALERT_REFUSAL_REASONS = [
  "unsupported_chain",
  "invalid_address",
  "invalid_value",
  "invalid_note",
  "invalid_label",
  "no_price",
  "already_past",
  "too_many_alerts",
  "watchlist_full",
  "not_found",
  "unknown_market",
  "market_inactive",
] as const;
export type AlertRefusalReason = (typeof ALERT_REFUSAL_REASONS)[number];

export interface AlertRefusal {
  readonly ok: false;
  readonly reason: AlertRefusalReason;
  readonly message: string;
}

export interface PriceAlertView extends PriceAlertRow {
  /** Base units per market unit on a verified bundled Lighter market ("1000PEPE": 1000), else `null`. */
  readonly bundleSize: number | null;
}

/** A token's quote: its USD price from the pool the wake watch acts on. */
export interface DexQuoteView {
  readonly source: "dex";
  /** Exact decimal text, in `quoteAsset`. */
  readonly price: string;
  readonly quoteAsset: "USD";
  readonly priceKind: "dex";
  /** The same price, kept under its F01 name. */
  readonly priceUsd: string;
  /** Percent over 24 hours, or `null` when the pool cannot say it for this token. */
  readonly change24hPct: number | null;
  readonly pairAddress: string;
  readonly dexId: string;
}

/** A Lighter market's quote: mark price on a perp, last trade on spot, in the market's quote asset. */
export interface LighterQuoteView {
  readonly source: "lighter";
  readonly price: string;
  readonly quoteAsset: string;
  readonly priceKind: "mark" | "last_trade";
  readonly change24hPct: number | null;
  readonly marketId: number;
}

export type WatchlistQuoteView = DexQuoteView | LighterQuoteView;

export type WatchlistPriceStatus = "priced" | "no_price" | "unavailable";

export interface WatchlistItemView {
  readonly assetKey: string;
  readonly assetKind: AlertAssetKind;
  readonly chain: string;
  readonly address: string;
  readonly label: string;
  /** What the price is in: `null` on a token (USD), the quote asset on a Lighter market. */
  readonly quoteAsset: string | null;
  /** Base units per market unit on a verified bundled Lighter market, else `null`. */
  readonly bundleSize: number | null;
  readonly createdAt: string;
  readonly quote: WatchlistQuoteView | null;
  /** `no_price`: no pool we act on; `unavailable`: the read failed this time. */
  readonly priceStatus: WatchlistPriceStatus;
}

export interface WatchlistSnapshot {
  readonly items: readonly WatchlistItemView[];
  readonly activeAlerts: readonly PriceAlertView[];
  readonly firedAlerts: readonly PriceAlertView[];
  readonly limits: { readonly watchlist: number; readonly activeAlerts: number };
  /** When the prices in `items` were read. */
  readonly pricedAt: string;
}

export interface AlertServiceDeps {
  readonly repo: Pick<
    typeof alertRepo,
    | "listWatchlist"
    | "addWatchlistItem"
    | "removeWatchlistItem"
    | "listAlerts"
    | "createAlert"
    | "cancelAlert"
    | "acknowledgeFired"
    | "clearFired"
  >;
  readonly priceAssets: (
    assets: readonly PricedAsset[],
    options?: { readonly signal?: AbortSignal },
  ) => Promise<PriceAssetsResult>;
  readonly resolveLighterMarket: (
    input: ResolveLighterMarketInput,
    options?: LighterCatalogueOptions,
  ) => ReturnType<typeof resolveLighterMarket>;
  readonly now: () => Date;
  /** The audit log's writer (never throws); absent, nothing is recorded. */
  readonly recordAudit?: (event: AuditEvent) => Promise<unknown>;
}

const DEFAULT_DEPS: AlertServiceDeps = {
  repo: alertRepo,
  priceAssets: (assets, options) => readPrices(assets, options),
  resolveLighterMarket,
  now: () => new Date(),
  recordAudit: (event) => recordAuditEvent(event),
};

/** The audit row for an alert set or cancelled, after its write committed. */
async function auditAlert(
  deps: AlertServiceDeps,
  alert: PriceAlertRow,
  action: "set" | "cancelled",
  origin: PriceAlertOrigin,
): Promise<void> {
  await deps.recordAudit?.({
    entityType: "price_alert",
    entityId: alert.id,
    action,
    // The chat tool is the agent; the Watchlist page is the person.
    actor: origin === "chat" ? "agent" : "user",
    details: {
      market: alert.label,
      condition:
        alert.condition === "rises_pct" || alert.condition === "falls_pct"
          ? `${alert.condition === "rises_pct" ? "rises" : "falls"} ${alert.value}%`
          : `${alert.condition} ${alert.value}`,
      ...(alert.assetKind === "token" ? { chain: alert.chain } : { venue: "lighter" }),
    },
  });
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function refuse(reason: AlertRefusalReason, message: string): AlertRefusal {
  return { ok: false, reason, message };
}

const CHAIN_NOTE =
  "Alerts and the watchlist cover the EVM chains Vex swaps on (ethereum, base, arbitrum, bsc and the rest) and solana.";

/** What the user names: a DEX token by chain and address, or a Lighter market by environment and symbol. */
export type AlertAssetInput =
  | { readonly venue: "dex"; readonly chain: string; readonly tokenAddress: string }
  | { readonly venue: "lighter"; readonly environment: string; readonly market: string };

/** An asset resolved to what a row stores and what it prices as. */
interface ResolvedAsset {
  readonly assetKind: AlertAssetKind;
  readonly chain: string;
  readonly address: string;
  readonly assetKey: string;
  readonly quoteAsset: string | null;
  /** The Lighter catalogue symbol, the label a Lighter row is always stored under; `null` on a token. */
  readonly symbol: string | null;
  readonly priced: PricedAsset;
}

function resolveToken(chain: string, tokenAddress: string): ResolvedAsset | AlertRefusal {
  const resolved = resolveWatchChain(chain);
  if (resolved === null) {
    return refuse("unsupported_chain", `"${chain.slice(0, 40)}" is not a supported chain. ${CHAIN_NOTE}`);
  }
  const trimmed = tokenAddress.trim();
  if (!isValidAddressForFamily(resolved.family, trimmed)) {
    return refuse("invalid_address", `That is not a token address for ${resolved.slug}: ${addressShapeHint(resolved.family)}.`);
  }
  const address = normalizeAddressForFamily(resolved.family, trimmed);
  const asset = { chain: resolved.slug, address };
  return {
    assetKind: "token",
    chain: asset.chain,
    address,
    assetKey: assetKeyOf(asset),
    quoteAsset: null,
    symbol: null,
    priced: { kind: "token", chain: asset.chain, address },
  };
}

async function resolveAsset(input: AlertAssetInput, deps: AlertServiceDeps): Promise<ResolvedAsset | AlertRefusal> {
  if (input.venue === "dex") return resolveToken(input.chain, input.tokenAddress);
  const market = await deps.resolveLighterMarket({ environment: input.environment, market: input.market });
  if (!market.ok) return refuse(market.reason, market.message);
  return {
    assetKind: market.kind,
    chain: market.environment,
    address: String(market.marketId),
    assetKey: market.assetKey,
    quoteAsset: market.quoteAsset,
    symbol: market.symbol,
    priced: { kind: market.kind, environment: market.environment, marketId: market.marketId, symbol: market.symbol },
  };
}

/** Base units per market unit, for a Lighter row on a verified bundled market. */
export function bundleSizeOf(row: { readonly assetKind: AlertAssetKind; readonly chain: string; readonly address: string; readonly label: string }): number | null {
  if (row.assetKind === "token") return null;
  return lighterBundleUnit(row.chain, row.address, row.label)?.size ?? null;
}

function alertView(row: PriceAlertRow): PriceAlertView {
  return { ...row, bundleSize: bundleSizeOf(row) };
}

/** "Lighter RHC" or the chain slug, for a sentence. */
function placeOf(asset: ResolvedAsset): string {
  return asset.assetKind === "token" ? asset.chain : `Lighter ${lighterEnvironmentName(asset.chain === "rhc" ? "rhc" : "core")}`;
}

/** "0.0036 USDC per 1,000 PEPE", "3500 USD": a price in its own terms. */
function priceWords(price: string, asset: ResolvedAsset, quoteAsset: string): string {
  const unit = asset.assetKind === "token" || asset.symbol === null
    ? null
    : lighterBundleUnit(asset.chain, asset.address, asset.symbol);
  return unit === null
    ? `${price} ${quoteAsset}`
    : `${price} ${quoteAsset} per ${unit.size.toLocaleString("en-US")} ${unit.base}`;
}

function isRefusal(value: unknown): value is AlertRefusal {
  return typeof value === "object" && value !== null && "ok" in value && value.ok === false;
}

function shortAddress(address: string): string {
  return address.length <= 12 ? address : `${address.slice(0, 6)}...${address.slice(-4)}`;
}

/** The user's own label, trimmed, or `null` when none was given. */
function ownLabel(raw: string | undefined): string | null | AlertRefusal {
  if (raw === undefined) return null;
  const trimmed = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > LABEL_MAX_CHARS) {
    return refuse("invalid_label", `A label is at most ${LABEL_MAX_CHARS} characters.`);
  }
  return trimmed;
}

function quoteView(quote: AssetQuote): WatchlistQuoteView {
  if (quote.source === "dex") {
    return {
      source: "dex",
      price: quote.price,
      quoteAsset: "USD",
      priceKind: "dex",
      priceUsd: quote.price,
      change24hPct: quote.change24hPct,
      pairAddress: quote.pairAddress,
      dexId: quote.dexId,
    };
  }
  return {
    source: "lighter",
    price: quote.price,
    quoteAsset: quote.quoteAsset,
    priceKind: quote.priceKind,
    change24hPct: quote.change24hPct,
    marketId: quote.marketId,
  };
}

function itemView(row: WatchlistItemRow, prices: PriceAssetsResult): WatchlistItemView {
  const quote = prices.quotes.get(row.assetKey);
  const status: WatchlistPriceStatus = quote !== undefined
    ? "priced"
    : allFailed(prices).includes(row.assetKey) ? "unavailable" : "no_price";
  return {
    assetKey: row.assetKey,
    assetKind: row.assetKind,
    chain: row.chain,
    address: row.address,
    label: row.label,
    quoteAsset: row.quoteAsset,
    bundleSize: bundleSizeOf(row),
    createdAt: row.createdAt,
    quote: quote === undefined ? null : quoteView(quote),
    priceStatus: status,
  };
}

// ── Reads ───────────────────────────────────────────────────────────

export interface ReadWatchlistOptions {
  readonly signal?: AbortSignal;
  readonly firedLimit?: number;
}

/** Followed assets with live prices, active alerts, recent fired alerts and the limits. */
export async function readWatchlist(
  options: ReadWatchlistOptions = {},
  deps: AlertServiceDeps = DEFAULT_DEPS,
): Promise<WatchlistSnapshot> {
  const [items, activeAlerts, firedAlerts] = await Promise.all([
    deps.repo.listWatchlist(),
    deps.repo.listAlerts({ status: "active", limit: ACTIVE_ALERT_LIMIT }),
    deps.repo.listAlerts({ status: "triggered", limit: options.firedLimit ?? FIRED_LIST_LIMIT }),
  ]);
  const assets = items.flatMap((item) => {
    const asset = pricedAssetOfRow(item);
    return asset === null ? [] : [asset];
  });
  const prices = await deps.priceAssets(assets, options.signal === undefined ? {} : { signal: options.signal });
  return {
    items: items.map((item) => itemView(item, prices)),
    activeAlerts: activeAlerts.map(alertView),
    firedAlerts: firedAlerts.map(alertView),
    limits: { watchlist: WATCHLIST_LIMIT, activeAlerts: ACTIVE_ALERT_LIMIT },
    pricedAt: deps.now().toISOString(),
  };
}

// ── Watchlist edits ─────────────────────────────────────────────────

/** `label` applies to a token; a Lighter market is always labelled by its catalogue symbol. */
export type AddToWatchlistInput = AlertAssetInput & { readonly label?: string };

export type AddToWatchlistResult =
  | { readonly ok: true; readonly item: WatchlistItemView; readonly created: boolean }
  | AlertRefusal;

/**
 * Follow a token or a Lighter market. A token's label is the user's own
 * words, else the pool's symbol, else a short address; a Lighter market's is
 * its catalogue symbol. Following an asset again returns it (`created: false`).
 */
export async function addToWatchlist(
  input: AddToWatchlistInput,
  deps: AlertServiceDeps = DEFAULT_DEPS,
): Promise<AddToWatchlistResult> {
  const label = ownLabel(input.label);
  if (isRefusal(label)) return label;
  const asset = await resolveAsset(input, deps);
  if (isRefusal(asset)) return asset;

  const prices = await deps.priceAssets([asset.priced]);
  const quote = prices.quotes.get(asset.assetKey);
  const added = await deps.repo.addWatchlistItem(
    {
      assetKind: asset.assetKind,
      chain: asset.chain,
      address: asset.address,
      assetKey: asset.assetKey,
      label: asset.symbol ?? label ?? quote?.symbol ?? shortAddress(asset.address),
      quoteAsset: asset.quoteAsset,
    },
    WATCHLIST_LIMIT,
  );
  if (!added.ok) {
    return refuse("watchlist_full", `The watchlist holds at most ${WATCHLIST_LIMIT} assets. Remove one first.`);
  }
  return { ok: true, item: itemView(added.item, prices), created: added.created };
}

export type RemoveFromWatchlistResult = { readonly ok: true; readonly assetKey: string } | AlertRefusal;

export async function removeFromWatchlist(
  input: { readonly assetKey: string },
  deps: AlertServiceDeps = DEFAULT_DEPS,
): Promise<RemoveFromWatchlistResult> {
  const removed = await deps.repo.removeWatchlistItem(input.assetKey);
  return removed
    ? { ok: true, assetKey: input.assetKey }
    : refuse("not_found", "That asset is not on the watchlist.");
}

// ── Batch edits ─────────────────────────────────────────────────────

/** The most adds, and separately the most removes, one Watchlist call takes. */
export const WATCHLIST_BATCH_LIMIT = 10;

export interface EditWatchlistInput {
  readonly add?: readonly AddToWatchlistInput[];
  readonly remove?: readonly string[];
}

export interface EditWatchlistResult {
  /** One result per add, in the order given. */
  readonly added: readonly AddToWatchlistResult[];
  /** One result per remove, in the order given. */
  readonly removed: readonly RemoveFromWatchlistResult[];
}

/**
 * Up to {@link WATCHLIST_BATCH_LIMIT} adds and as many removes in one call.
 * Removes run first, so a swap within the limit fits. Each item runs on its
 * own, one after another, through the same single-item path: every insert
 * still takes the watchlist lock and checks the limit, and a refusal on one
 * item is that item's result, never the others'. Repeated Lighter adds share
 * the client's catalogue cache, so ten of them are not ten catalogue reads.
 * The batch size is the caller's contract (the tool and the channel refuse
 * more before calling); past it this throws.
 */
export async function editWatchlist(
  input: EditWatchlistInput,
  deps: AlertServiceDeps = DEFAULT_DEPS,
): Promise<EditWatchlistResult> {
  const adds = input.add ?? [];
  const removes = input.remove ?? [];
  if (adds.length > WATCHLIST_BATCH_LIMIT || removes.length > WATCHLIST_BATCH_LIMIT) {
    throw new RangeError(`A watchlist edit takes at most ${WATCHLIST_BATCH_LIMIT} adds and ${WATCHLIST_BATCH_LIMIT} removes.`);
  }
  const removed: RemoveFromWatchlistResult[] = [];
  for (const assetKey of removes) removed.push(await removeFromWatchlist({ assetKey }, deps));
  const added: AddToWatchlistResult[] = [];
  for (const add of adds) added.push(await addToWatchlist(add, deps));
  return { added, removed };
}

// ── Alerts ──────────────────────────────────────────────────────────

export type SetPriceAlertInput = AlertAssetInput & {
  readonly condition: PriceAlertCondition;
  /**
   * A price for above/below (USD on a token; the quote asset, in the market's
   * own units, on a Lighter market), a percent for rises_pct/falls_pct.
   */
  readonly value: string;
  readonly note?: string;
  /** Applies to a token; a Lighter market is always labelled by its catalogue symbol. */
  readonly label?: string;
  readonly origin: PriceAlertOrigin;
  readonly sessionId?: string | null;
};

export type SetPriceAlertResult =
  | {
      readonly ok: true;
      /** `already_set`: the same alert was already waiting and is returned. */
      readonly status: "created" | "already_set";
      readonly alert: PriceAlertView;
      /** The price read when the alert was set (or confirmed), in `quoteAsset`. */
      readonly price: string;
      readonly quoteAsset: string;
      /** The same price on a token, under its F01 name; absent on a Lighter market. */
      readonly priceUsd?: string;
    }
  | AlertRefusal;

const VALUE_RULE =
  "The value is a plain positive number: a price for above/below (USD on a token, the quote asset on a Lighter market), or a percent for rises_pct (at most 1000) and falls_pct (below 100).";

/**
 * Set an alert that notifies once. Reads the price once: `no_price` when
 * there is none, `already_past` when a level alert would fire at once.
 */
export async function setPriceAlert(
  input: SetPriceAlertInput,
  deps: AlertServiceDeps = DEFAULT_DEPS,
): Promise<SetPriceAlertResult> {
  if (!isPriceAlertCondition(input.condition)) {
    return refuse("invalid_value", "The condition is one of above, below, rises_pct or falls_pct.");
  }
  const value = parseAlertValue(input.condition, input.value);
  if (value === null) return refuse("invalid_value", VALUE_RULE);
  const note = input.note?.trim() ?? "";
  if (note.length > NOTE_MAX_CHARS) {
    return refuse("invalid_note", `A note is at most ${NOTE_MAX_CHARS} characters.`);
  }
  const label = ownLabel(input.label);
  if (isRefusal(label)) return label;
  const asset = await resolveAsset(input, deps);
  if (isRefusal(asset)) return asset;

  const prices = await deps.priceAssets([asset.priced]);
  const quote = prices.quotes.get(asset.assetKey);
  if (quote === undefined || !isPositiveDecimal(quote.priceDecimal)) {
    const failed = allFailed(prices).includes(asset.assetKey);
    return refuse(
      "no_price",
      failed
        ? "The price could not be read just now. Try again in a moment."
        : asset.assetKind === "token"
          ? `No DEX pool prices this token on ${asset.chain}, so there is nothing to alert on. Check the address and chain.`
          : `${asset.symbol ?? "That market"} on ${placeOf(asset)} has no ${asset.assetKind === "lighter_perp" ? "mark price" : "last trade"} just now, so there is nothing to alert on.`,
    );
  }
  if (alreadyPast(input.condition, value, quote.priceDecimal)) {
    return refuse(
      "already_past",
      `The price is already ${input.condition} ${formatAlertDecimal(value)}: it is ${priceWords(quote.price, asset, quote.quoteAsset)} now.`,
    );
  }
  const level = alertLevel(input.condition, value, quote.priceDecimal);
  if (level === null) return refuse("invalid_value", VALUE_RULE);

  const created = await deps.repo.createAlert(
    {
      assetKind: asset.assetKind,
      chain: asset.chain,
      address: asset.address,
      assetKey: asset.assetKey,
      label: asset.symbol ?? label ?? quote.symbol ?? shortAddress(asset.address),
      quoteAsset: asset.quoteAsset,
      condition: input.condition,
      value: formatAlertDecimal(value),
      referencePrice: quote.price,
      triggerPrice: formatAlertDecimal(level.triggerPrice),
      direction: level.direction,
      note: note.length === 0 ? null : note,
      origin: input.origin,
      sessionId: input.sessionId ?? null,
    },
    ACTIVE_ALERT_LIMIT,
  );
  if (!created.ok) {
    return refuse("too_many_alerts", `At most ${ACTIVE_ALERT_LIMIT} alerts can wait at once. Cancel one first.`);
  }
  if (created.created) await auditAlert(deps, created.alert, "set", input.origin);
  return {
    ok: true,
    status: created.created ? "created" : "already_set",
    alert: alertView(created.alert),
    price: quote.price,
    quoteAsset: quote.quoteAsset,
    ...(quote.source === "dex" ? { priceUsd: quote.price } : {}),
  };
}

export type CancelPriceAlertResult = { readonly ok: true; readonly alert: PriceAlertView } | AlertRefusal;

/** Cancel a waiting alert. A fired, cancelled or unknown id is `not_found`. */
export async function cancelPriceAlert(
  /** `origin`: who asked, for the audit log (the chat tool, or the page by default). */
  input: { readonly alertId: string; readonly origin?: PriceAlertOrigin },
  deps: AlertServiceDeps = DEFAULT_DEPS,
): Promise<CancelPriceAlertResult> {
  const id = input.alertId.trim();
  if (!UUID_PATTERN.test(id)) return refuse("not_found", "No waiting alert has that id.");
  const cancelled = await deps.repo.cancelAlert(id);
  if (cancelled === null) return refuse("not_found", "No waiting alert has that id.");
  await auditAlert(deps, cancelled, "cancelled", input.origin ?? "app");
  return { ok: true, alert: alertView(cancelled) };
}

export interface AcknowledgeFiredInput {
  readonly alertIds: readonly string[];
  /** `true` also removes them from the Fired list. */
  readonly clear: boolean;
}

/** Mark fired alerts seen (the user closed the notice), and optionally clear them. */
export async function acknowledgeFired(
  input: AcknowledgeFiredInput,
  deps: AlertServiceDeps = DEFAULT_DEPS,
): Promise<{ readonly ok: true; readonly acknowledged: number; readonly cleared: number }> {
  const ids = input.alertIds.map((id) => id.trim()).filter((id) => UUID_PATTERN.test(id));
  const acknowledged = await deps.repo.acknowledgeFired(ids);
  const cleared = input.clear ? await deps.repo.clearFired(ids) : 0;
  return { ok: true, acknowledged, cleared };
}
