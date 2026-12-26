/**
 * This computer's link to a VEX Cloud account, as the renderer sees it.
 *
 * No secret and no address crosses in either direction: the renderer learns
 * where the link stands and which account it is, and may start, answer,
 * cancel or disconnect.
 */

import { z } from "zod";

export const cloudLinkProblemSchema = z.enum([
  "unavailable",
  "link_ended",
  "invalid_code",
  "too_many_links",
  "account_unnamed",
  "not_available",
  "rate_limited",
  "locked",
  "browser_failed",
  "timed_out",
]);
export type CloudLinkProblem = z.infer<typeof cloudLinkProblemSchema>;

const account = z.string().min(1).max(320);

export const cloudLinkViewSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("locked") }).strict(),
  z.object({ status: z.literal("none"), problem: cloudLinkProblemSchema.nullable() }).strict(),
  /** The browser is open; the user has not come back yet. */
  z.object({ status: z.literal("waiting") }).strict(),
  /** Approved in the browser: is this account yours? */
  z.object({ status: z.literal("asking"), account }).strict(),
  z.object({ status: z.literal("connected"), account, expiresAt: z.string().min(1).max(40) }).strict(),
  /** Disconnected here; Cloud has not confirmed it yet. */
  z.object({ status: z.literal("ending"), account }).strict(),
]);
export type CloudLinkView = z.infer<typeof cloudLinkViewSchema>;

export const cloudLinkEmptyInputSchema = z.object({}).strict();
export const cloudLinkAnswerInputSchema = z.object({ mine: z.boolean() }).strict();
export type CloudLinkAnswerInput = z.infer<typeof cloudLinkAnswerInputSchema>;
