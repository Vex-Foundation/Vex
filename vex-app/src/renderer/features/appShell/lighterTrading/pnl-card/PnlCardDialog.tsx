/**
 * THE PnL CARD of one open Lighter position (desktop's B3; VEX Cloud's
 * `PositionPnlCard`, #107), in the kit's dialog: 560 wide, the head band
 * with "PnL card" and the position's MAINNET and REAL FUNDS marks.
 *
 *  - Head: "Long BTC", then "10x isolated".
 *  - The return as the large signed figure, then the amount, then what the
 *    return is measured against ("Return on margin", or "Return on initial
 *    margin" for a cross position).
 *  - Rows: Entry, Mark at the read's time, Funding so far (only where
 *    Lighter sent it), Open for (only where Desktop saw it open).
 *  - A line saying the PnL is Lighter's and funding is not in it.
 *  - "Include the amount", off by default, and "Save picture".
 *
 * Gain and loss inks only on the trading figures (`[data-trade]`): the
 * return and the amount. Funding is Lighter's figure with Lighter's sign and
 * takes no ink. Every figure is `pnl-card-facts.ts`'s; a missing one is said
 * in words, never estimated. The card READS: nothing on it trades, and the
 * picture is drawn and saved by the caller (`savePicture`).
 */

import { useState, type JSX } from "react";
import type { LighterTradingEnvironment } from "@shared/schemas/lighter-trading.js";
import { Button } from "../../../../components/ui/button.js";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../../components/ui/dialog.js";
import { MainnetMark, Tag } from "../../../../components/ui/stamp.js";
import type { LighterPositionRow } from "../account-model.js";
import { NO_VALUE } from "../format.js";
import { canDrawPicture, pnlCardFacts, type PnlCardFacts } from "./pnl-card-facts.js";
import {
  headFacets,
  markAtText,
  openFor,
  plainAmount,
  PNL_CARD_WORDS,
  priceText,
  returnText,
  signedAmount,
  signOf,
} from "./pnl-card-words.js";

/** What saving the picture came to; the card says it. */
export type PnlPictureSaveOutcome = "saved" | "cancelled" | "draw_failed" | "save_failed";

export interface PnlCardDialogProps {
  /** The position as the latest account read carries it; null once it is gone from the read. */
  readonly position: LighterPositionRow | null;
  readonly environment: LighterTradingEnvironment;
  /** The account read's `retrievedAt`: every figure is as of this moment. */
  readonly readAt: number;
  readonly onClose: () => void;
  /** Draws the picture and saves it through the native dialog. */
  readonly savePicture: (facts: PnlCardFacts, includeAmount: boolean) => Promise<PnlPictureSaveOutcome>;
  /** The reader's clock, for the mark's day; injectable for tests. */
  readonly now?: () => number;
}

export function PnlCardDialog({
  position,
  environment,
  readAt,
  onClose,
  savePicture,
  now = Date.now,
}: PnlCardDialogProps): JSX.Element {
  const facts = position === null ? null : pnlCardFacts({ position, environment, readAt });
  const [head, terms] = facts === null
    ? [PNL_CARD_WORDS.key, null]
    : headFacets({ side: facts.side, symbol: facts.symbol, leverage: facts.leverage, marginMode: facts.marginMode });
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent
        kicker={PNL_CARD_WORDS.key}
        tag={(
          <>
            <MainnetMark />
            <Tag quiet>{PNL_CARD_WORDS.realFunds}</Tag>
          </>
        )}
        data-vex-area="pnl-card"
      >
        <DialogHeader className="vex-pnl-card__head">
          <DialogTitle>{head}</DialogTitle>
          <DialogDescription className="vex-pnl-card__terms">
            {terms ?? (facts === null ? PNL_CARD_WORDS.closed : "")}
          </DialogDescription>
        </DialogHeader>
        {facts === null ? null : <PnlCardBody facts={facts} now={now()} savePicture={savePicture} />}
      </DialogContent>
    </Dialog>
  );
}

function PnlCardBody({
  facts,
  now,
  savePicture,
}: {
  readonly facts: PnlCardFacts;
  readonly now: number;
  readonly savePicture: PnlCardDialogProps["savePicture"];
}): JSX.Element {
  const returnFigure = facts.returnFraction === null ? null : returnText(facts.returnFraction);
  const amount = facts.pnl === null ? null : `${signedAmount(facts.pnl)} ${facts.unit}`;
  const openedFor = facts.openedAt === null ? null : openFor(facts.openedAt, facts.asOf);
  return (
    <>
      <DialogBody className="vex-pnl-card__body">
        <div className="vex-pnl-card__hero">
          {returnFigure === null ? null : (
            <p className="vex-pnl-card__figure" data-trade={signOf(returnFigure)} data-testid="pnl-card-return">
              {returnFigure}
            </p>
          )}
          {amount === null ? (
            <p className="vex-pnl-card__said" role="note">{PNL_CARD_WORDS.noPnl}</p>
          ) : (
            <p className="vex-pnl-card__amount" data-trade={facts.pnlSign ?? undefined} data-testid="pnl-card-amount">
              {amount}
            </p>
          )}
          {facts.basis === null ? (
            amount === null ? null : <p className="vex-pnl-card__said" role="note">{PNL_CARD_WORDS.noReturn}</p>
          ) : (
            <p className="vex-pnl-card__basis">{PNL_CARD_WORDS.basis[facts.basis]}</p>
          )}
        </div>
        <dl className="vex-pnl-card__rows">
          <div>
            <dt>{PNL_CARD_WORDS.entry}</dt>
            <dd>{facts.entryPrice === null ? NO_VALUE : priceText(facts.entryPrice)}</dd>
          </div>
          <div>
            <dt>{PNL_CARD_WORDS.mark}</dt>
            <dd>{facts.mark === null ? PNL_CARD_WORDS.noMark : markAtText(facts.mark.price, facts.mark.at, now)}</dd>
          </div>
          {facts.fundingPaidOut === null ? null : (
            <div>
              <dt>{PNL_CARD_WORDS.funding}</dt>
              <dd>{`${plainAmount(facts.fundingPaidOut)} ${facts.unit}`}</dd>
            </div>
          )}
          {openedFor === null ? null : (
            <div>
              <dt>{PNL_CARD_WORDS.open}</dt>
              <dd>{openedFor}</dd>
            </div>
          )}
        </dl>
        {facts.pnl === null ? null : <p className="vex-pnl-card__note">{PNL_CARD_WORDS.pnlNote}</p>}
      </DialogBody>
      {canDrawPicture(facts) ? <SavePicture facts={facts} savePicture={savePicture} /> : null}
    </>
  );
}

/**
 * The foot: "Include the amount" (unticked: the picture shows the return
 * only) and "Save picture", an outline key. Saving says how it went; a
 * cancelled save dialog says nothing.
 */
function SavePicture({
  facts,
  savePicture,
}: {
  readonly facts: PnlCardFacts;
  readonly savePicture: PnlCardDialogProps["savePicture"];
}): JSX.Element {
  const [include, setInclude] = useState(false);
  const [saving, setSaving] = useState(false);
  const [outcome, setOutcome] = useState<PnlPictureSaveOutcome | null>(null);
  const save = (): void => {
    setSaving(true);
    setOutcome(null);
    savePicture(facts, include)
      .then(setOutcome, () => setOutcome("save_failed"))
      .finally(() => setSaving(false));
  };
  const said = outcome === "saved"
    ? PNL_CARD_WORDS.saved
    : outcome === "draw_failed"
      ? PNL_CARD_WORDS.pictureFailed
      : outcome === "save_failed"
        ? PNL_CARD_WORDS.saveFailed
        : null;
  return (
    <DialogFooter className="vex-pnl-card__foot">
      <label className="vex-pnl-card__include">
        <input
          type="checkbox"
          checked={include}
          onChange={(event) => setInclude(event.target.checked)}
        />
        {PNL_CARD_WORDS.includeAmount}
      </label>
      <span className="vex-pnl-card__status" role="status" aria-live="polite" data-failed={outcome === "draw_failed" || outcome === "save_failed" ? "" : undefined}>
        {said}
      </span>
      <Button variant="ghost" onClick={save} disabled={saving} aria-busy={saving || undefined}>
        {saving ? PNL_CARD_WORDS.saving : PNL_CARD_WORDS.save}
      </Button>
    </DialogFooter>
  );
}
