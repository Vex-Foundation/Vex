/**
 * Where a position's PnL card opens from its row (the Lighter desk's
 * positions table and Portfolio's): the card follows the LATEST account read,
 * found again by market and side on every render, so it refreshes with the
 * read and says "closed" once the position leaves it. Saving the picture
 * draws it here and hands the bytes to main's save dialog. Nothing here
 * trades: the card reads one position.
 */

import type { JSX } from "react";
import type { LighterTradingAccount } from "@shared/schemas/lighter-trading.js";
import { savePicture } from "../../../../lib/api/pictures.js";
import type { LighterPositionRow } from "../account-model.js";
import type { PnlCardFacts } from "./pnl-card-facts.js";
import { pictureFileName } from "./pnl-card-words.js";
import { PnlCardDialog, type PnlPictureSaveOutcome } from "./PnlCardDialog.js";
import { drawPnlPicture } from "./pnl-picture.js";

/** Which position's card is open: Lighter holds one position per market. */
export interface PnlCardTarget {
  readonly marketId: number;
  readonly side: "long" | "short";
}

export function pnlCardTarget(position: LighterPositionRow): PnlCardTarget {
  return { marketId: position.marketId, side: position.side };
}

/** Draws the picture, then saves it through main's native dialog. */
export async function savePnlPicture(facts: PnlCardFacts, includeAmount: boolean): Promise<PnlPictureSaveOutcome> {
  let bytes: Uint8Array;
  try {
    bytes = await drawPnlPicture(facts, { includeAmount });
  } catch {
    return "draw_failed";
  }
  const result = await savePicture({ bytes, suggestedName: pictureFileName(facts.symbol, facts.side) });
  return result.ok ? result.data.outcome : "save_failed";
}

export function PnlCardHost({
  account,
  target,
  onClose,
  save = savePnlPicture,
}: {
  readonly account: LighterTradingAccount;
  readonly target: PnlCardTarget | null;
  readonly onClose: () => void;
  readonly save?: typeof savePnlPicture;
}): JSX.Element | null {
  if (target === null) return null;
  const position = account.positions.find(
    (row) => row.marketId === target.marketId && row.side === target.side,
  ) ?? null;
  return (
    <PnlCardDialog
      position={position}
      environment={account.environment}
      readAt={account.retrievedAt}
      onClose={onClose}
      savePicture={save}
    />
  );
}
