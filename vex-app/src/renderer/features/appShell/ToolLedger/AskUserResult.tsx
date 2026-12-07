/**
 * An asked question in the transcript, with what became of it.
 *
 * The act row of an `AskUser` call folds with the turn's other steps, and the
 * question the user answered would sit behind a disclosure. This block shows
 * the questions under the act, and under each one what the user chose or
 * typed, or that they skipped it, typed a message instead, let it expire, or
 * that the session was stopped before it was shown.
 *
 * Where it reads from:
 *   - the QUESTIONS come from the call's own arguments (a sanitised string
 *     capped by main; a truncated or malformed one shows no block, and the
 *     act row stays);
 *   - the ANSWERS come from the tool result the engine wrote, whose every
 *     value is JSON-quoted ("Chose: "Base", "Solana"", "Typed: "..."");
 *     nothing the model wrote is read as an answer.
 *
 * Every string here is model- or user-written and renders as plain text,
 * never as markup or a link. An answer is not an approval, and the block says
 * nothing that would read as one.
 */

import type { JSX } from "react";

import type { ToolCallActView } from "../transcriptRowModel/act-ledger.js";

export const ASK_USER_TOOL_NAME = "AskUser";

export interface AskUserResultQuestion {
  readonly header: string;
  readonly question: string;
}

export interface AskUserResultAnswer {
  readonly chose: readonly string[];
  readonly typed: string | null;
}

/** What became of the questions, in the words the block shows. */
export type AskUserResultState =
  | { readonly kind: "waiting" }
  | { readonly kind: "answered"; readonly answers: readonly (AskUserResultAnswer | null)[] }
  | { readonly kind: "skipped" }
  | { readonly kind: "expired" }
  | { readonly kind: "dismissed_by_message" }
  | { readonly kind: "dismissed_by_mission_start" }
  | { readonly kind: "stopped" }
  | { readonly kind: "refused" };

export interface AskUserResultView {
  readonly questions: readonly AskUserResultQuestion[];
  readonly state: AskUserResultState;
}

function questionsOf(toolArgs: string | null): AskUserResultQuestion[] | null {
  if (toolArgs === null || toolArgs.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(toolArgs);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const list = (parsed as { questions?: unknown }).questions;
  if (!Array.isArray(list) || list.length === 0 || list.length > 4) return null;
  const questions: AskUserResultQuestion[] = [];
  for (const entry of list) {
    if (entry === null || typeof entry !== "object") return null;
    const { header, question } = entry as Record<string, unknown>;
    if (typeof header !== "string" || typeof question !== "string") return null;
    questions.push({ header, question });
  }
  return questions;
}

/** Parse a line of JSON-quoted values: `"Base", "Solana"`. `null` when it is not one. */
function quotedList(text: string): string[] | null {
  try {
    const parsed: unknown = JSON.parse(`[${text}]`);
    if (!Array.isArray(parsed) || !parsed.every((value) => typeof value === "string")) return null;
    return parsed as string[];
  } catch {
    return null;
  }
}

function answersOf(output: string, count: number): (AskUserResultAnswer | null)[] {
  const answers: (AskUserResultAnswer | null)[] = Array.from({ length: count }, () => null);
  let index = -1;
  for (const line of output.split("\n")) {
    const head = /^(\d+)\. /.exec(line);
    if (head !== null) {
      index = Number(head[1]) - 1;
      continue;
    }
    if (index < 0 || index >= count) continue;
    const chose = /^ {3}Chose: (.*)$/.exec(line);
    const typed = /^ {3}Typed: (.*)$/.exec(line);
    const current = answers[index] ?? { chose: [], typed: null };
    if (chose !== null) {
      const labels = quotedList(chose[1]!);
      if (labels !== null) answers[index] = { ...current, chose: labels };
    } else if (typed !== null) {
      const text = quotedList(typed[1]!);
      if (text !== null && text.length === 1) answers[index] = { ...current, typed: text[0]! };
    }
  }
  return answers;
}

function stateOf(output: string | null, success: boolean | null | undefined, count: number): AskUserResultState {
  if (output === null || output.length === 0) return { kind: "waiting" };
  if (output.startsWith("The user answered your questions.")) {
    return { kind: "answered", answers: answersOf(output, count) };
  }
  if (output.startsWith("The user skipped your questions")) return { kind: "skipped" };
  if (output.startsWith("Your questions expired")) return { kind: "expired" };
  if (output.startsWith("The user did not answer your questions and typed a message")) {
    return { kind: "dismissed_by_message" };
  }
  if (output.startsWith("The user did not answer your questions and started the mission")) {
    return { kind: "dismissed_by_mission_start" };
  }
  if (output.startsWith("ask_user_abandoned")) return { kind: "stopped" };
  return success === false ? { kind: "refused" } : { kind: "waiting" };
}

/** The asked questions and what became of them, or `null` for any other act. */
export function readAskUserResult(act: ToolCallActView): AskUserResultView | null {
  if (act.toolName !== ASK_USER_TOOL_NAME) return null;
  const questions = questionsOf(act.toolArgs);
  if (questions === null) return null;
  return { questions, state: stateOf(act.output, act.success, questions.length) };
}

const STATE_WORDS: Readonly<Record<Exclude<AskUserResultState["kind"], "answered">, string>> = {
  waiting: "Waiting for your answer.",
  skipped: "You skipped this question.",
  expired: "This question expired without an answer.",
  dismissed_by_message: "You typed a message instead of answering.",
  dismissed_by_mission_start: "You started the mission instead of answering.",
  stopped: "The session was stopped before this question was shown.",
  refused: "This question could not be asked.",
};

function AnswerLine({ answer }: { readonly answer: AskUserResultAnswer | null }): JSX.Element {
  if (answer === null) {
    return <p className="mt-1 text-[13px] text-ink-tertiary">No answer recorded.</p>;
  }
  return (
    <div className="mt-1 flex flex-col gap-0.5">
      {answer.chose.length > 0 ? (
        <p className="break-words text-[13.5px] text-ink-primary">
          <span className="text-ink-secondary">Chose: </span>
          {answer.chose.join(", ")}
        </p>
      ) : null}
      {answer.typed !== null ? (
        <p className="whitespace-pre-wrap break-words text-[13.5px] text-ink-primary">
          <span className="text-ink-secondary">Typed: </span>
          {answer.typed}
        </p>
      ) : null}
    </div>
  );
}

export function AskUserResult({ result }: { readonly result: AskUserResultView }): JSX.Element {
  const { questions, state } = result;
  return (
    <div
      data-vex-area="ask-user-result"
      data-vex-ask-user-state={state.kind}
      className="mb-4 mt-1 border border-rule bg-surface-base px-[18px] py-4"
    >
      <p className="font-sans text-[12px] uppercase tracking-wide text-ink-secondary">Vex asked</p>
      <ol className="m-0 mt-2 list-none p-0">
        {questions.map((question, index) => (
          <li key={index} className="mb-3 last:mb-0">
            <p className="text-[12px] font-medium text-ink-secondary">{question.header}</p>
            <p className="whitespace-pre-wrap break-words text-[14.5px] leading-[1.55] text-ink-primary">
              {question.question}
            </p>
            {state.kind === "answered" ? <AnswerLine answer={state.answers[index] ?? null} /> : null}
          </li>
        ))}
      </ol>
      {state.kind !== "answered" ? (
        <p className="mt-2 text-[13px] text-ink-secondary">{STATE_WORDS[state.kind]}</p>
      ) : null}
    </div>
  );
}
