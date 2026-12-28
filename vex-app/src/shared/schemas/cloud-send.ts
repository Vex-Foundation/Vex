/**
 * Sending picked items from this computer to VEX Cloud, as the renderer sees
 * it. The renderer names items by id and may supply only the words the user
 * edited; main reads every item again, filters it and sends it. No pass, web
 * address of Cloud or request body crosses in either direction.
 */

import { z } from "zod";

export const CLOUD_SEND_KINDS = [
  "watchlist",
  "wallet",
  "alert",
  "memory",
  "profile",
  "chat",
  "mission",
  "tool",
] as const;
export const cloudSendKindSchema = z.enum(CLOUD_SEND_KINDS);
export type CloudSendKind = z.infer<typeof cloudSendKindSchema>;

/** The most of each kind one sending may carry. */
export const CLOUD_SEND_LIMITS: Readonly<Record<CloudSendKind, number>> = {
  watchlist: 30,
  wallet: 10,
  alert: 20,
  memory: 100,
  profile: 3,
  chat: 10,
  mission: 10,
  tool: 5,
};

/** The longest text of each kind the user may edit. */
export const CLOUD_SEND_TEXT_LIMITS = { memory: 280, chat: 4_000, mission: 4_000 } as const;

/** Text on the way in may be too long; main then says so by name. */
const RAW_TEXT_MAX = 20_000;
const id = z.string().min(1).max(200);

export const cloudSendOptionSchema = z
  .object({
    id,
    label: z.string().min(1).max(200),
    /** What goes with it, in words. */
    detail: z.string().max(2_000).nullable(),
    /** `ready`: can go as it is. `edit`: goes only with `text`. `blocked`: cannot go. */
    state: z.enum(["ready", "edit", "blocked"]),
    /** Why it is not `ready`, as a sentence. */
    reason: z.string().max(200).nullable(),
    /** Worth knowing before sending it, such as a mission that still runs. */
    warning: z.string().max(200).nullable(),
    /** The words that would be sent, for a memory or a mission the user may edit. */
    text: z.string().max(RAW_TEXT_MAX).nullable(),
    /** The longest `text` may be; null for a kind without one. */
    maxText: z.number().int().positive().nullable(),
    /** A chat only: whether a summary is already stored, so making one calls no model. */
    hasSummary: z.boolean().nullable(),
    /** Given back with the pick, so an item that changed since it was shown is not sent. Null when blocked. */
    seal: z.string().max(64).nullable(),
  })
  .strict();
export type CloudSendOption = z.infer<typeof cloudSendOptionSchema>;

export const cloudSendProblemSchema = z.enum([
  "locked",
  "not_connected",
  "busy",
  "stopped",
  "data_unavailable",
  "nothing_picked",
  "too_many",
  "items_refused",
  "too_large",
  "link_ended",
  "unconfirmed",
  "not_available",
  "invalid_request",
  "too_many_imports",
  "request_changed",
  "rate_limited",
  "unavailable",
  "browser_failed",
  "chat_gone",
  "chat_empty",
  "no_summary",
  "no_model",
  "model_failed",
  "mission_gone",
  "mission_never_ran",
  "mission_cannot_move",
  "mission_changed",
  "mission_not_stopped",
  "mission_not_quiet",
  "mission_sent",
  "mission_other_account",
]);
export type CloudSendProblem = z.infer<typeof cloudSendProblemSchema>;

const refusedItemSchema = z
  .object({ kind: cloudSendKindSchema, id, label: z.string().min(1).max(200).nullable(), reason: z.string().min(1).max(200) })
  .strict();
export type CloudSendRefusedItem = z.infer<typeof refusedItemSchema>;

export const cloudSendRefusedSchema = z
  .object({
    status: z.literal("refused"),
    problem: cloudSendProblemSchema,
    /** One or two sentences to show as they are. */
    message: z.string().min(1).max(300),
    /** The picks at fault, when there are any. Nothing was sent. */
    items: z.array(refusedItemSchema),
  })
  .strict();
const refusedSchema = cloudSendRefusedSchema;
export type CloudSendRefused = z.infer<typeof cloudSendRefusedSchema>;

export const cloudSendOptionsResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("ready"),
      groups: z.array(
        z
          .object({
            kind: cloudSendKindSchema,
            max: z.number().int().positive(),
            items: z.array(cloudSendOptionSchema),
            /** Older items exist that are not listed. */
            more: z.boolean(),
          })
          .strict(),
      ),
    })
    .strict(),
  refusedSchema,
]);
export type CloudSendOptionsResult = z.infer<typeof cloudSendOptionsResultSchema>;

const seal = z.string().min(1).max(64);
const plainPick = z.object({ kind: z.enum(["watchlist", "wallet", "alert", "profile", "tool"]), id, seal }).strict();
/** The words the user saw always come along, so a text that changed since cannot take their place. */
const textPick = z
  .object({ kind: z.enum(["memory", "mission", "chat"]), id, seal, text: z.string().max(RAW_TEXT_MAX) })
  .strict();
export const cloudSendPickSchema = z.union([plainPick, textPick]);
export type CloudSendPick = z.infer<typeof cloudSendPickSchema>;

export const cloudSendInputSchema = z
  .object({
    picks: z
      .array(cloudSendPickSchema)
      .max(1_000)
      .refine((picks) => new Set(picks.map((pick) => `${pick.kind}:${pick.id}`)).size === picks.length, {
        message: "Each item once.",
      }),
  })
  .strict();
export type CloudSendInput = z.infer<typeof cloudSendInputSchema>;

export const cloudSendResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("sent"),
      count: z.number().int().positive(),
      /** When Cloud deletes what was not reviewed. */
      expiresAt: z.string().min(1).max(40),
      /** False when the browser did not open: offer `openReview`. */
      opened: z.boolean(),
    })
    .strict(),
  refusedSchema,
]);
export type CloudSendResult = z.infer<typeof cloudSendResultSchema>;

/** One chat to carry on with in Cloud: the only item of its sending. */
export const cloudSendChatInputSchema = z.object({ sessionId: id }).strict();
export type CloudSendChatInput = z.infer<typeof cloudSendChatInputSchema>;

export const cloudSendChatResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ready"), chat: cloudSendOptionSchema }).strict(),
  refusedSchema,
]);
export type CloudSendChatResult = z.infer<typeof cloudSendChatResultSchema>;

export const cloudSendContinueInputSchema = z.object({ sessionId: id, seal, text: z.string().max(RAW_TEXT_MAX) }).strict();
export type CloudSendContinueInput = z.infer<typeof cloudSendContinueInputSchema>;

/**
 * `useModel` only when the user was told that their own model writes it and may cost something.
 * `renew` has it write a new summary where one is already stored.
 */
export const cloudSendSummarizeInputSchema = z
  .object({ sessionId: id, useModel: z.boolean(), renew: z.boolean().optional() })
  .strict()
  .refine(({ useModel, renew }) => useModel || renew !== true, { message: "Only a model writes a new summary." });
export type CloudSendSummarizeInput = z.infer<typeof cloudSendSummarizeInputSchema>;

export const cloudSendSummaryResultSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("ready"),
      summary: z.string().min(1).max(CLOUD_SEND_TEXT_LIMITS.chat),
      source: z.enum(["stored", "model"]),
    })
    .strict(),
  refusedSchema,
]);
export type CloudSendSummaryResult = z.infer<typeof cloudSendSummaryResultSchema>;

export const cloudSendOpenResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("opened") }).strict(),
  refusedSchema,
]);
export type CloudSendOpenResult = z.infer<typeof cloudSendOpenResultSchema>;

export const cloudSendEmptyInputSchema = z.object({}).strict();
