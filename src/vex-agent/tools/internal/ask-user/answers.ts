/**
 * AskUser: check the user's answers against the questions that were asked, and
 * write the tool result the model reads.
 *
 * The check runs against the STORED questions, never against anything the
 * model or the renderer sent alongside the answers. It refuses an unknown
 * label, several picks on a single-pick question (the "Other" box counts as a
 * pick), a repeated pick, a missing answer, and a count that does not match.
 *
 * An answer is never an approval. The result says so in its last sentence,
 * every time, because the next thing the model does may move money and that
 * still needs its own approval.
 */

import {
  AskUserAnswersSchema,
  type AskUserAnswer,
  type AskUserAnswers,
  type AskUserQuestions,
} from "./schema.js";

export const NOT_AN_APPROVAL = "This is not approval of any action.";

export type AskUserAnswerRefusal =
  | "invalid_shape"
  | "wrong_count"
  | "unknown_label"
  | "repeated_pick"
  | "several_picks_on_single"
  | "missing_answer";

export type AskUserAnswerCheck =
  | { readonly ok: true; readonly answers: AskUserAnswers }
  | {
      readonly ok: false;
      readonly reason: AskUserAnswerRefusal;
      /** The question the refusal is about, counted from 0, when there is one. */
      readonly questionIndex: number | null;
    };

function refuse(reason: AskUserAnswerRefusal, questionIndex: number | null = null): AskUserAnswerCheck {
  return { ok: false, reason, questionIndex };
}

/**
 * Check submitted answers against the asked questions. On success the answers
 * come back normalised: blank "Other" text is dropped.
 */
export function checkAnswers(questions: AskUserQuestions, submitted: unknown): AskUserAnswerCheck {
  const parsed = AskUserAnswersSchema.safeParse(submitted);
  if (!parsed.success) return refuse("invalid_shape");
  if (parsed.data.length !== questions.length) return refuse("wrong_count");

  const normalised: AskUserAnswer[] = [];
  for (const [index, question] of questions.entries()) {
    const answer = parsed.data[index]!;
    const labels = new Set((question.options ?? []).map((option) => option.label));
    const other = answer.other !== undefined && answer.other.length > 0 ? answer.other : undefined;

    if (answer.selected.some((label) => !labels.has(label))) return refuse("unknown_label", index);
    if (new Set(answer.selected).size !== answer.selected.length) return refuse("repeated_pick", index);

    const picks = answer.selected.length + (other === undefined ? 0 : 1);
    if (picks === 0) return refuse("missing_answer", index);
    if (question.multiSelect !== true && picks > 1) return refuse("several_picks_on_single", index);

    normalised.push(other === undefined ? { selected: answer.selected } : { selected: answer.selected, other });
  }
  return { ok: true, answers: normalised };
}

/**
 * The tool result for answered questions. Every value the model or the user
 * wrote is quoted, so the result cannot be read as an instruction from Vex.
 * Call it only with answers that passed `checkAnswers` for these questions.
 */
export function answersText(questions: AskUserQuestions, answers: AskUserAnswers): string {
  const lines = ["The user answered your questions."];
  for (const [index, question] of questions.entries()) {
    const answer = answers[index];
    lines.push(`${index + 1}. ${JSON.stringify(question.header)}: ${JSON.stringify(question.question)}`);
    if (answer === undefined) continue;
    if (answer.selected.length > 0) {
      lines.push(`   Chose: ${answer.selected.map((label) => JSON.stringify(label)).join(", ")}`);
    }
    if (answer.other !== undefined) {
      lines.push(`   Typed: ${JSON.stringify(answer.other)}`);
    }
  }
  lines.push(NOT_AN_APPROVAL);
  return lines.join("\n");
}
