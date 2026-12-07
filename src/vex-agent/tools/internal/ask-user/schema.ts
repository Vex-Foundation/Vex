/**
 * AskUser: the shape of the questions the agent may ask, and of the answers the
 * user may give.
 *
 * Limits: 1 to 4 questions. Each has a header of up to 24 characters, the
 * question of up to 300, an optional `multiSelect`, and either no options or 2
 * to 4. Each option has a label of up to 60 characters and an optional
 * description of up to 200. Labels are unique within a question. Typed "Other"
 * text is up to 500 characters, and the "Other" box is always offered.
 *
 * Headers and labels are one line each: they render as plain text in a card,
 * never as links or markdown, and a line break has no place in either.
 *
 * `answers` is filled by the question card only. If the model sends one it is
 * dropped here and never read: the answers are rebuilt from the user's clicks.
 */

import { z } from "zod";

export const ASK_USER_LIMITS = {
  maxQuestions: 4,
  minOptions: 2,
  maxOptions: 4,
  headerMax: 24,
  questionMax: 300,
  labelMax: 60,
  descriptionMax: 200,
  otherMax: 500,
} as const;

const ONE_LINE = /^[^\r\n]*$/;

const OptionSchema = z.strictObject({
  label: z.string().trim().min(1).max(ASK_USER_LIMITS.labelMax).regex(ONE_LINE),
  description: z.string().trim().min(1).max(ASK_USER_LIMITS.descriptionMax).optional(),
});

const QuestionSchema = z
  .strictObject({
    header: z.string().trim().min(1).max(ASK_USER_LIMITS.headerMax).regex(ONE_LINE),
    question: z.string().trim().min(1).max(ASK_USER_LIMITS.questionMax),
    multiSelect: z.boolean().optional(),
    options: z.array(OptionSchema).max(ASK_USER_LIMITS.maxOptions).optional(),
  })
  .superRefine((q, ctx) => {
    const options = q.options ?? [];
    if (options.length === 1) {
      ctx.addIssue({ code: "custom", path: ["options"], message: "give no options, or 2 to 4" });
    }
    const seen = new Set<string>();
    for (const option of options) {
      const key = option.label.toLowerCase();
      if (seen.has(key)) {
        ctx.addIssue({ code: "custom", path: ["options"], message: `the label "${option.label}" is used twice` });
      }
      seen.add(key);
    }
  });

export const AskUserQuestionsSchema = z.array(QuestionSchema).min(1).max(ASK_USER_LIMITS.maxQuestions);

export type AskUserOption = z.infer<typeof OptionSchema>;
export type AskUserQuestion = z.infer<typeof QuestionSchema>;
export type AskUserQuestions = z.infer<typeof AskUserQuestionsSchema>;

/**
 * One answer per question, in the questions' order. `selected` holds option
 * labels; `other` is text the user typed into the "Other" box.
 */
const AnswerSchema = z.strictObject({
  selected: z.array(z.string()).max(ASK_USER_LIMITS.maxOptions),
  other: z.string().trim().max(ASK_USER_LIMITS.otherMax).optional(),
});

export const AskUserAnswersSchema = z.array(AnswerSchema).min(1).max(ASK_USER_LIMITS.maxQuestions);

export type AskUserAnswer = z.infer<typeof AnswerSchema>;
export type AskUserAnswers = z.infer<typeof AskUserAnswersSchema>;

export type AskUserArgsParse =
  | { readonly ok: true; readonly questions: AskUserQuestions }
  | { readonly ok: false; readonly message: string };

function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => {
      const where = issue.path.length > 0 ? issue.path.join(".") : "arguments";
      return `${where}: ${issue.message}`;
    })
    .join("; ");
}

/**
 * Parse the model's call. Only `questions` is read; an `answers` key is
 * accepted and dropped, and any other key is refused.
 */
export function parseAskUserArgs(args: unknown): AskUserArgsParse {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return { ok: false, message: "AskUser takes an object with `questions`." };
  }
  const unknownKeys = Object.keys(args).filter((key) => key !== "questions" && key !== "answers");
  if (unknownKeys.length > 0) {
    return { ok: false, message: `AskUser takes only \`questions\`, not ${unknownKeys.join(", ")}.` };
  }
  return parseAskUserQuestions((args as { questions?: unknown }).questions);
}

/** Parse a question list, from a call or from a stored row. */
export function parseAskUserQuestions(questions: unknown): AskUserArgsParse {
  const parsed = AskUserQuestionsSchema.safeParse(questions);
  if (!parsed.success) {
    return { ok: false, message: `The questions do not fit the limits: ${describeIssues(parsed.error)}.` };
  }
  return { ok: true, questions: parsed.data };
}
