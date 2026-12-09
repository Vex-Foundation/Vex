import type { LighterEnvironment } from "@tools/lighter/constants.js";
import { getLighterClient, type LighterClient } from "@tools/lighter/client.js";
import {
  marginModeFromWire,
  positionInitialMarginFractionToProviderScale,
} from "@tools/lighter/margin-fraction.js";
import { LIGHTER_UNREAD_EXCHANGE_FEE_TICKS } from "@tools/lighter/order-margin-fit.js";
import type {
  LighterAccount,
  LighterAccountAsset,
  LighterAccountOrder,
  LighterAccountPosition,
  LighterTrade,
} from "@tools/lighter/types.js";
import type {
  LighterTradingAccount,
  LighterTradingAccountUnavailableReason,
  LighterTradingAsset,
  LighterTradingExchangeFees,
  LighterTradingFill,
  LighterTradingFills,
  LighterTradingOpenOrder,
  LighterTradingMarginTerm,
  LighterTradingPosition,
} from "@shared/schemas/lighter-trading.js";
import { isAbortError, throwIfAborted } from "../../../../src/utils/cancellation.js";
import { resolveLighterReadOnlyAccountAuth } from "@vex-agent/tools/protocols/lighter/read-account-auth.js";
import { recordLighterDeskPanelAccountLimits } from "@vex-agent/tools/protocols/lighter/preview-snapshot.js";
import { listUnlockedLighterTradingCredentialScopes } from "../secrets/lighter-trading-credential.js";
import { requireUnlockedMasterPassword } from "../secrets/session.js";
import {
  LighterTradingReadError,
  readLighterTradingMarketList,
} from "./trading-panel-service.js";
import { log } from "../logger/index.js";
import { resolveLighterSessionAccount } from "./session-account.js";
import { readLighterPositionOpenings } from "../database/lighter-position-openings-db.js";

const MAX_ROWS = 200;
const LIGHTER_TRADING_FILLS_MAX = 100;
const DECIMAL_PATTERN = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const UNSIGNED_DECIMAL_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;

/** Renderer-safe subset of the trading client used by the account panel. */
export interface LighterTradingAccountClient {
  getAccount: LighterClient["getAccount"];
  getAccountActiveOrders: LighterClient["getAccountActiveOrders"];
  /** The account's own exchange fee tier; without it the ticket assumes the ceiling. */
  getAccountLimits?: LighterClient["getAccountLimits"];
}

/** Stands in for a tier that could not be read, above every tier Lighter publishes for Vex accounts. */
const ASSUMED_CEILING_FEES: LighterTradingExchangeFees = {
  makerTicks: LIGHTER_UNREAD_EXCHANGE_FEE_TICKS.maker,
  takerTicks: LIGHTER_UNREAD_EXCHANGE_FEE_TICKS.taker,
  source: "assumed_ceiling",
};

function feeTick(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000
    ? value
    : null;
}

export interface LighterTradingFillsClient {
  getAccountTrades: LighterClient["getAccountTrades"];
}

function cleanDecimal(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length <= 96 && DECIMAL_PATTERN.test(trimmed) ? trimmed : null;
}

function cleanUnsigned(value: unknown): string | null {
  const decimal = cleanDecimal(value);
  return decimal !== null && UNSIGNED_DECIMAL_PATTERN.test(decimal) ? decimal : null;
}

function cleanMagnitude(value: unknown): string | null {
  const decimal = cleanDecimal(value);
  if (decimal === null) return null;
  if (UNSIGNED_DECIMAL_PATTERN.test(decimal)) return decimal;
  const magnitude = decimal.replace(/^-/, "");
  return UNSIGNED_DECIMAL_PATTERN.test(magnitude) ? magnitude : null;
}

function nonNegativeInt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function cleanBoundedText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed.length <= maxLength ? trimmed : null;
}

/** Provider labels cross the renderer schema boundary; invalid labels become a stable id. */
function providerSymbol(value: unknown, marketId: number): string {
  return cleanBoundedText(value, 48) ?? `#${marketId}`;
}

interface DecimalParts {
  readonly integer: bigint;
  readonly scale: number;
}

function decimalParts(value: string): DecimalParts | null {
  if (!DECIMAL_PATTERN.test(value)) return null;
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [whole, fraction = ""] = unsigned.split(".");
  const magnitude = BigInt(`${whole}${fraction}`.replace(/^0+(?=\d)/, ""));
  return {
    integer: negative ? -magnitude : magnitude,
    scale: fraction.length,
  };
}

function formatDecimal(parts: DecimalParts): string {
  const negative = parts.integer < 0n;
  const magnitude = negative ? -parts.integer : parts.integer;
  if (parts.scale === 0) return `${negative ? "-" : ""}${magnitude}`;
  const raw = magnitude.toString().padStart(parts.scale + 1, "0");
  const whole = raw.slice(0, -parts.scale);
  const fraction = raw.slice(-parts.scale).replace(/0+$/, "");
  const normalized = fraction.length === 0 ? whole : `${whole}.${fraction}`;
  return `${negative && magnitude !== 0n ? "-" : ""}${normalized}`;
}

function addDecimalParts(left: DecimalParts | null, right: DecimalParts): DecimalParts {
  if (left === null) return right;
  const scale = Math.max(left.scale, right.scale);
  return {
    integer:
      left.integer * (10n ** BigInt(scale - left.scale))
      + right.integer * (10n ** BigInt(scale - right.scale)),
    scale,
  };
}

function subtractUnsignedDecimals(left: string, right: string): string | null {
  const leftParts = decimalParts(left);
  const rightParts = decimalParts(right);
  if (leftParts === null || rightParts === null) return null;
  const scale = Math.max(leftParts.scale, rightParts.scale);
  const difference =
    leftParts.integer * (10n ** BigInt(scale - leftParts.scale))
    - rightParts.integer * (10n ** BigInt(scale - rightParts.scale));
  if (difference < 0n) return null;
  return formatDecimal({ integer: difference, scale });
}

function isNonZero(size: string | null): boolean {
  return size !== null && /[1-9]/.test(size);
}

function projectPosition(
  raw: LighterAccountPosition,
  symbolFor: (marketId: number) => string,
): LighterTradingPosition | null {
  const size = cleanMagnitude(raw.position);
  if (!isNonZero(size) || (raw.sign !== 1 && raw.sign !== -1)) return null;
  const marketId = raw.market_id;
  return {
    marketId,
    symbol: providerSymbol(raw.symbol.trim().length > 0 ? raw.symbol : symbolFor(marketId), marketId),
    side: raw.sign > 0 ? "long" : "short",
    size: size ?? "0",
    entryPrice: cleanUnsigned(raw.avg_entry_price),
    value: cleanUnsigned(raw.position_value),
    unrealizedPnl: cleanDecimal(raw.unrealized_pnl),
    liquidationPrice: cleanUnsigned(raw.liquidation_price),
    initialMarginFraction: readOrNull(() =>
      positionInitialMarginFractionToProviderScale(raw.initial_margin_fraction)),
    marginMode: readOrNull(() => marginModeFromWire(raw.margin_mode)),
    allocatedMargin: cleanUnsigned(raw.allocated_margin),
    // Optional on the wire: absent, unreadable or oversized becomes null,
    // never a zero that would read as "no funding".
    fundingPaidOut: cleanDecimal(raw.total_funding_paid_out),
    // Filled in by the live read from Desktop's own fill ledger; the
    // projection alone never knows when a position opened.
    openedAt: null,
  };
}

/**
 * The account's own margin terms for a market, from its position row whether
 * or not a position is open. A row whose fraction Vex cannot read is left out
 * rather than shown as a number it is not.
 */
function projectMarginTerm(raw: LighterAccountPosition): LighterTradingMarginTerm | null {
  const initialMarginFraction = readOrNull(() =>
    positionInitialMarginFractionToProviderScale(raw.initial_margin_fraction));
  if (initialMarginFraction === null) return null;
  return {
    marketId: raw.market_id,
    initialMarginFraction,
    marginMode: readOrNull(() => marginModeFromWire(raw.margin_mode)),
  };
}

/** A margin term Vex cannot read exactly is shown as unknown, not as a failed panel. */
function readOrNull<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

function projectOrder(
  raw: LighterAccountOrder,
  accountIndex: number,
  symbolFor: (marketId: number) => string,
): LighterTradingOpenOrder | null {
  // The authenticated endpoint is account-scoped, but every returned row must
  // still bind to that exact account before crossing the main/renderer trust
  // boundary. Drop mismatches instead of displaying another account's order.
  if (raw.owner_account_index !== accountIndex) return null;
  const orderId = cleanBoundedText(raw.order_id, 128);
  if (orderId === null) return null;
  const marketId = raw.market_index;
  const side = raw.is_ask === undefined
    ? raw.side === "sell" || raw.side === "ask"
      ? "sell"
      : raw.side === "buy" || raw.side === "bid"
        ? "buy"
        : null
    : raw.is_ask ? "sell" : "buy";
  if (side === null) return null;
  const type = cleanBoundedText(raw.type, 32);
  const status = cleanBoundedText(raw.status, 32);
  return {
    orderId,
    // Never fall back to client_order_index: it is a JS number and may already
    // have lost precision before this projection runs.
    clientOrderId: cleanBoundedText(raw.client_order_id, 128),
    marketId,
    symbol: providerSymbol(symbolFor(marketId), marketId),
    side,
    type,
    timeInForce: cleanBoundedText(raw.time_in_force, 32),
    reduceOnly: typeof raw.reduce_only === "boolean" ? raw.reduce_only : null,
    triggerPrice: cleanUnsigned(raw.trigger_price),
    triggerStatus: cleanBoundedText(raw.trigger_status, 32),
    triggeredAt: nonNegativeInt(raw.trigger_time),
    orderExpiry: nonNegativeInt(raw.order_expiry),
    price: cleanUnsigned(raw.price),
    size: cleanUnsigned(raw.initial_base_amount),
    filled: cleanUnsigned(raw.filled_base_amount),
    remaining: cleanUnsigned(raw.remaining_base_amount),
    status,
    createdAt: nonNegativeInt(raw.created_at) ?? nonNegativeInt(raw.timestamp),
  };
}

function projectAsset(raw: LighterAccountAsset): LighterTradingAsset | null {
  const balance = cleanUnsigned(raw.balance);
  const locked = cleanUnsigned(raw.locked_balance);
  const marginBalance = cleanUnsigned(raw.margin_balance);
  // Surface any asset the account actually holds - spot balance, locked, or
  // posted margin. USDG and other collateral tokens live here, not in the
  // single perp `collateral` field.
  const hasHolding = isNonZero(balance) || isNonZero(locked) || isNonZero(marginBalance);
  if (balance === null || !hasHolding) return null;
  let available: string | null = balance;
  if (locked !== null && isNonZero(locked)) {
    available = subtractUnsignedDecimals(balance, locked);
  }
  return {
    assetId: raw.asset_id,
    symbol: providerSymbol(raw.symbol, raw.asset_id),
    balance,
    available,
    marginMode: raw.margin_mode === "enabled" || raw.margin_mode === "disabled"
      ? raw.margin_mode
      : null,
  };
}

function accountIndexOf(account: LighterAccount): number | null {
  const value = account.index ?? account.account_index;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}

export function findOwningLighterAccount(
  accounts: readonly LighterAccount[],
  accountIndex: number,
): LighterAccount | null {
  return accounts.find((row) => accountIndexOf(row) === accountIndex) ?? null;
}

export function resolveUniqueLighterAccountIndex(
  scopes: readonly { readonly accountIndex: number }[],
): number | null {
  const accountIndexes = new Set(scopes.map((scope) => scope.accountIndex));
  return accountIndexes.size === 1 ? [...accountIndexes][0]! : null;
}

async function symbolResolver(
  environment: LighterEnvironment,
  signal?: AbortSignal,
): Promise<(marketId: number) => string> {
  try {
    const markets = await readLighterTradingMarketList(
      environment,
      undefined,
      undefined,
      signal,
    );
    const byId = new Map(markets.markets.map((market) => [market.marketId, market.symbol]));
    return (marketId) => byId.get(marketId) ?? `#${marketId}`;
  } catch (cause) {
    // Symbols are decoration: a failed market list downgrades labels to
    // `#id`. An abort is not decoration, so it keeps propagating.
    throwIfAborted(signal);
    if (isAbortError(cause)) throw cause;
    return (marketId) => `#${marketId}`;
  }
}

function unavailable(
  environment: LighterEnvironment,
  now: () => number,
  reason: LighterTradingAccountUnavailableReason,
): LighterTradingAccount {
  return {
    environment,
    retrievedAt: now(),
    status: "unavailable",
    unavailableReason: reason,
    accountIndex: null,
    openOrdersAvailable: false,
    openOrdersTruncated: false,
    summary: null,
    assets: [],
    positions: [],
    marginTerms: [],
    exchangeFees: null,
    openOrders: [],
  };
}

/**
 * Reads the authenticated Light it up account panel. The owning account is
 * resolved from the session wallet and its unlocked trading scope; legacy
 * unscoped reads require exactly one account. The renderer never supplies an
 * account identity and never receives auth tokens. Positions and balances come
 * from the public account-index read; open orders use a short-lived read-only
 * auth derived in the main process. When no unlocked trading scope exists (no
 * onboarded account or a locked vault) it returns a real "unavailable" status,
 * never fabricated positions.
 */
export interface LighterTradingAccountProjectionInput {
  readonly environment: LighterEnvironment;
  readonly accountIndex: number;
  readonly account: LighterAccount | null;
  readonly orders: readonly LighterAccountOrder[];
  readonly ordersNextCursor?: string;
  readonly openOrdersAvailable: boolean;
  readonly openOrdersUnavailableReason?: "no_read_auth" | "read_failed";
  /** The account's own tier; absent or null when it could not be read. */
  readonly exchangeFees?: LighterTradingExchangeFees | null;
  readonly symbolFor: (marketId: number) => string;
  readonly now: () => number;
}

/**
 * Pure projection of a raw Lighter account and its active orders into the
 * renderer-safe DTO. Kept free of network, vault, and signer access so it can be
 * unit-tested directly; the live read wraps it with the real IO.
 */
export function projectLighterTradingAccount(
  input: LighterTradingAccountProjectionInput,
): LighterTradingAccount {
  const positions = (input.account?.positions ?? [])
    .map((row) => projectPosition(row, input.symbolFor))
    .filter((row): row is LighterTradingPosition => row !== null)
    .slice(0, MAX_ROWS);
  const marginTerms = (input.account?.positions ?? [])
    .map(projectMarginTerm)
    .filter((row): row is LighterTradingMarginTerm => row !== null)
    .slice(0, MAX_ROWS);
  const assets = (input.account?.assets ?? [])
    .map(projectAsset)
    .filter((row): row is LighterTradingAsset => row !== null)
    .slice(0, MAX_ROWS);
  const openOrders = input.openOrdersAvailable
    ? input.orders
        .map((row) => projectOrder(row, input.accountIndex, input.symbolFor))
        .filter((row): row is LighterTradingOpenOrder => row !== null)
        .slice(0, MAX_ROWS)
    : [];
  const openOrdersTruncated = input.openOrdersAvailable
    && (
      input.orders.length > MAX_ROWS
      || (
        typeof input.ordersNextCursor === "string"
        && input.ordersNextCursor.trim().length > 0
      )
    );

  const unrealizedPnl = positions.reduce<DecimalParts | null>((sum, position) => {
    if (position.unrealizedPnl === null) return sum;
    const value = decimalParts(position.unrealizedPnl);
    return value === null ? sum : addDecimalParts(sum, value);
  }, null);

  return {
    environment: input.environment,
    retrievedAt: input.now(),
    status: "ready",
    unavailableReason: null,
    accountIndex: input.accountIndex,
    openOrdersAvailable: input.openOrdersAvailable,
    ...(input.openOrdersAvailable || input.openOrdersUnavailableReason === undefined
      ? {}
      : { openOrdersUnavailableReason: input.openOrdersUnavailableReason }),
    openOrdersTruncated,
    summary: {
      collateral: cleanDecimal(input.account?.collateral),
      availableBalance: cleanDecimal(input.account?.available_balance),
      unrealizedPnl: unrealizedPnl === null ? null : formatDecimal(unrealizedPnl),
    },
    assets,
    positions,
    marginTerms,
    exchangeFees: input.exchangeFees ?? ASSUMED_CEILING_FEES,
    openOrders,
  };
}

export async function readLighterTradingAccount(
  environment: LighterEnvironment,
  client: LighterTradingAccountClient = getLighterClient(),
  now: () => number = Date.now,
  signal?: AbortSignal,
  sessionId?: string,
  readOpenings: typeof readLighterPositionOpenings = readLighterPositionOpenings,
): Promise<LighterTradingAccount> {
  throwIfAborted(signal);
  const scopes = await listUnlockedLighterTradingCredentialScopes(environment);
  if (scopes.length === 0) {
    // The scope list is empty for two different reasons and the person needs
    // to be told which: a locked vault is one unlock away, while an
    // un-onboarded account needs a trading key. Reading the session's lock
    // state (never the password itself) is what separates them.
    return unavailable(
      environment,
      now,
      requireUnlockedMasterPassword().ok ? "not_onboarded" : "locked_vault",
    );
  }
  // Session-bound reads resolve public wallet ownership. Legacy readers may
  // select only one distinct account; multiple keys for it are equivalent.
  const accountIndex = sessionId === undefined
    ? resolveUniqueLighterAccountIndex(scopes)
    : await resolveLighterSessionAccount({ sessionId, environment, signal });
  if (accountIndex === null) return unavailable(environment, now, "ambiguous_account");
  if (!scopes.some((scope) => scope.accountIndex === accountIndex)) {
    return unavailable(environment, now, "not_onboarded");
  }
  throwIfAborted(signal);

  const symbolFor = await symbolResolver(environment, signal);
  const accountResponse = await client.getAccount(environment, {
    by: "index",
    value: accountIndex,
  }, { signal });
  const account = findOwningLighterAccount(accountResponse.accounts, accountIndex);
  if (account === null) {
    // The provider answered without the account the local credential is bound
    // to. Nothing local can fix that, so it is a provider condition.
    throw new LighterTradingReadError("provider_unavailable");
  }

  let orders: readonly LighterAccountOrder[] = [];
  let ordersNextCursor: string | undefined;
  let openOrdersAvailable = false;
  let openOrdersUnavailableReason: "no_read_auth" | "read_failed" = "no_read_auth";
  const auth = await resolveLighterReadOnlyAccountAuth(environment, accountIndex);
  // Alongside the orders read, not after it: the tier is what the ticket sizes
  // every order's fee against.
  const exchangeFeesRead = auth === null ? Promise.resolve(null) : readExchangeFees(client, environment, accountIndex, auth);
  if (auth !== null) {
    try {
      const ordersResponse = await client.getAccountActiveOrders(
        environment,
        { accountIndex },
        auth,
        { signal },
      );
      orders = ordersResponse.orders;
      ordersNextCursor = ordersResponse.next_cursor;
      openOrdersAvailable = true;
    } catch (cause) {
      // A cancelled read is the caller's own event, not a degraded panel:
      // publishing an "open orders unavailable" snapshot for it would be a
      // lie. Everything else stays a bounded, cause-free warning because
      // provider errors may echo request context.
      throwIfAborted(signal);
      if (isAbortError(cause)) throw cause;
      log.warn("[lighter-trading] active orders read failed", { environment, accountIndex });
      openOrdersUnavailableReason = "read_failed";
    }
  }

  const exchangeFees = await exchangeFeesRead;
  throwIfAborted(signal);

  const projected = projectLighterTradingAccount({
    environment,
    accountIndex,
    account,
    orders,
    ordersNextCursor,
    openOrdersAvailable,
    openOrdersUnavailableReason,
    exchangeFees,
    symbolFor,
    now,
  });
  return withOpenings(projected, await readOpenings({
    environment,
    accountIndex,
    positions: projected.positions,
  }));
}

/**
 * The positions with the opening times Desktop's own fill ledger accounts
 * for; every other position keeps `openedAt: null`. The reader never throws,
 * so an unreadable ledger leaves the read exactly as Lighter answered it.
 */
export function withOpenings(
  account: LighterTradingAccount,
  openings: ReadonlyMap<number, string>,
): LighterTradingAccount {
  if (openings.size === 0) return account;
  return {
    ...account,
    positions: account.positions.map((position) => ({
      ...position,
      openedAt: openings.get(position.marketId) ?? null,
    })),
  };
}

/** The account's own exchange fee tier, or null when it cannot be read. Never throws. */
async function readExchangeFees(
  client: LighterTradingAccountClient,
  environment: LighterEnvironment,
  accountIndex: number,
  auth: NonNullable<Awaited<ReturnType<typeof resolveLighterReadOnlyAccountAuth>>>,
): Promise<LighterTradingExchangeFees | null> {
  if (client.getAccountLimits === undefined) return null;
  try {
    const readAtMs = Date.now();
    const limits = await client.getAccountLimits(environment, { accountIndex }, auth);
    const makerTicks = feeTick(limits.current_maker_fee_tick);
    const takerTicks = feeTick(limits.current_taker_fee_tick);
    if (limits.code !== 200 || makerTicks === null || takerTicks === null) return null;
    // LIGHTER_DESK_PREWARM: this panel read, already made with this account's
    // own read-only auth, stands in for the next desk preview's tier read
    // while it is young. No-op while the switch is OFF.
    recordLighterDeskPanelAccountLimits({ environment, accountIndex, response: limits, atMs: readAtMs });
    return { makerTicks, takerTicks, source: "account" };
  } catch {
    log.warn("[lighter-trading] account fee tier read failed", { environment, accountIndex });
    return null;
  }
}

/**
 * Which side of a trade the account was on, from the record's own party ids.
 * Null when it is on neither (a foreign row) or both (self-trade: no single
 * side to report).
 */
function fillSideForAccount(trade: LighterTrade, accountIndex: number): "buy" | "sell" | null {
  const isAsk = trade.ask_account_id === accountIndex;
  const isBid = trade.bid_account_id === accountIndex;
  if (isAsk === isBid) return null;
  return isAsk ? "sell" : "buy";
}

function projectLighterTradingFill(
  trade: LighterTrade,
  accountIndex: number,
  symbolFor: (marketId: number) => string,
): LighterTradingFill | null {
  const side = fillSideForAccount(trade, accountIndex);
  const size = cleanUnsigned(trade.size);
  const price = cleanUnsigned(trade.price);
  const tradeId = typeof trade.trade_id_str === "string" && trade.trade_id_str.length > 0
    ? cleanBoundedText(trade.trade_id_str, 128)
    : Number.isSafeInteger(trade.trade_id) ? String(trade.trade_id) : null;
  const rawOrderId = side === "sell" ? trade.ask_id_str : trade.bid_id_str;
  const numericOrderId = side === "sell" ? trade.ask_id : trade.bid_id;
  const orderId = typeof rawOrderId === "string" && rawOrderId.length > 0
    ? cleanBoundedText(rawOrderId, 128)
    : Number.isSafeInteger(numericOrderId) ? String(numericOrderId) : null;
  if (
    side === null || size === null || price === null || tradeId === null || orderId === null
    || !Number.isSafeInteger(trade.market_id) || trade.market_id < 0
    || !Number.isSafeInteger(trade.timestamp) || trade.timestamp < 0
  ) return null;
  return {
    tradeId,
    orderId,
    marketId: trade.market_id,
    symbol: providerSymbol(symbolFor(trade.market_id), trade.market_id),
    side,
    // The ask is the maker exactly when `is_maker_ask`; the account is the ask when it sold.
    role: (side === "sell") === trade.is_maker_ask ? "maker" : "taker",
    type: cleanBoundedText(trade.type, 32) ?? "trade",
    size,
    price,
    value: cleanUnsigned(trade.usd_amount),
    // Realized PnL for the account is on ITS side of the fill; the other
    // field is the counterparty's (see the LighterTrade descriptor).
    realizedPnl: cleanDecimal(side === "sell" ? trade.ask_account_pnl : trade.bid_account_pnl),
    timestamp: trade.timestamp,
  };
}

export function projectLighterTradingFills(input: {
  environment: LighterEnvironment;
  accountIndex: number;
  trades: readonly LighterTrade[];
  truncated?: boolean;
  symbolFor: (marketId: number) => string;
  now: () => number;
}): LighterTradingFills {
  const fills: LighterTradingFill[] = [];
  for (const trade of input.trades) {
    const fill = projectLighterTradingFill(trade, input.accountIndex, input.symbolFor);
    if (fill !== null) fills.push(fill);
    if (fills.length === LIGHTER_TRADING_FILLS_MAX) break;
  }
  fills.sort((a, b) => b.timestamp - a.timestamp);
  return {
    environment: input.environment,
    retrievedAt: input.now(),
    accountIndex: input.accountIndex,
    available: true,
    truncated: input.truncated ?? false,
    fills,
  };
}

/**
 * The account's recent fills, projected renderer-safe. Same scope and
 * account resolution as the account read; the trades endpoint always needs
 * the derived read-only authorization, so no auth means `available: false`
 * rather than an error.
 */
export async function readLighterTradingFills(
  environment: LighterEnvironment,
  limit: number = 50,
  client: LighterTradingFillsClient = getLighterClient(),
  now: () => number = Date.now,
  signal?: AbortSignal,
  sessionId?: string,
): Promise<LighterTradingFills> {
  throwIfAborted(signal);
  const unavailable = (accountIndex: number | null): LighterTradingFills => ({
    environment,
    retrievedAt: now(),
    accountIndex,
    available: false,
    truncated: false,
    fills: [],
  });
  const scopes = await listUnlockedLighterTradingCredentialScopes(environment);
  if (scopes.length === 0) return unavailable(null);
  const accountIndex = sessionId === undefined
    ? resolveUniqueLighterAccountIndex(scopes)
    : await resolveLighterSessionAccount({ sessionId, environment, signal });
  if (accountIndex === null) return unavailable(null);
  if (!scopes.some((scope) => scope.accountIndex === accountIndex)) return unavailable(null);
  throwIfAborted(signal);
  const auth = await resolveLighterReadOnlyAccountAuth(environment, accountIndex);
  if (auth === null) return unavailable(accountIndex);

  const symbolFor = await symbolResolver(environment, signal);
  const response = await client.getAccountTrades(
    environment,
    { accountIndex, limit, sortBy: "timestamp" },
    auth,
    { signal },
  );
  return projectLighterTradingFills({
    environment,
    accountIndex,
    trades: response.trades,
    // A full bounded page is conservatively incomplete even if the provider
    // omitted its cursor; otherwise a busy account could under-size TP/SL.
    truncated: (response.next_cursor?.trim().length ?? 0) > 0 || response.trades.length >= limit,
    symbolFor,
    now,
  });
}
