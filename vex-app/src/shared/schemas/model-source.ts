/**
 * A chat's chosen source (VEX Cloud's per-chat key), on its own so a schema
 * that names it (`sessions.ts`) does not pull in the provider names.
 */

import { z } from "zod";

/** An own key's id, the shape main gives every key (`models/own-keys.ts`). */
export const modelSourceKeyIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

/**
 * What a chat runs on when it does not run on the account's default (VEX
 * Cloud lets a chat pick its key): one of the user's saved own keys, by its
 * id, or Vex Inference. Absent means the default: the default key while
 * chats run on own keys, Vex Inference while they run there.
 */
export const modelSourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("key"), keyId: modelSourceKeyIdSchema }).strict(),
  z.object({ kind: z.literal("vex") }).strict(),
]);
export type ModelSource = z.infer<typeof modelSourceSchema>;
