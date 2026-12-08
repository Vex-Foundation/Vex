/**
 * The question card, in the composer's seat while the agent waits for an
 * answer.
 *
 * WHAT IT IS NOT. It is not an approval card: there is no Approve button, no
 * REAL FUNDS stamp, and nothing here authorises an action. Its two keys are
 * Submit (send the answers) and Skip (decline). An action the answer leads to
 * still raises its own approval card in a Restricted session; in a Full access
 * session it runs as a typed reply would, which is why the footer only says
 * what the answer is, and promises no card.
 *
 * PLAIN TEXT ONLY. Headers, questions, labels and descriptions are written by
 * the model, and a web page or a tool output can steer what the model writes.
 * Every one of them renders as a React text node: never markdown, never a
 * link, never HTML.
 *
 * The answers it sends are rebuilt from the user's clicks and typing by the
 * selection model, never from the request's `answers` field, and main checks
 * them again against the stored row. A double click sends once.
 */

import { useCallback, useRef, useState } from "react";
import type { JSX } from "react";
import { useQueryClient } from "@tanstack/react-query";

import type { AskUserRequestDto, AskUserSettleResultDto } from "@shared/schemas/ask-user.js";
import type { Result } from "@shared/ipc/result.js";
import { answerQuestion, skipQuestion } from "../../../lib/api/ask-user.js";
import { cn } from "../../../lib/utils.js";
import {
  buildAnswers,
  canSubmit,
  emptySelection,
  setOther,
  toggleOption,
  type AskUserSelection,
} from "./ask-user-form-model.js";

export interface AskUserCardProps {
  readonly request: AskUserRequestDto;
}

/** The words shown for an outcome the card did not expect. */
function refusalText(result: Result<AskUserSettleResultDto>): string | null {
  if (!result.ok) return "Vex could not send this right now. Try again.";
  switch (result.data.outcome) {
    case "settled":
      return null;
    case "already_settled":
      return "This question was already answered, skipped or expired.";
    case "not_found":
      return "This question is no longer waiting.";
    case "invalid_answers":
      return "These answers no longer fit the question. Check them and send again.";
  }
}

const KEY_CLASS =
  "inline-flex h-8 shrink-0 items-center px-3 font-sans text-[13px] font-medium outline outline-1 -outline-offset-1 outline-rule transition-colors duration-100 hover:bg-interactive-hover focus-visible:outline-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:text-ink-tertiary";

export function AskUserCard({ request }: AskUserCardProps): JSX.Element {
  const queryClient = useQueryClient();
  const { questions } = request;
  const [selection, setSelection] = useState<AskUserSelection>(() => emptySelection(questions));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The guard a double click meets: state updates are not synchronous, a ref is.
  const inFlight = useRef(false);

  const send = useCallback(
    async (kind: "answer" | "skip"): Promise<void> => {
      if (inFlight.current) return;
      const answers = kind === "answer" ? buildAnswers(questions, selection) : null;
      if (kind === "answer" && answers === null) return;
      inFlight.current = true;
      setSending(true);
      setError(null);
      try {
        const target = { sessionId: request.sessionId, requestId: request.id };
        const result = kind === "answer"
          ? await answerQuestion(queryClient, { ...target, answers: answers! })
          : await skipQuestion(queryClient, target);
        setError(refusalText(result));
      } catch {
        setError("Vex could not send this right now. Try again.");
      } finally {
        inFlight.current = false;
        setSending(false);
      }
    },
    [queryClient, questions, request.id, request.sessionId, selection],
  );

  const ready = canSubmit(questions, selection);

  return (
    <section
      data-vex-area="ask-user-card"
      aria-label="Vex is asking you"
      className="mb-2 w-full px-6 py-4 outline outline-1 -outline-offset-1 outline-rule"
    >
      <p className="mb-3 font-sans text-[12px] uppercase tracking-wide text-ink-secondary">
        Vex is asking
      </p>
      {questions.map((question, index) => {
        const current = selection[index];
        const otherId = `ask-user-${request.id}-other-${index}`;
        return (
          <fieldset key={index} className="mb-4 min-w-0 border-0 p-0" data-vex-ask-user-question={index}>
            <legend className="mb-1 flex min-w-0 flex-col gap-0.5">
              <span className="font-sans text-[12px] font-medium text-ink-secondary">{question.header}</span>
              <span className="whitespace-pre-wrap break-words text-[14px] leading-5 text-ink-primary">
                {question.question}
              </span>
              {question.multiSelect ? (
                <span className="text-[12px] text-ink-tertiary">Pick any that apply.</span>
              ) : null}
            </legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {question.options.map((option) => {
                const picked = current?.selected.includes(option.label) === true;
                return (
                  <button
                    key={option.label}
                    type="button"
                    aria-pressed={picked}
                    disabled={sending}
                    onClick={() => setSelection((s) => toggleOption(s, questions, index, option.label))}
                    className={cn(
                      "flex min-w-0 max-w-full flex-col items-start px-3 py-1.5 text-left outline outline-1 -outline-offset-1 transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-focus disabled:cursor-not-allowed",
                      picked ? "bg-interactive-hover outline-ink-primary" : "outline-rule hover:bg-interactive-hover",
                    )}
                  >
                    <span className="break-words text-[13px] font-medium text-ink-primary">{option.label}</span>
                    {option.description !== undefined ? (
                      <span className="break-words text-[12px] text-ink-secondary">{option.description}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            <label htmlFor={otherId} className="mt-2 block text-[12px] text-ink-secondary">
              Other
            </label>
            <input
              id={otherId}
              type="text"
              value={current?.other ?? ""}
              maxLength={500}
              disabled={sending}
              placeholder="Type your own answer"
              onChange={(event) => setSelection((s) => setOther(s, questions, index, event.target.value))}
              className="mt-1 w-full bg-transparent px-2 py-1 text-[13px] text-ink-primary outline outline-1 -outline-offset-1 outline-rule focus-visible:outline-2 focus-visible:outline-focus"
            />
          </fieldset>
        );
      })}
      {error !== null ? (
        <p role="alert" className="mb-2 text-[13px] text-ink-primary">
          {error}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={sending}
          onClick={() => void send("skip")}
          className={cn(KEY_CLASS, "text-ink-secondary")}
        >
          Skip
        </button>
        <button
          type="button"
          disabled={sending || !ready}
          onClick={() => void send("answer")}
          className={cn(KEY_CLASS, "text-accent-primary")}
        >
          Submit
        </button>
      </div>
      <p className="mt-2 text-[12px] text-ink-tertiary">
        Your answer goes back to Vex as a reply. It is not an approval.
      </p>
    </section>
  );
}
