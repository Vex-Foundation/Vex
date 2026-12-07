/**
 * Ask-user DTOs: the questions the agent asked the user in the middle of a
 * turn, and the answers the user sends back.
 *
 * Main validates both directions with these schemas. The limits mirror the
 * engine's (`src/vex-agent/tools/internal/ask-user/schema.ts`): 1 to 4
 * questions, a header of up to 24 characters, a question of up to 300, no
 * options or 2 to 4, labels of up to 60, descriptions of up to 200, and typed
 * "Other" text of up to 500.
 *
 * The answer the renderer sends is rebuilt from the user's clicks, and main
 * checks it again against the STORED questions before anything is written. An
 * answer is never an approval: no channel here approves, signs or moves funds.
 *
 * Question text, headers and labels are model-written. The renderer shows them
 * as plain text only, never as links or markdown.
 */

import { z } from "zod";

export const ASK_USER_DTO_LIMITS = {
  maxQuestions: 4,
  maxOptions: 4,
  headerMax: 24,
  questionMax: 300,
  labelMax: 60,
  descriptionMax: 200,
  otherMax: 500,
} as const;

const L = ASK_USER_DTO_LIMITS;

export const askUserOptionDtoSchema = z.strictObject({
  label: z.string().min(1).max(L.labelMax),
  description: z.string().max(L.descriptionMax).optional(),
});

export const askUserQuestionDtoSchema = z.strictObject({
  header: z.string().min(1).max(L.headerMax),
  question: z.string().min(1).max(L.questionMax),
  multiSelect: z.boolean(),
  options: z.array(askUserOptionDtoSchema).max(L.maxOptions),
});

export const askUserAnswerSchema = z.strictObject({
  selected: z.array(z.string().min(1).max(L.labelMax)).max(L.maxOptions),
  other: z.string().max(L.otherMax).optional(),
});

export const askUserAnswersSchema = z.array(askUserAnswerSchema).min(1).max(L.maxQuestions);

export const askUserStatusSchema = z.enum([
  "pending",
  "answered",
  "skipped",
  "expired",
  "dismissed_by_message",
]);

export const askUserRequestDtoSchema = z.strictObject({
  id: z.string().uuid(),
  sessionId: z.string().min(1).max(200),
  status: askUserStatusSchema,
  questions: z.array(askUserQuestionDtoSchema).min(1).max(L.maxQuestions),
  /** Set only when `status` is `answered`, from the stored row. */
  answers: askUserAnswersSchema.nullable(),
  expiresAt: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type AskUserOptionDto = z.infer<typeof askUserOptionDtoSchema>;
export type AskUserQuestionDto = z.infer<typeof askUserQuestionDtoSchema>;
export type AskUserAnswerDto = z.infer<typeof askUserAnswerSchema>;
export type AskUserStatus = z.infer<typeof askUserStatusSchema>;
export type AskUserRequestDto = z.infer<typeof askUserRequestDtoSchema>;

// ── Channels ────────────────────────────────────────────────────

export const askUserListInputSchema = z.strictObject({
  sessionId: z.string().min(1).max(200),
});

export const askUserListPendingInputSchema = z.strictObject({});

export const askUserListResultSchema = z.strictObject({
  requests: z.array(askUserRequestDtoSchema),
});
export type AskUserListResult = z.infer<typeof askUserListResultSchema>;

export const askUserAnswerInputSchema = z.strictObject({
  sessionId: z.string().min(1).max(200),
  requestId: z.string().uuid(),
  answers: askUserAnswersSchema,
});

export const askUserSkipInputSchema = z.strictObject({
  sessionId: z.string().min(1).max(200),
  requestId: z.string().uuid(),
});

export type AskUserListInput = z.infer<typeof askUserListInputSchema>;
export type AskUserAnswerInput = z.infer<typeof askUserAnswerInputSchema>;
export type AskUserSkipInput = z.infer<typeof askUserSkipInputSchema>;

export const askUserAnswerRefusalSchema = z.enum([
  "invalid_shape",
  "wrong_count",
  "unknown_label",
  "repeated_pick",
  "several_picks_on_single",
  "missing_answer",
  "stored_questions_unreadable",
]);

/**
 * What became of an answer or a skip. A refusal is a VALUE: `already_settled`
 * (answered, skipped, expired or dismissed a moment earlier) and `not_found`
 * are shown by name, never as IPC errors.
 */
export const askUserSettleResultSchema = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("settled") }),
  z.strictObject({ outcome: z.literal("already_settled") }),
  z.strictObject({ outcome: z.literal("not_found") }),
  z.strictObject({
    outcome: z.literal("invalid_answers"),
    reason: askUserAnswerRefusalSchema,
    questionIndex: z.number().int().min(0).nullable(),
  }),
]);
export type AskUserSettleResultDto = z.infer<typeof askUserSettleResultSchema>;

// ── Event ───────────────────────────────────────────────────────

/** Literal kept in sync with the engine's `ASK_USER_EVENT_TYPE`. */
export const ASK_USER_EVENT_TYPE = "engine.ask_user" as const;

/**
 * `EV.askUser.changed`. Bounded to ids, an enum and a timestamp: no question,
 * label or answer rides this event. The renderer treats it as a signal to
 * re-read.
 */
export const askUserEventSchema = z.strictObject({
  type: z.literal(ASK_USER_EVENT_TYPE),
  sessionId: z.string().uuid(),
  requestId: z.string().uuid(),
  kind: z.enum(["requested", "settled"]),
  occurredAt: z.string().datetime({ offset: true }),
});
export type AskUserEventDto = z.infer<typeof askUserEventSchema>;
