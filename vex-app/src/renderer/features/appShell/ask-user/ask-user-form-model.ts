/**
 * The question card's selection model. Pure: no React, no IPC.
 *
 * The answers the card sends are rebuilt from the user's clicks and typing
 * ONLY. The request's own `answers` field (and anything the model may have put
 * there) is never read: `buildAnswers` takes the questions and the selection
 * state, nothing else. Main checks the result again against the stored row.
 *
 * Rules:
 *   - a single-pick question holds one choice: an option, or typed "Other"
 *     text. Picking an option clears the typed text, and typing clears the
 *     picked option;
 *   - a multi-pick question holds any of its options, plus typed text;
 *   - the "Other" box is always offered, and blank text is no answer;
 *   - Submit is active only when every question has an answer that fits.
 */

import { ASK_USER_DTO_LIMITS, type AskUserAnswerDto, type AskUserQuestionDto } from "@shared/schemas/ask-user.js";

export interface QuestionSelection {
  /** Option labels the user picked, in the options' order. */
  readonly selected: readonly string[];
  /** What the user typed in the "Other" box (untrimmed while typing). */
  readonly other: string;
}

export type AskUserSelection = readonly QuestionSelection[];

const EMPTY: QuestionSelection = { selected: [], other: "" };

export function emptySelection(questions: readonly AskUserQuestionDto[]): AskUserSelection {
  return questions.map(() => EMPTY);
}

function replaceAt(state: AskUserSelection, index: number, next: QuestionSelection): AskUserSelection {
  return state.map((entry, i) => (i === index ? next : entry));
}

function inOptionOrder(question: AskUserQuestionDto, labels: ReadonlySet<string>): string[] {
  return question.options.map((option) => option.label).filter((label) => labels.has(label));
}

/** Click an option: pick it, or for a multi-pick question toggle it. */
export function toggleOption(
  state: AskUserSelection,
  questions: readonly AskUserQuestionDto[],
  index: number,
  label: string,
): AskUserSelection {
  const question = questions[index];
  const current = state[index];
  if (question === undefined || current === undefined) return state;
  if (!question.options.some((option) => option.label === label)) return state;

  if (!question.multiSelect) {
    const already = current.selected.length === 1 && current.selected[0] === label;
    return replaceAt(state, index, { selected: already ? [] : [label], other: "" });
  }
  const picked = new Set(current.selected);
  if (picked.has(label)) picked.delete(label);
  else picked.add(label);
  return replaceAt(state, index, { selected: inOptionOrder(question, picked), other: current.other });
}

/** Type in the "Other" box. On a single-pick question it replaces the picked option. */
export function setOther(
  state: AskUserSelection,
  questions: readonly AskUserQuestionDto[],
  index: number,
  text: string,
): AskUserSelection {
  const question = questions[index];
  const current = state[index];
  if (question === undefined || current === undefined) return state;
  const other = text.slice(0, ASK_USER_DTO_LIMITS.otherMax);
  const clearsPick = !question.multiSelect && other.trim().length > 0;
  return replaceAt(state, index, { selected: clearsPick ? [] : current.selected, other });
}

export function isAnswered(selection: QuestionSelection | undefined): boolean {
  if (selection === undefined) return false;
  return selection.selected.length > 0 || selection.other.trim().length > 0;
}

/** Submit is active only when every question has an answer that fits. */
export function canSubmit(questions: readonly AskUserQuestionDto[], state: AskUserSelection): boolean {
  if (questions.length === 0 || state.length !== questions.length) return false;
  return questions.every((question, index) => {
    const selection = state[index];
    if (!isAnswered(selection)) return false;
    const picks = selection!.selected.length + (selection!.other.trim().length > 0 ? 1 : 0);
    return question.multiSelect || picks === 1;
  });
}

/**
 * The answers to send, from the selection state alone. Labels the question
 * does not offer are dropped; typed text is trimmed, and blank text is left
 * out. Returns `null` when the selection cannot be sent.
 */
export function buildAnswers(
  questions: readonly AskUserQuestionDto[],
  state: AskUserSelection,
): AskUserAnswerDto[] | null {
  if (!canSubmit(questions, state)) return null;
  return questions.map((question, index) => {
    const selection = state[index]!;
    const selected = inOptionOrder(question, new Set(selection.selected));
    const other = selection.other.trim();
    return other.length > 0 ? { selected, other } : { selected };
  });
}
