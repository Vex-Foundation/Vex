/**
 * The words a fired price alert is shown in (F01), shared by main's OS
 * notification and the renderer's in-app notice so the two never disagree.
 *
 * A token's prices are USD and written with `$`. A Lighter market's are in its
 * own quote asset (USDC on Core perps, USDG on RHC perps, the pair's quote on
 * spot) and NEVER carry `$`: USDC and USDG are not USD. A verified bundled
 * market ("1000PEPE") states its unit ("per 1,000 PEPE").
 *
 * Pure: no Electron, no DOM. Prices stay the exact decimal text the engine
 * recorded; only very long fractions are cut for display, never rounded up.
 */

import { chainDisplayBySlug } from "./chains/display.js";
import type { AlertAssetKind, PriceAlertCondition } from "./schemas/alerts.js";

/** The OS notification body while the vault is locked: no token, no price. */
export const LOCKED_PRICE_ALERT_BODY = "A price alert fired. Unlock Vex to see it.";

/** The OS notification title. */
export const PRICE_ALERT_TITLE = "Vex price alert";

/** Fraction digits shown for a price at or above 1; below 1, enough to see it move. */
const MAX_FRACTION_DIGITS = 6;
const MAX_SMALL_FRACTION_DIGITS = 10;

/** "3500.123456789" -> "3500.123456"; "0.000012345678901" -> "0.0000123456"; integers as they are. */
export function formatAlertPrice(decimal: string): string {
  const [whole = decimal, fraction] = decimal.split(".");
  if (fraction === undefined || fraction === "") return whole;
  const cap = whole === "0" ? MAX_SMALL_FRACTION_DIGITS : MAX_FRACTION_DIGITS;
  const kept = fraction.slice(0, cap).replace(/0+$/, "");
  return kept === "" ? whole : `${whole}.${kept}`;
}

/** The chain as people say it: "Base", "Solana", else the slug as written. */
export function alertChainName(slug: string): string {
  if (slug === "solana") return "Solana";
  return chainDisplayBySlug(slug).name;
}

/**
 * What an alert or a followed row is on. The Lighter fields are optional so a
 * token caller can pass what it has; a missing kind is a token.
 */
export interface AlertAssetWords {
  readonly label: string;
  readonly chain: string;
  readonly assetKind?: AlertAssetKind;
  readonly quoteAsset?: string | null;
  readonly bundleSize?: number | null;
}

export function isLighterAsset(asset: AlertAssetWords): boolean {
  return asset.assetKind === "lighter_perp" || asset.assetKind === "lighter_spot";
}

/** "Core" or "RHC" for a Lighter environment. */
export function lighterEnvironmentLabel(environment: string): string {
  return environment === "rhc" ? "RHC" : environment === "core" ? "Core" : environment;
}

/** Where it trades: "Base", "Solana", "Lighter RHC". */
export function alertPlaceName(asset: AlertAssetWords): string {
  return isLighterAsset(asset) ? `Lighter ${lighterEnvironmentLabel(asset.chain)}` : alertChainName(asset.chain);
}

/** What it is: "WETH", "BTC perp", "ETH/USDG spot". */
export function alertAssetName(asset: AlertAssetWords): string {
  if (asset.assetKind === "lighter_perp") return `${asset.label} perp`;
  if (asset.assetKind === "lighter_spot") return `${asset.label} spot`;
  return asset.label;
}

/**
 * "per 1,000 PEPE" on a verified bundled Lighter market, else `null`. The base
 * is the label after its bundle prefix ("1000PEPE" -> "PEPE").
 */
export function alertUnitWords(asset: AlertAssetWords): string | null {
  const size = asset.bundleSize ?? null;
  if (!isLighterAsset(asset) || size === null) return null;
  const prefix = String(size);
  const base = asset.label.startsWith(prefix) && asset.label.length > prefix.length
    ? asset.label.slice(prefix.length)
    : asset.label;
  return `per ${size.toLocaleString("en-US")} ${base}`;
}

/** A price in the asset's own terms: "$3500.25" on a token, "100000 USDG" on Lighter. */
export function alertPriceWords(price: string, asset: AlertAssetWords): string {
  const shown = formatAlertPrice(price);
  if (!isLighterAsset(asset)) return `$${shown}`;
  return `${shown} ${asset.quoteAsset ?? ""}`.trimEnd();
}

const TOKEN: AlertAssetWords = { label: "", chain: "" };

/**
 * The condition in words, with its level: "above $4000", "falls 5%"; on a
 * Lighter market "above 100000 USDG", and on a bundled one "above 0.004 USDC
 * per 1,000 PEPE".
 */
export function alertConditionWords(
  condition: PriceAlertCondition,
  value: string,
  asset: AlertAssetWords = TOKEN,
): string {
  const unit = alertUnitWords(asset);
  const level = `${alertPriceWords(value, asset)}${unit === null ? "" : ` ${unit}`}`;
  switch (condition) {
    case "above":
      return `above ${level}`;
    case "below":
      return `below ${level}`;
    case "rises_pct":
      return `rises ${formatAlertPrice(value)}%`;
    case "falls_pct":
      return `falls ${formatAlertPrice(value)}%`;
  }
}

export interface FiredAlertWords extends AlertAssetWords {
  readonly condition: PriceAlertCondition;
  readonly value: string;
  readonly triggeredPrice: string;
  readonly note: string | null;
}

/**
 * One sentence for a fired alert: "WETH on Base went above $4000, at
 * $4012.5." A percentage alert names the move: "WETH on Base rose 5%, at
 * $3675." A Lighter market names its venue, environment, product and quote
 * asset: "BTC perp on Lighter RHC went above 100000 USDG, at 100012 USDG."; a
 * bundled one ends with its unit: "... at 0.0041 USDC (per 1,000 PEPE)." The
 * note, when there is one, follows on its own.
 */
export function firedAlertSentence(alert: FiredAlertWords): string {
  const where = `${alertAssetName(alert)} on ${alertPlaceName(alert)}`;
  const at = alertPriceWords(alert.triggeredPrice, alert);
  const level = formatAlertPrice(alert.value);
  const levelPrice = alertPriceWords(alert.value, alert);
  const unit = alertUnitWords(alert);
  const end = unit === null ? "." : ` (${unit}).`;
  const head = (() => {
    switch (alert.condition) {
      case "above":
        return `${where} went above ${levelPrice}, at ${at}${end}`;
      case "below":
        return `${where} went below ${levelPrice}, at ${at}${end}`;
      case "rises_pct":
        return `${where} rose ${level}%, at ${at}${end}`;
      case "falls_pct":
        return `${where} fell ${level}%, at ${at}${end}`;
    }
  })();
  return alert.note === null || alert.note.trim() === "" ? head : `${head} Note: ${alert.note.trim()}`;
}

// ── Followed wallets ────────────────────────────────────────────────

/** The OS notification body while the vault is locked: no address, no label, no count. */
export const LOCKED_WALLET_ACTIVITY_BODY = "A wallet you follow made new transactions. Unlock Vex to see it.";

/** The OS notification title. */
export const WALLET_ACTIVITY_TITLE = "Vex wallet activity";

/** What a followed-wallet notice says. Public facts only: no amount, no secret. */
export interface WalletActivityWords {
  readonly chain: string;
  readonly address: string;
  readonly label: string | null;
  readonly count: number;
  /** The count is a lower bound ("50+"). */
  readonly capped: boolean;
  /** The newest one's direction on EVM; `null` on Solana. */
  readonly direction: "sent" | "received" | "self" | null;
}

/** "0xd8dA...6045": an address short enough for a notice. */
export function shortWalletAddress(address: string): string {
  return address.length <= 13 ? address : `${address.slice(0, 6)}...${address.slice(-4)}`;
}

/** The user's label, else the short address. */
export function walletName(wallet: { readonly label: string | null; readonly address: string }): string {
  return wallet.label ?? shortWalletAddress(wallet.address);
}

const DIRECTION_WORDS = {
  sent: "the newest sent",
  received: "the newest received",
  self: "the newest to itself",
} as const;

/**
 * "Vitalik on Base: 3 new transactions, the newest received."
 * "0x1234...abcd on Solana: 50+ new transactions."
 */
export function walletActivitySentence(activity: WalletActivityWords): string {
  const count = activity.capped ? "50+" : String(activity.count);
  const noun = !activity.capped && activity.count === 1 ? "transaction" : "transactions";
  const direction = activity.direction === null ? "" : `, ${DIRECTION_WORDS[activity.direction]}`;
  return `${walletName(activity)} on ${alertChainName(activity.chain)}: ${count} new ${noun}${direction}.`;
}
