/**
 * The Needs you navigation event: main sends it after a click on the "Vex
 * needs you" system notification, once it has brought the window forward.
 *
 * `item` names what to open by ids only (the same fields the in-app Needs
 * you key opens by), or is `null` for the Needs you page: several items were
 * in the notification, or the one it named was handled or expired before the
 * click. It carries no title, amount or address, and it never asks the
 * renderer to decide anything: the renderer only opens.
 */

import { z } from "zod";

const idSchema = z.string().min(1).max(200);

export const needsYouOpenItemSchema = z
  .object({
    kind: z.enum(["approval", "recover", "contract", "form", "withdrawal", "question"]),
    sessionId: idSchema.nullable(),
    projectId: idSchema.nullable(),
    approvalId: idSchema.nullable(),
  })
  .strict();
export type NeedsYouOpenItem = z.infer<typeof needsYouOpenItemSchema>;

export const needsYouOpenEventSchema = z
  .object({
    item: needsYouOpenItemSchema.nullable(),
  })
  .strict();
export type NeedsYouOpenEvent = z.infer<typeof needsYouOpenEventSchema>;
