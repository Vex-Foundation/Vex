/**
 * Words and figures for the Market overview page and its chat cards.
 */

import type { MarketVenue, UnavailableReason } from "@vex-lib/market-overview/ticker.js";
import { formatPercentDelta, formatTokenPriceUsd } from "../../../lib/format.js";

export const VENUE_NAMES: Readonly<Record<MarketVenue, string>> = {
  "binance-spot": "Binance spot",
  "binance-usdm": "Binance futures",
  bybit: "Bybit",
  okx: "OKX",
  lighter: "Lighter",
  hyperliquid: "Hyperliquid",
};

export function venueName(venue: MarketVenue): string {
  return VENUE_NAMES[venue];
}

/** Why a venue is missing, as a sentence ending: "Bybit {reason}." */
export function unavailableWords(reason: UnavailableReason | undefined, retryAfterSeconds?: number): string {
  switch (reason) {
    case "geo_blocked":
      return "refuses requests from this location";
    case "rate_limited":
      return retryAfterSeconds === undefined
        ? "is limiting requests right now"
        : `is limiting requests; Vex asks again in about ${String(retryAfterSeconds)} seconds`;
    case "timeout":
      return "did not answer in time";
    case "network":
      return "could not be reached from this machine";
    case "http":
      return "answered with an error";
    case "invalid":
      return "answered in a shape Vex could not read";
    default:
      return "did not answer";
  }
}

/** A price of one unit: `$46012.50`, `$0.0000036120`. */
export function priceText(price: number): string {
  return formatTokenPriceUsd(price);
}

export function changeText(changePct: number): string {
  return formatPercentDelta(changePct);
}

/** The direction a change reads in the trading colours; none for flat. */
export function changeDirection(changePct: number): "up" | "down" | undefined {
  if (!Number.isFinite(changePct) || Math.abs(changePct) < 0.01) return undefined;
  return changePct > 0 ? "up" : "down";
}

/** 24 hour volume, compact: `$1.2B`, `$45.3M`, `$980K`. */
export function volumeText(volumeUsd: number): string {
  if (!Number.isFinite(volumeUsd)) return "-";
  const abs = Math.abs(volumeUsd);
  if (abs >= 1e9) return `$${(volumeUsd / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `$${(volumeUsd / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `$${(volumeUsd / 1e3).toFixed(0)}K`;
  return `$${volumeUsd.toFixed(0)}`;
}

/** "Hyperliquid kPEPE", the market a row's figures come from. */
export function marketWords(venue: MarketVenue, symbol: string): string {
  return `${venueName(venue)} ${symbol}`;
}
