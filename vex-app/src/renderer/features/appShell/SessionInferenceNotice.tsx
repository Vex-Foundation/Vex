/**
 * The D16 notice on the turn: Vex Inference ran the answer with fewer
 * `max_tokens` than asked, and says so (never silent). A result line after
 * the last turn (docs/design R3, ELEMENTS section 12): the state as a fill
 * and a word, then one sentence with the figures in mono, then Dismiss.
 *
 * `vex_inference_balance_low`: the balance crossed below the user's alert
 * percent; the next step is to top up (or rely on an auto top-up rule).
 *
 * `vex_inference_foreign_withdrawal`: a cooling withdrawal this app did not
 * start is waiting; the next step is the funding page, where Cancel is.
 *
 * `session_model_fallback`: the session's own model was picked under the
 * other inference backend, or on a key (or Vex Inference) the chat chose that
 * cannot run it now, so the turn ran on the default model (F06); the next
 * step is the composer's model menu.
 *
 * `own_key_fallback`: the default key, or the key this chat chose, refused
 * this turn in a way that charged nothing, so another of the user's keys (or
 * Vex Inference, with Fallback on) answered it; the next step is
 * Settings > Models.
 *
 * `balance`: the VEX balance covered no more, so a long answer may stop
 * early; the next step is to top up. `model_limit`: the request asked above
 * what the model takes at this effort; nothing to do.
 */

import type { JSX } from "react";
import type {
  InferenceNoticeEvent,
  OWN_KEY_FALLBACK_REASONS,
  STALE_SOURCE_REASONS,
} from "@shared/schemas/inference-notice.js";
import type { ProviderName } from "@shared/schemas/provider.js";
import { Button } from "../../components/ui/button.js";
import { StateWord } from "../../components/ui/state-word.js";
import { useInferenceNoticeStore } from "../../stores/inferenceNoticeStore.js";
import { formatTokenCount } from "../vexCloud/vex-cloud-format.js";
import { localClock, shortAddress } from "../vexCloud/funding/funding-model.js";
import { formatVexExact } from "@shared/vex-cloud-money.js";
import { PROVIDER_DISPLAY_NAME } from "../../components/common/ProviderMark.js";
import { modelDisplayName } from "./SessionComposer/model-display-name.js";

type OwnKeyFallbackReason = (typeof OWN_KEY_FALLBACK_REASONS)[number];

interface NoticeCopy {
  readonly word: string;
  readonly sentence: JSX.Element;
  readonly concerned: boolean;
  readonly marker: string;
}

/** Why the default key could not serve the turn, as the notice says it. */
const OWN_KEY_FALLBACK_WHY: Readonly<Record<OwnKeyFallbackReason, string>> = {
  key_refused: "was refused",
  no_credit: "has no credit left",
  rate_limited: "is rate limited",
  unavailable: "found its provider unavailable",
  unreachable: "could not reach its provider",
};

/** Why a chat's chosen source could not run its pick, as the notice says it. */
function staleSourceWhy(
  source: { readonly kind: "key" | "vex"; readonly name: string | null; readonly reason: (typeof STALE_SOURCE_REASONS)[number] },
): string {
  const name = source.kind === "vex" ? "Vex Inference" : (source.name?.replace(/^Your /, "your ") ?? "the key this chat ran on");
  switch (source.reason) {
    case "key_removed":
      return "the key this chat ran on is no longer in your keys";
    case "key_unverified":
      return `${name} is not verified now`;
    case "signed_out":
      return "Vex Inference needs a sign-in";
    case "model_unavailable":
      return `${name} no longer runs it`;
  }
}

/** A backend's name inside a sentence: the user's own provider reads lower case. */
function backendInSentence(provider: ProviderName): string {
  return provider === "openai-compatible" ? "your own provider" : PROVIDER_DISPLAY_NAME[provider];
}

function noticeCopy(notice: InferenceNoticeEvent): NoticeCopy {
  if (notice.kind === "own_key_fallback") {
    const toVex = notice.servedProvider === "vexcloud";
    return {
      word: toVex ? "Answered by Vex Inference" : "Answered by another key",
      marker: "own_key_fallback",
      concerned: true,
      sentence: (
        <>
          {notice.fromChosenKey === true ? "The key this chat runs on" : "Your default key"}{" "}
          {OWN_KEY_FALLBACK_WHY[notice.reason]}, so nothing was charged there. This turn ran on{" "}
          <span className="vex-num">{modelDisplayName(notice.servedModel)}</span> with{" "}
          {toVex ? "Vex Inference, paid from your VEX balance" : notice.servedProviderName.replace(/^Your /, "your ")}
          {notice.servedModel === notice.model ? null : (
            // A backup never runs the default key's model (a pick included): it may not list it.
            <>
              , its own model, instead of <span className="vex-num">{modelDisplayName(notice.model)}</span>
            </>
          )}
          . Check your keys in Settings, Models.
        </>
      ),
    };
  }
  if (notice.kind === "session_model_fallback") {
    const picked = <span className="vex-num">{modelDisplayName(notice.pickedModel)}</span>;
    const ran = <span className="vex-num">{modelDisplayName(notice.model)}</span>;
    return {
      word: "Ran on your default model",
      marker: "session_model_fallback",
      concerned: true,
      sentence:
        notice.pickedSource !== undefined ? (
          // The chat chose a key (or Vex Inference) that cannot run its pick now.
          <>
            This chat&apos;s model, {picked}, could not run: {staleSourceWhy(notice.pickedSource)}. This turn ran on{" "}
            {ran}, your default. Pick a model in the composer to change it.
          </>
        ) : notice.pickedProvider === notice.provider ? (
          // Only the user's own key: the default key moved to a provider that does not run the pick.
          <>
            This session&apos;s model, {picked}, is not one your default key runs now, so this turn ran on {ran}, that
            key&apos;s default. Pick a model in the composer to change it.
          </>
        ) : (
          <>
            This session&apos;s model, {picked}, was picked for {backendInSentence(notice.pickedProvider)}, so this
            turn ran on {ran}, your default for {backendInSentence(notice.provider)}. Pick a model in the composer to
            change it.
          </>
        ),
    };
  }
  if (notice.kind === "vex_inference_balance_low") {
    return {
      word: "Balance low",
      marker: "balance_low",
      concerned: true,
      sentence: (
        <>
          Your Vex Inference balance is <span className="vex-num">{formatVexExact(BigInt(notice.balanceWei))}</span> VEX,
          below your {notice.alertPercent}% alert (<span className="vex-num">{formatVexExact(BigInt(notice.thresholdWei))}</span>{" "}
          VEX). Top up VEX in Funding, or let an auto top-up rule do it.
        </>
      ),
    };
  }
  if (notice.kind === "vex_inference_foreign_withdrawal") {
    return {
      word: "Withdrawal not started here",
      marker: "foreign_withdrawal",
      concerned: true,
      sentence: (
        <>
          A withdrawal you did not start in this app is waiting:{" "}
          <span className="vex-num">{formatVexExact(BigInt(notice.amountWei))}</span> VEX to{" "}
          <span className="vex-num">{shortAddress(notice.destination)}</span>, releases at{" "}
          <span className="vex-num">{localClock(notice.releaseAt, Date.now()) ?? notice.releaseAt}</span>. If it was not
          you, cancel it now in Funding, Withdraw.
        </>
      ),
    };
  }
  const effective = <span className="vex-num">{formatTokenCount(notice.effective)}</span>;
  const requested = <span className="vex-num">{formatTokenCount(notice.requested)}</span>;
  if (notice.reason === "balance") {
    return {
      word: "Answer limit lowered",
      marker: "balance",
      concerned: true,
      sentence: (
        <>
          Vex Inference capped this answer at {effective} of {requested} tokens because your VEX balance covers no
          more, so it may stop early. Top up VEX for longer answers.
        </>
      ),
    };
  }
  return {
    word: "Answer limit capped",
    marker: "model_limit",
    concerned: false,
    sentence: (
      <>
        Vex Inference capped this answer at {effective} of {requested} tokens, the most this model takes at this
        reasoning effort.
      </>
    ),
  };
}

export function SessionInferenceNotice({ sessionId }: { readonly sessionId: string }): JSX.Element | null {
  const notice = useInferenceNoticeStore((s) => s.bySessionId[sessionId]);
  const clear = useInferenceNoticeStore((s) => s.clear);
  if (notice === undefined) return null;
  const copy = noticeCopy(notice);
  return (
    <div
      role="status"
      data-vex-inference-notice={copy.marker}
      className="mb-3 ml-10 flex max-w-[600px] items-start gap-3 border-t border-rule-quiet bg-surface-field px-2.5 py-[7px] text-[13px] leading-[1.45] text-ink-secondary"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <StateWord state={copy.concerned ? "concerned" : "idle"} word={copy.word} />
        <p className="m-0">{copy.sentence}</p>
      </div>
      <Button
        type="button"
        variant="quiet"
        size="sm"
        className="ml-auto shrink-0"
        onClick={() => clear(sessionId)}
        aria-label={
          notice.kind === "vex_inference_balance_low"
            ? "Dismiss the low balance notice"
            : notice.kind === "vex_inference_foreign_withdrawal"
              ? "Dismiss the withdrawal notice"
              : notice.kind === "session_model_fallback"
                ? "Dismiss the model notice"
                : notice.kind === "own_key_fallback"
                  ? "Dismiss the key fallback notice"
                  : "Dismiss the answer limit notice"
        }
      >
        Dismiss
      </Button>
    </div>
  );
}
