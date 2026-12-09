/**
 * THE PnL CARD'S FACTS for one open Lighter position (desktop's B3; VEX
 * Cloud's position card, #107). Pure: from the position row the account read
 * carried and that read's own time, never the clock at render.
 *
 * THE HONEST RULES (desktopUiUpdate.md, "Honest rules for Desktop's card"):
 *  - The PnL is Lighter's own `unrealizedPnl`, never one computed here.
 *  - The return is that PnL over the margin `positionMetrics` derives (the
 *    desk's own derivation, so card and table never disagree), and it says
 *    what it is measured against: "Return on margin" over an isolated
 *    position's allocation, "Return on initial margin" over a cross
 *    position's value x its fraction.
 *  - The mark is the one the PnL was read at: the read's value over its size,
 *    at the read's time. The desk's live mark moves on while the PnL does
 *    not, so pairing the two would print figures from two moments.
 *  - Funding so far is Lighter's `total_funding_paid_out`, a row of its own
 *    and only where Lighter sent it. Lighter books funding into realized PnL,
 *    so it is never in the uPnL, and nothing here adds it to anything.
 *  - "Open for" only where Desktop saw the position open (`openedAt`).
 *  - A missing figure is null, and the card says so; no estimate.
 */

import type { LighterTradingEnvironment } from "@shared/schemas/lighter-trading.js";
import { positionMetrics, type LighterPositionRow } from "../account-model.js";
import { signOf, signedAmount, type FigureSign } from "./pnl-card-words.js";

/** What the return is measured against. */
export type PnlCardBasis = "margin" | "initialMargin";

export interface PnlCardFacts {
  readonly environment: LighterTradingEnvironment;
  /** The settlement unit figures are in. */
  readonly unit: "USDC" | "USDG";
  readonly marketId: number;
  readonly symbol: string;
  readonly side: "long" | "short";
  readonly marginMode: "cross" | "isolated" | null;
  readonly leverage: number | null;
  readonly entryPrice: number | null;
  /** The mark the PnL was read at, with the read's time; null without one. */
  readonly mark: { readonly price: number; readonly at: number } | null;
  /** Lighter's unrealized PnL, the exact decimal; null when it sent none. */
  readonly pnl: string | null;
  /** The sign the formatted PnL shows ("+1.77" is up), null without a PnL. */
  readonly pnlSign: FigureSign | null;
  readonly margin: number | null;
  /** PnL over margin as a fraction; null without either. */
  readonly returnFraction: number | null;
  readonly basis: PnlCardBasis | null;
  /** Lighter's funding paid out, as it sent it; null when it sent none. */
  readonly fundingPaidOut: string | null;
  /** When Desktop saw the position open (ISO); null when it did not. */
  readonly openedAt: string | null;
  /** The account read's time: every figure here is as of this moment. */
  readonly asOf: number;
}

function finite(value: string | null): number | null {
  if (value === null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Which margin `positionMetrics` measured: the allocation (isolated) or value x fraction. */
function basisOf(position: LighterPositionRow, margin: number | null): PnlCardBasis | null {
  if (margin === null) return null;
  const allocated = finite(position.allocatedMargin);
  return position.marginMode !== "cross" && allocated !== null && allocated > 0 ? "margin" : "initialMargin";
}

export function pnlCardFacts(input: {
  readonly position: LighterPositionRow;
  readonly environment: LighterTradingEnvironment;
  /** The account read's `retrievedAt`. */
  readonly readAt: number;
}): PnlCardFacts {
  const { position } = input;
  // No live mark: the read's own mark, so the PnL and its mark are one moment.
  const metrics = positionMetrics(position, null);
  const pnl = finite(position.unrealizedPnl) === null ? null : position.unrealizedPnl;
  const margin = metrics.margin !== null && metrics.margin > 0 ? metrics.margin : null;
  const returnFraction = pnl === null || margin === null ? null : metrics.roe;
  return {
    environment: input.environment,
    unit: input.environment === "core" ? "USDC" : "USDG",
    marketId: position.marketId,
    symbol: position.symbol,
    side: position.side,
    marginMode: position.marginMode,
    leverage: metrics.leverage,
    entryPrice: finite(position.entryPrice),
    mark: metrics.mark === null || !(metrics.mark > 0) ? null : { price: metrics.mark, at: input.readAt },
    pnl,
    pnlSign: pnl === null ? null : signOf(signedAmount(pnl)),
    margin,
    returnFraction: returnFraction ?? null,
    basis: returnFraction === null ? null : basisOf(position, margin),
    fundingPaidOut: finite(position.fundingPaidOut) === null ? null : position.fundingPaidOut,
    openedAt: position.openedAt,
    asOf: input.readAt,
  };
}

/**
 * Whether the facts can make a picture: a picture leaves the app, so it needs
 * the whole result (a mark, Lighter's PnL and its return), never part of one.
 */
export function canDrawPicture(facts: PnlCardFacts): boolean {
  return facts.mark !== null && facts.pnl !== null && facts.returnFraction !== null && facts.basis !== null;
}
