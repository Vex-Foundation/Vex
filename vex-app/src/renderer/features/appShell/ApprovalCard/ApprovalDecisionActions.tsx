/**
 * Presentational decision footer (Reason, Reject, the action button) for
 * `ApprovalCard` (F3, SECURITY-relevant; docs/design/R3-MINIMAL.md sections
 * 8.1 to 8.4).
 *
 * This component ONLY renders the two buttons and forwards their clicks. The
 * security-critical logic stays in `ApprovalCard`:
 *   - `onReject` / `onApprove` are the parent's `onRejectClick` / `onApproveClick`
 *     handlers, which own the two-step confirm gate (first click arms, second
 *     fires) and the in-flight guard.
 *   - `armedAction` and `isHighRisk` are passed in so the label/aria swap to the
 *     "Click again to confirm" copy is byte-identical to the original.
 *   - `rejectRef` is forwarded so the parent's first-mount focus-on-Reject
 *     default (least-destructive) still lands on this button.
 *
 * No state, no effects, no decision logic here: moving this JSX must not, and
 * does not, weaken any confirm gate.
 *
 * The footer is sticky at short heights (bottom 0, paper, a quiet rule above),
 * so Reject and the action button stay in view while a long card scrolls.
 *
 * In a chat the parent may draw this same footer in the shell's bottom row
 * instead (`dock`, docs/design/H3-DESKTOP.md sections 1.8 and 4.3): the reason
 * field across the top, then Reject 168 | the gate line | the approve key 200
 * at 1440. Only the layout and the middle cell's words change; every key,
 * label, handler and guard below is the one the card draws inside itself.
 */

import { useRef } from "react";
import type { JSX, ReactNode, RefObject } from "react";
import { APPROVAL_REJECT_REASON_MAX } from "@shared/schemas/approvals.js";
import { useInitialFocusRef } from "../../../components/ui/dialog.js";
import { StateSquare } from "../../../components/ui/state-square.js";

export interface ApprovalDecisionActionsProps {
  readonly isHighRisk: boolean;
  readonly armedAction: "approve" | "reject" | null;
  readonly inFlight: boolean;
  readonly rejectRef: RefObject<HTMLButtonElement | null>;
  readonly onReject: () => void;
  readonly onApprove: () => void;
  /**
   * Optional operator note sent with a rejection. The engine already accepted a
   * reason; nothing ever supplied one, so every refusal reached the model as
   * "No reason provided" and the agent had nothing to adapt to.
   *
   * Bounded here as well as at both Zod gates: this text becomes model-visible
   * transcript content, so the UI should not let a user paste an essay into the
   * agent's context by accident.
   */
  readonly rejectReason: string;
  readonly onRejectReasonChange: (value: string) => void;
  readonly approveLabel?: string;
  readonly confirmApproveLabel?: string;
  /** What the approve key says while its own dispatch is in flight. */
  readonly pendingApproveLabel?: string;
  /**
   * APPROVE specifically is in flight - not merely `inFlight`, which a running
   * rejection also sets. The working arc marks the key the user actually
   * pressed, so a rejection must never light the one they did not.
   */
  readonly approvePending?: boolean;
  /**
   * REJECT specifically is in flight. The key says so the moment it is
   * pressed, for the same reason the approve key does: a dimmed key alone
   * reads as a click that did not land.
   */
  readonly rejectPending?: boolean;
  /**
   * The decision this card already landed. Both keys stay inert from the
   * reply until the refreshed pending list removes the card, and the key that
   * was pressed names the outcome instead of offering itself again.
   */
  readonly settledDecision?: "approved" | "rejected" | null;
  readonly wrapReasonOnNarrow?: boolean;
  /**
   * The reason input exists to reach the model as transcript content. A card
   * with no model behind it (a desk click) has nobody to read it, so the
   * parent turns the input off rather than collecting words that go nowhere.
   */
  readonly rejectReasonInput?: boolean;
  /**
   * Drawn as the shell's DECISION ROW (docs/design/H3-DESKTOP.md section 1.8)
   * rather than inside the card: the parent portals this footer into the
   * chat's bottom row. The row names itself by the card's title, since it no
   * longer sits inside the card's region, and carries the gate line in its
   * middle cell. Layout and words only: the keys, their handlers and their
   * states are the same as inside the card.
   */
  readonly dock?: { readonly labelledBy: string; readonly gateLine: string } | null;
  /**
   * The decision's own failure (`ApprovalFailureLine`), or `null` while there
   * is none. Given (even `null`), the line is mounted right over the keys:
   * before the footer in the card, and inside the docked row between the
   * reason field and the keys. Omitted, no line is drawn here.
   */
  readonly failure?: string | null;
  /**
   * The clip cue (`ClipCue`, "{n} more lines below"), drawn as the footer's
   * first row while rows of the card are out of view; nothing otherwise.
   */
  readonly cue?: ReactNode;
  /**
   * Whether the footer in the card sticks to the foot of its scrolling view
   * (the default). A chat's stack of waiting cards passes `false` for every
   * card but the docked one, so only the docked row rides the bottom edge and
   * each other card's keys sit at the end of that card. Layout only: the keys,
   * their handlers and their states are the same either way.
   */
  readonly stickyFoot?: boolean;
}

// THE KEYS' BASE (section 8.2): 40 high, padding 0 18, 14 / 500 sans, square.
// The sheet redraws them as Cloud's cell keys wherever this footer is drawn
// (approval.css: the docked row, and "The key row outside the dock", 44 high
// in 13 caps); these classes are what the Lighter desk's Review order card
// narrows (lighter-ticket.css). Reject is the ink outline (the refusing choice) and owns the first focus;
// the action button is the view's one blue fill. Focus is the 2px focus
// outline, 3px out. The ARMED (second click) key turns into an ink outline
// with a 2px ink ring 3px out: the second press is the irreversible one, and
// ink is how this card says weight. A key that cannot act (disabled, while a
// decision runs or after it landed) is HELD, Cloud's look (h3-kit-gaps keys):
// the cell ground, the muted word, the 7% edge, never blue, never dotted and
// never dimmed. The sheet draws it (approval.css, "Held keys") from
// `disabled` alone, so when a key is enabled is exactly as before.
const KEY_BASE =
  "inline-flex h-10 shrink-0 items-center justify-center border px-[18px] font-sans text-[14px] font-medium leading-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-focus disabled:cursor-not-allowed";
const ARMED_RING = "outline outline-2 outline-offset-[3px] outline-rule-ink";

const REASON_INPUT =
  "block w-full min-w-0 resize-none border-0 bg-transparent font-sans text-ink-primary caret-accent-primary placeholder:text-ink-tertiary focus-visible:outline-none disabled:text-ink-tertiary";

/**
 * The reason field's counter shows from here (Cloud shows "{count} / 1,000"
 * from 900, nine tenths of its cap; desktop's cap is 500).
 */
export const REJECT_REASON_COUNT_FROM = 450;

/**
 * The reason as a one-line field would hold it. The field wraps and grows
 * like Cloud's instruction field, but it keeps an `<input>`'s value rule
 * (HTML strips line breaks from a text input's value), so Enter and a pasted
 * break add nothing and the reason that travels with Reject is exactly the
 * text it always was.
 */
export function oneLineReason(value: string): string {
  return value.replace(/[\r\n]/g, "");
}

/**
 * THE REASON FIELD'S WORDS (docs/design/H3-DESKTOP.md section 4.3 and
 * Appendix A.7). H3 words the field as what it is for: "Tell Vex what to do
 * instead". That is true here because the reason really reaches Vex: the
 * engine sanitises it and renders it into the rejection's tool result, which
 * is model-visible transcript content (`prepareReject`,
 * `src/vex-agent/engine/core/approval-runtime.ts`), so the agent reads it on
 * its next step.
 *
 * It travels with Reject and only with Reject: there is no Enter to send it,
 * no message of its own, and an Approve never carries it. So the placeholder
 * stays H3's words, and the field's accessible name, which a screen reader
 * says with no Reject key beside it, adds how and when it goes: optional, and
 * sent when you reject. Words only; the field behaves as it always has.
 */
export const REJECT_REASON_PLACEHOLDER = "Tell Vex what to do instead";
export const REJECT_REASON_LABEL = "Tell Vex what to do instead (optional, sent when you reject)";

/**
 * THE IN-FLIGHT WORDS (H3-DESKTOP.md Appendix A.7): Cloud's own, "Approving…"
 * and "Rejecting…" (`TakeoverCard.tsx`), wherever no Lighter-specific word
 * applies. Labels only: what the keys do while a decision runs is unchanged.
 */
export const APPROVING_WORD = "Approving…";
export const REJECTING_WORD = "Rejecting…";

/** A key's in-flight word as its accessible name says it, with no ellipsis. */
function spokenWord(word: string): string {
  return word.replace(/…$/, "");
}

/**
 * What the Reject key says and how it is named, in each of its states. One
 * source for the card's footer and the Needs you row, so the two keys can never
 * word a rejection differently.
 */
export function rejectKeyWords(input: {
  readonly armed: boolean;
  readonly pending: boolean;
  readonly settled: "approved" | "rejected" | null;
}): { readonly text: string; readonly aria: string } {
  if (input.pending) return { text: REJECTING_WORD, aria: `${spokenWord(REJECTING_WORD)}, please wait` };
  if (input.settled === "rejected") return { text: "Rejected", aria: "Rejected" };
  if (input.armed) return { text: "Click again to confirm reject", aria: "Confirm reject" };
  return { text: "Reject", aria: "Reject" };
}

/**
 * THE FAILURE LINE (Cloud's DG5-28, `FooterAlert`): when a decision does not
 * go through, one ink line right over the decision band, one lightness step
 * over the card. It is always mounted and empty until it has words, so its
 * first text is said by the alert it already is; empty, it takes no room
 * (approval.css). No mark and never red: nothing was refused here, the
 * decision did not go through, and the keys are live again.
 *
 * The card draws it right before its footer, in the card or in the chat's
 * dock with the footer (`ApprovalCard`), so a docked card's failure sits
 * over the band, never in the transcript behind it.
 */
export function ApprovalFailureLine({
  error,
  className,
}: {
  readonly error: string | null;
  readonly className?: string;
}): JSX.Element {
  return (
    <div
      role="alert"
      data-vex-area="approval-failure"
      className={className === undefined ? "vex-appr__fail" : `vex-appr__fail ${className}`}
    >
      {error}
    </div>
  );
}

/**
 * THE SEND BAND'S WORDS (Cloud's `TakeoverCard`, C3-D-27; H3-DESKTOP.md
 * section 4.3). While a reason is typed the band is Clear | the gate line |
 * "Reject and send": the reject key under Cloud's name for what it now does.
 */
export const CLEAR_WORD = "Clear";
export const REJECT_AND_SEND_WORD = "Reject and send";
export const SENDING_WORD = "Sending…";

/** The send key's words in each of its states, as `rejectKeyWords` gives Reject's. */
export function sendKeyWords(input: {
  readonly armed: boolean;
  readonly pending: boolean;
  readonly settled: "approved" | "rejected" | null;
}): { readonly text: string; readonly aria: string } {
  if (input.pending) return { text: SENDING_WORD, aria: `${spokenWord(SENDING_WORD)}, please wait` };
  if (input.settled === "rejected") return { text: "Rejected", aria: "Rejected" };
  if (input.armed) return { text: "Click again to reject and send", aria: "Confirm reject and send" };
  return { text: REJECT_AND_SEND_WORD, aria: REJECT_AND_SEND_WORD };
}

export function ApprovalDecisionActions({
  isHighRisk,
  armedAction,
  inFlight,
  rejectRef,
  onReject,
  onApprove,
  rejectReason,
  onRejectReasonChange,
  approveLabel = "Approve",
  confirmApproveLabel = "Click again to confirm approve",
  pendingApproveLabel = APPROVING_WORD,
  approvePending = false,
  rejectPending = false,
  settledDecision = null,
  wrapReasonOnNarrow = false,
  rejectReasonInput = true,
  dock = null,
  failure,
  cue = null,
  stickyFoot = true,
}: ApprovalDecisionActionsProps): JSX.Element {
  // The Reject key keeps its own ref (the card's first-mount focus) and names
  // itself the initial focus: one ref does both, see `useInitialFocusRef`.
  const rejectKeyRef = useInitialFocusRef(rejectRef);
  const rejectArmed = isHighRisk && armedAction === "reject";
  const approveArmed = isHighRisk && armedAction === "approve";
  const { text: rejectText, aria: rejectAria } = rejectKeyWords({
    armed: rejectArmed,
    pending: rejectPending,
    settled: settledDecision,
  });
  // THE SEND BAND (Cloud's `sendMode`, C3-D-27, owner decision 2026-11-09):
  // while the reason holds words, Approve leaves the band, so a typed
  // instruction is never thrown away by an approve. The band reads Clear |
  // the gate line | "Reject and send"; the send key is the reject key under
  // its Cloud name, with the same handler, the same two presses on a
  // high-risk card and the same first focus. Clearing the words brings
  // Approve back. Only the keys drawn change; while a decision runs the
  // field is held, so the band holds too.
  const sendMode = rejectReasonInput && rejectReason.trim() !== "";
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const clearReason = (): void => {
    onRejectReasonChange("");
    reasonRef.current?.focus();
  };
  const send = sendKeyWords({ armed: rejectArmed, pending: rejectPending, settled: settledDecision });
  const approveIdleText = settledDecision === "approved"
    ? "Approved"
    : approveArmed ? confirmApproveLabel : approveLabel;
  const approveIdleAria = settledDecision === "approved"
    ? "Approved"
    : approveArmed ? "Confirm approve" : approveLabel;
  const failureLine = failure === undefined ? null : <ApprovalFailureLine error={failure} />;
  // THE STATUS (Cloud's `.vx-tk-status`, `role="status"`, present from
  // mount): what the decision is doing, said once as it changes, since the
  // card is no live region of its own. Docked, it is the middle cell, which
  // reads the gate line until a decision runs; in the card, it is unseen.
  const statusWords = approvePending
    ? pendingApproveLabel
    : rejectPending
      ? sendMode
        ? SENDING_WORD
        : REJECTING_WORD
      : settledDecision === "approved"
        ? "Approved."
        : settledDecision === "rejected"
          ? "Rejected."
          : null;
  return (
    <>
      {dock === null ? failureLine : null}
      <footer
        data-vex-area="approval-foot"
        // DOCKED (docs/design/H3-DESKTOP.md section 1.8): the shell's bottom
        // row under the chat, a grid of cells (approval.css): the reason field
        // across the top, then Reject | the gate line | the approve key. Out of
        // the card's region, so the group takes the card's title as its name.
        data-docked={dock !== null ? "" : undefined}
        // Outside the dock the keys are Cloud's cells on the card's rule
        // (approval.css, "The key row outside the dock").
        data-vex-keys={dock === null ? "cells" : undefined}
        // Not the docked card's, in a stack with a dock: the keys stay at the
        // end of this card, never over another card's rows or the docked row.
        data-vex-foot-sticky={stickyFoot ? undefined : "off"}
        role={dock !== null ? "group" : undefined}
        aria-labelledby={dock?.labelledBy}
        className={`vex-appr__foot${wrapReasonOnNarrow && dock === null ? " @max-[640px]:flex-wrap" : ""}`}
      >
        {/* The clip cue, first: under the card's visible rows and over the
            keys, never over a row. */}
        {cue}
        {dock === null ? (
          <p role="status" data-vex-area="approval-status" className="sr-only">
            {statusWords}
          </p>
        ) : null}
        {rejectReasonInput ? (
          // Cloud's instruction field (`CustomRow`, `AnswerField`): sans 16,
          // wrapping and growing to 144, a row of at least 56 with 16 around
          // the words and the ring on the whole row, and the count once the
          // words near the cap. One line of text, as before (`oneLineReason`).
          <div
            data-vex-area="approval-reason"
            className={`vex-appr__reason-row${wrapReasonOnNarrow ? " @max-[640px]:basis-full" : ""}`}
          >
            <textarea
              ref={reasonRef}
              rows={1}
              value={rejectReason}
              onChange={(e) => onRejectReasonChange(oneLineReason(e.target.value))}
              // Enter adds no line, as in a one-line field; it sends nothing.
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) e.preventDefault();
              }}
              disabled={inFlight}
              maxLength={APPROVAL_REJECT_REASON_MAX}
              aria-label={REJECT_REASON_LABEL}
              placeholder={REJECT_REASON_PLACEHOLDER}
              className={`vex-appr__reason-field ${REASON_INPUT}`}
            />
            {rejectReason.length >= REJECT_REASON_COUNT_FROM ? (
              <span data-vex-area="approval-reason-count" className="vex-appr__count">
                {rejectReason.length} / {APPROVAL_REJECT_REASON_MAX}
              </span>
            ) : null}
          </div>
        ) : null}
        {/* Docked, the failure line is the row's own cell between the reason
            field and the keys (Cloud's dock: the instruction row, the alert,
            the band). */}
        {dock !== null ? failureLine : null}
        {/* REJECT IS THE NAMED INITIAL FOCUS, and it is first in the footer.
            The safer action owns both, and it owns them through the same
            `autofocus` content attribute every dialog in this app names its
            initial focus with (`components/ui/dialog.tsx`), so a card mounted
            inside a dialog and a card mounted inside the global approvals panel
            resolve to the SAME element by one rule rather than two. The
            attribute is written by the ref, not passed as a prop, because React
            warns on a lowercase `autofocus` prop. Measured
            defect this closes: the panel moved focus to its own container, so a
            keyboard user landed on nothing and the "least destructive default"
            existed only in the inline card's mount effect. */}
        {sendMode ? (
          // CLEAR, in Reject's cell: empties the reason and gives the field
          // the focus; Approve comes back. It decides nothing.
          <button
            key="clear"
            type="button"
            onClick={clearReason}
            disabled={inFlight}
            data-vex-key="clear"
            className={`${KEY_BASE} border-rule bg-transparent text-ink-primary enabled:hover:bg-interactive-hover`}
          >
            {CLEAR_WORD}
          </button>
        ) : (
          <button
            key="reject"
            ref={rejectKeyRef}
            type="button"
            onClick={onReject}
            disabled={inFlight}
            aria-busy={rejectPending}
            aria-label={rejectAria}
            // Presentation hooks for the docked row's sheet; the classes below
            // keep drawing the key inside the card.
            data-vex-key="reject"
            data-armed={rejectArmed ? "" : undefined}
            className={`${KEY_BASE} border-rule-ink bg-transparent text-ink-primary enabled:hover:bg-rule-ink enabled:hover:text-ink-on-primary${
              rejectArmed ? ` ${ARMED_RING}` : ""
            }`}
          >
            {rejectText}
          </button>
        )}
        {/* THE MIDDLE CELL, docked only: the line for the card's gate, where H3
            draws its tick box and key hints (section 4.3), and the card's
            status while a decision runs or has landed. Words, no control. */}
        {dock !== null ? (
          <p role="status" data-vex-area="approval-gate" className="vex-appr__gate">
            {statusWords ?? dock.gateLine}
          </p>
        ) : null}
        {/* THE WORKING KEY. A desk order signs, submits and then waits on the
            sequencer: fifteen-odd seconds in an app that is otherwise instant.
            While its own dispatch runs this button is the only live thing on
            screen, so it keeps its full blue fill and leads its label with
            Cloud's busy mark, the blinking 8 square in its own ink, 14 from
            the word (the page's one state motion), as Cloud's pending key
            keeps its blue, while the Reject
            beside it is held (the cell ground and the muted word): the action
            you took stays alive, the one you did not recedes.
            `aria-busy` and the swapped label carry the same fact without the
            motion, which is what a screen reader and a reduced-motion viewer
            each get. */}
        {sendMode ? (
          // REJECT AND SEND, in the approve key's cell and its blue: the
          // reject key's own handler (`onReject`), so the reason travels with
          // it, a high-risk card still takes two presses, and it keeps the
          // first focus Reject had.
          <button
            key="send"
            ref={rejectKeyRef}
            type="button"
            onClick={onReject}
            disabled={inFlight}
            aria-busy={rejectPending}
            aria-label={send.aria}
            data-vex-key="send"
            data-armed={rejectArmed ? "" : undefined}
            className={`${KEY_BASE} ${
              rejectArmed
                ? `border-rule-ink bg-transparent text-ink-primary ${ARMED_RING}`
                : "border-button-accent-edge bg-button-accent text-ink-on-button-accent enabled:hover:bg-button-accent-hover"
            }`}
          >
            {send.text}
          </button>
        ) : (
          <button
            key="approve"
            type="button"
            onClick={onApprove}
            disabled={inFlight}
            aria-busy={approvePending}
            aria-label={
              approvePending
                ? `${spokenWord(pendingApproveLabel)}, please wait`
                : approveIdleAria
            }
            data-vex-approve-working={approvePending ? "" : undefined}
            data-vex-key="approve"
            data-armed={approveArmed ? "" : undefined}
            className={`${KEY_BASE} gap-[14px] ${
              approveArmed
                ? `border-rule-ink bg-transparent text-ink-primary ${ARMED_RING}`
                : "border-button-accent-edge bg-button-accent text-ink-on-button-accent enabled:hover:bg-button-accent-hover"
            }`}
          >
            {approvePending ? (
              // Cloud's busy mark (`.vx-busy-mark`): an 8 square in the key's
              // own ink, blinking, 14 from the word (approval.css).
              <StateSquare state="ongoing" size={8} className="vex-appr__busy" />
            ) : null}
            {/* ONE WIDTH, TWO LABELS (Cloud's `.vx-key-stack`). Both sit in the
                same grid cell, so the key is always sized to the longer of them
                and never narrows under the pointer that just pressed it; the
                words swap at once, the other kept hidden. The resting width is
                unchanged: the idle label is the longer one. The button's
                `aria-label` is what names it, so the hidden copy is never
                announced. */}
            <span className="grid grid-cols-1 grid-rows-1 place-items-center">
              <span className={`col-start-1 row-start-1 ${approvePending ? "visible" : "invisible"}`}>
                {pendingApproveLabel}
              </span>
              <span className={`col-start-1 row-start-1 ${approvePending ? "invisible" : "visible"}`}>
                {approveIdleText}
              </span>
            </span>
          </button>
        )}
      </footer>
    </>
  );
}
