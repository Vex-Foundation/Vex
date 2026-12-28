/**
 * Continuing one stopped mission in VEX Cloud, as the renderer sees it.
 *
 * The renderer names the mission by its chat and may supply only the note the
 * user edited. Main reads everything else again, stops the mission, proves it
 * quiet and sends it. While it is there, main refuses every run of it here.
 */

import { z } from "zod";
import { cloudSendRefusedSchema } from "./cloud-send.js";

/** The longest note about how far the mission came. */
export const CLOUD_MISSION_PROGRESS_MAX = 4_000;

const id = z.string().min(1).max(200);
const words = z.array(z.string().min(1).max(200)).max(50);

/** `sending`: no clear answer yet. `offered`: the user may start it there. `started`: they did. */
export const cloudMissionStateSchema = z.enum(["sending", "offered", "started"]);
export type CloudMissionState = z.infer<typeof cloudMissionStateSchema>;

export const cloudMissionViewSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("ready"),
      missionId: id,
      title: z.string().max(200).nullable(),
      goal: z.string().min(1).max(4_000),
      /** Its run is not over: continuing stops it first. */
      running: z.boolean(),
      /** Where it may go on there. */
      goesOn: words,
      /** What it used or may use that has no match there. */
      cannotGoOn: words,
      /** Orders, stops and positions that stay as they are. */
      staysBehind: words,
      /** What of the mission is not sent, as sentences. */
      notes: words,
      progress: z.string().max(CLOUD_MISSION_PROGRESS_MAX),
      /** Given back with the press, so a mission that changed since is not sent. */
      seal: z.string().min(1).max(64),
    })
    .strict(),
  z.object({ status: z.literal("handed_over"), missionId: id, state: cloudMissionStateSchema }).strict(),
  cloudSendRefusedSchema,
]);
export type CloudMissionView = z.infer<typeof cloudMissionViewSchema>;

export const cloudMissionSessionInputSchema = z.object({ sessionId: id }).strict();
export type CloudMissionSessionInput = z.infer<typeof cloudMissionSessionInputSchema>;

export const cloudMissionInputSchema = z.object({ sessionId: id, missionId: id }).strict();
export type CloudMissionInput = z.infer<typeof cloudMissionInputSchema>;

export const cloudMissionContinueInputSchema = z
  .object({ sessionId: id, missionId: id, seal: z.string().min(1).max(64), progress: z.string().max(20_000) })
  .strict();
export type CloudMissionContinueInput = z.infer<typeof cloudMissionContinueInputSchema>;

export const cloudMissionSentSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("sent"),
      /** When Cloud deletes it if it was not started. */
      expiresAt: z.string().min(1).max(40),
      /** False when the browser did not open. */
      opened: z.boolean(),
    })
    .strict(),
  cloudSendRefusedSchema,
]);
export type CloudMissionSent = z.infer<typeof cloudMissionSentSchema>;

export const cloudMissionHandoverSchema = z.object({ state: cloudMissionStateSchema.nullable() }).strict();
export type CloudMissionHandover = z.infer<typeof cloudMissionHandoverSchema>;

/** `confirmed`, only after an `unsure` and only after the user said they looked and it is not running in VEX Cloud. */
export const cloudMissionTakeBackInputSchema = cloudMissionInputSchema.extend({ confirmed: z.boolean() }).strict();
export type CloudMissionTakeBackInput = z.infer<typeof cloudMissionTakeBackInputSchema>;

export const cloudMissionTakeBackResultSchema = z.discriminatedUnion("status", [
  /** It may run here again. */
  z.object({ status: z.literal("free") }).strict(),
  /** It was started in VEX Cloud, so it never runs here again. */
  z.object({ status: z.literal("started") }).strict(),
  /** VEX Cloud answered, but not that it is not running there. Only the user can say that, with `confirmed`. */
  z.object({ status: z.literal("unsure") }).strict(),
  cloudSendRefusedSchema,
]);
export type CloudMissionTakeBackResult = z.infer<typeof cloudMissionTakeBackResultSchema>;
