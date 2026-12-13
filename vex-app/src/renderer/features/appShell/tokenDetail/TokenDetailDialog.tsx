/**
 * THE TOKEN MODAL: one token's figures and three quiet keys, opened from a
 * heatmap tile, a mover row or a watchlist row (docs/design/H3-DESKTOP.md
 * section 4.15).
 *
 * It shows only what the page that opened it already holds: the caller turns
 * its own row into a `TokenDetail`, so the modal reads nothing and fetches
 * nothing. A figure the row does not carry is left out, never guessed.
 *
 * Keys, none of which moves money: Open in Lookup (when the page can), the
 * watchlist key (Add to watchlist, or In watchlist with Remove beside it),
 * and Ask Vex, which writes "Tell me about BTC today" into a new chat's
 * composer and sends nothing (`ask-vex-draft.ts`).
 *
 * The kit's dialog (`components/ui/dialog.tsx`): the native modal traps
 * focus; Close in the head band, Esc and a click outside close it, and focus
 * goes back to what opened it. No inline style: the change chip wears its
 * scale step as `data-heat`.
 */

import type { JSX, ReactNode } from "react";
import { Button } from "../../../components/ui/button.js";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "../../../components/ui/dialog.js";
import { clockFromMs } from "../book/portfolio/portfolio-format.js";
import { changeText, volumeText } from "../marketOverview/overview-format.js";
import { HEAT_STEP_INK, heatStep } from "../marketOverview/heat-scale.js";
import { askVexDraft, tokenQuestion } from "./ask-vex-draft.js";
import type { PriceParts } from "../../../lib/price-subscript.js";
import { useWatchToggle, type WatchTarget, type WatchToggle } from "./useWatchToggle.js";

export interface TokenDetailVenue {
  readonly name: string;
  /** Its own figure when the row has one ("$96412.50, deepest"), else null. */
  readonly figure: string | null;
}

/** One token as the page that opened the modal holds it. */
export interface TokenDetail {
  readonly ticker: string;
  /** The token's own name, when the row carries one. */
  readonly name: string | null;
  /** Where the figures come from: "Binance futures BTCUSDT, perpetual". */
  readonly source: string;
  readonly price: PriceParts | null;
  readonly changePct: number | null;
  readonly volume24hUsd: number | null;
  /** Share of the most traded volume shown, 0 to 1, on the heatmap. */
  readonly share: number | null;
  readonly venues: readonly TokenDetailVenue[];
  /** One line under the venues: how far apart their prices are. */
  readonly venuesNote: string | null;
  readonly high24h: PriceParts | null;
  readonly low24h: PriceParts | null;
  /** When the figures were read, ms since epoch. */
  readonly updatedAt: number | null;
}

export interface TokenDetailDialogProps {
  /** The token on show, or null while the modal is closed. */
  readonly detail: TokenDetail | null;
  readonly onClose: () => void;
  readonly watch: WatchToggle | null;
  /** Switch to the Lookup tab on this token; absent where no Lookup is near. */
  readonly onOpenLookup?: (() => void) | undefined;
  /** Where the head band says the modal belongs: "Overview", "Watchlist". */
  readonly kicker: string;
}

function Figure({ label, children, testId }: { readonly label: string; readonly children: ReactNode; readonly testId: string }): JSX.Element {
  return (
    <div className="vex-tk__fig" data-testid={testId}>
      <dt className="vex-tk__k">{label}</dt>
      <dd className="vex-tk__v">{children}</dd>
    </div>
  );
}

/** A price with its full value for the title and for screen readers. */
export function PriceFigure({ parts, className }: { readonly parts: PriceParts; readonly className?: string }): JSX.Element {
  if (!parts.subscript) return <span className={className}>{parts.text}</span>;
  return (
    <span className={className} title={parts.full}>
      <span aria-hidden="true">{parts.text}</span>
      <span className="sr-only">{parts.full}</span>
    </span>
  );
}

/** The 24 hour change on its scale step's fill, in the step's ink. */
export function ChangeChip({ changePct }: { readonly changePct: number }): JSX.Element {
  const step = heatStep(changePct);
  return (
    <span className="vex-num vex-tk__chip" data-heat={step} data-ink={HEAT_STEP_INK[step]}>
      {changeText(changePct)}
    </span>
  );
}

function WatchKeys({ watch }: { readonly watch: WatchToggle }): JSX.Element {
  if (watch.target.kind === "none") {
    return (
      <Button variant="quiet" disabled data-testid="token-detail-watch">
        Add to watchlist
      </Button>
    );
  }
  if (watch.followed) {
    return (
      <>
        <Button variant="quiet" disabled data-testid="token-detail-watch">
          In watchlist
        </Button>
        <Button
          variant="quiet"
          onClick={watch.remove}
          disabled={watch.busy !== null}
          aria-busy={watch.busy === "remove"}
          data-testid="token-detail-unwatch"
        >
          {watch.busy === "remove" ? "Removing…" : "Remove"}
        </Button>
      </>
    );
  }
  return (
    <Button
      variant="quiet"
      onClick={watch.add}
      disabled={watch.busy !== null}
      aria-busy={watch.busy === "add"}
      data-testid="token-detail-watch"
    >
      {watch.busy === "add" ? "Adding…" : "Add to watchlist"}
    </Button>
  );
}

export function TokenDetailDialog({ detail, onClose, watch, onOpenLookup, kicker }: TokenDetailDialogProps): JSX.Element {
  const open = detail !== null;
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent kicker={kicker} data-testid="token-detail" className="vex-tk">
        {detail === null ? null : <TokenDetailBody detail={detail} watch={watch} onOpenLookup={onOpenLookup} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function TokenDetailBody({
  detail,
  watch,
  onOpenLookup,
  onClose,
}: {
  readonly detail: TokenDetail;
  readonly watch: WatchToggle | null;
  readonly onOpenLookup: (() => void) | undefined;
  readonly onClose: () => void;
}): JSX.Element {
  const clock = clockFromMs(detail.updatedAt);
  return (
    <>
      <div className="vex-tk__head">
        <span className="vex-tk__mark" aria-hidden="true">
          {detail.ticker.charAt(0).toUpperCase()}
        </span>
        <div className="vex-tk__id">
          <DialogTitle className="vex-tk__ticker" data-testid="token-detail-ticker">
            {detail.ticker}
          </DialogTitle>
          <DialogDescription className="vex-tk__source" data-testid="token-detail-source">
            {detail.name === null ? detail.source : `${detail.name} · ${detail.source}`}
          </DialogDescription>
        </div>
      </div>
      <DialogBody className="vex-tk__body">
        <dl className="vex-tk__figs">
          {detail.price === null ? null : (
            <Figure label="Last price" testId="token-detail-price">
              <PriceFigure parts={detail.price} className="vex-num" />
            </Figure>
          )}
          {detail.changePct === null ? null : (
            <Figure label="24h change" testId="token-detail-change">
              <ChangeChip changePct={detail.changePct} />
            </Figure>
          )}
          {detail.volume24hUsd === null ? null : (
            <Figure label="24h volume" testId="token-detail-volume">
              <span className="vex-num">{volumeText(detail.volume24hUsd)}</span>
            </Figure>
          )}
          {detail.share === null ? null : (
            <Figure label="Share of most traded" testId="token-detail-share">
              <span className="vex-num">{`${(detail.share * 100).toFixed(1)}%`}</span>
            </Figure>
          )}
          {detail.high24h === null ? null : (
            <Figure label="24h high" testId="token-detail-high">
              <PriceFigure parts={detail.high24h} className="vex-num" />
            </Figure>
          )}
          {detail.low24h === null ? null : (
            <Figure label="24h low" testId="token-detail-low">
              <PriceFigure parts={detail.low24h} className="vex-num" />
            </Figure>
          )}
        </dl>
        {detail.venues.length === 0 ? null : (
          <div className="vex-tk__venues" data-testid="token-detail-venues">
            <h3 className="vex-tk__k">{detail.venues.length === 1 ? "Venue" : `Venues (${String(detail.venues.length)})`}</h3>
            <ul className="vex-tk__vlist">
              {detail.venues.map((venue) => (
                <li key={venue.name} className="vex-tk__vrow">
                  <span>{venue.name}</span>
                  {venue.figure === null ? null : <span className="vex-num vex-tk__vfig">{venue.figure}</span>}
                </li>
              ))}
            </ul>
            {detail.venuesNote === null ? null : <p className="vex-tk__note">{detail.venuesNote}</p>}
          </div>
        )}
        {watch !== null && watch.target.kind === "none" ? (
          <p className="vex-tk__note" data-testid="token-detail-watch-why">
            {watch.target.reason}
          </p>
        ) : null}
        {watch === null || watch.error === null ? null : (
          <p role="alert" className="vex-tk__err" data-testid="token-detail-watch-error">
            {watch.error}
          </p>
        )}
        {clock === null ? null : (
          <p className="vex-tk__note vex-num" data-testid="token-detail-updated">{`Updated ${clock}`}</p>
        )}
      </DialogBody>
      <DialogFooter>
        {onOpenLookup === undefined ? null : (
          <Button variant="quiet" onClick={onOpenLookup} data-testid="token-detail-lookup">
            Open in Lookup
          </Button>
        )}
        {watch === null ? null : <WatchKeys watch={watch} />}
        <Button
          variant="quiet"
          onClick={() => {
            onClose();
            askVexDraft(tokenQuestion(detail.ticker));
          }}
          data-testid="token-detail-ask"
        >
          Ask Vex
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * The modal with its watchlist key wired: what a page mounts. The page gives
 * the token as it holds it and what the Watchlist could follow for it.
 */
export function TokenDetailModal({
  detail,
  target,
  onClose,
  onOpenLookup,
  kicker,
}: {
  readonly detail: TokenDetail | null;
  readonly target: WatchTarget | null;
  readonly onClose: () => void;
  readonly onOpenLookup?: (() => void) | undefined;
  readonly kicker: string;
}): JSX.Element {
  const watch = useWatchToggle(target ?? NO_TARGET);
  return (
    <TokenDetailDialog
      kicker={kicker}
      detail={detail}
      onClose={onClose}
      watch={target === null ? null : watch}
      onOpenLookup={onOpenLookup}
    />
  );
}

const NO_TARGET: WatchTarget = { kind: "none", reason: "" };
