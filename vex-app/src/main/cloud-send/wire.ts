/**
 * The one request that sends picked items to VEX Cloud, exactly as Cloud
 * accepts it. Every body is checked against this before it leaves.
 */

import { z } from "zod";
import { CLOUD_SEND_LIMITS, CLOUD_SEND_TEXT_LIMITS } from "@shared/schemas/cloud-send.js";
import { cleanLine, cleanText } from "@shared/plain-text.js";

/** The largest body Cloud reads. */
export const MAX_BODY_BYTES = 256 * 1024;

const line = (max: number) =>
  z.string().min(1).max(max).refine((value) => cleanLine(value) === value, "One plain line.");
const text = (max: number) =>
  z.string().min(1).max(max).refine((value) => cleanText(value) === value, "Plain text.");

const assetSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("token"), chain: line(64), address: line(128) }),
  z.strictObject({
    type: z.literal("lighter"),
    environment: z.enum(["core", "rhc"]),
    product: z.enum(["perp", "spot"]),
    symbol: line(32),
  }),
]);
export type CloudImportAsset = z.infer<typeof assetSchema>;

/** https, and nothing in the address that could carry a sign-in. */
function isPlainHttps(value: string): boolean {
  if (/[?#]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

/** What goes with a mission that was stopped here to go on there. */
const handoverSchema = z.strictObject({
  successCriteria: text(2_000).nullable(),
  venues: z.array(line(40)).max(20),
  endsAt: z.iso.datetime().nullable(),
  stoppedAt: z.iso.datetime(),
  progress: text(4_000).nullable(),
  staysBehind: z.array(line(200)).max(50),
});

const itemSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("watchlist"), asset: assetSchema, label: line(80) }),
  z.strictObject({ kind: z.literal("wallet"), chain: line(64), address: line(128), label: line(40).nullable() }),
  z.strictObject({
    kind: z.literal("alert"),
    asset: assetSchema,
    label: line(80),
    condition: z.enum(["above", "below", "rises_pct", "falls_pct"]),
    value: z.string().max(40).regex(/^(?=.*[1-9])(0|[1-9]\d*)(\.\d+)?$/),
    note: line(140).nullable(),
  }),
  z.strictObject({ kind: z.literal("memory"), text: line(CLOUD_SEND_TEXT_LIMITS.memory) }),
  z.strictObject({
    kind: z.literal("profile"),
    field: z.enum(["display_name", "timezone", "response_style"]),
    value: line(64),
  }),
  z.strictObject({ kind: z.literal("chat"), title: line(120), summary: text(CLOUD_SEND_TEXT_LIMITS.chat) }),
  z.strictObject({
    kind: z.literal("mission"),
    title: line(120).nullable(),
    goal: text(CLOUD_SEND_TEXT_LIMITS.mission),
    handover: handoverSchema.optional(),
  }),
  z.strictObject({ kind: z.literal("tool"), name: line(100), endpoint: line(2_000).refine(isPlainHttps) }),
]);
export type CloudImportItem = z.infer<typeof itemSchema>;

export const cloudImportRequestSchema = z.strictObject({
  requestKey: z.uuid(),
  items: z
    .array(itemSchema)
    .min(1)
    .max(200)
    .superRefine((items, ctx) => {
      for (const [kind, max] of Object.entries(CLOUD_SEND_LIMITS))
        if (items.filter((item) => item.kind === kind).length > max)
          ctx.addIssue({ code: "custom", message: `At most ${max} of ${kind}.` });
      const fields = items.flatMap((item) => (item.kind === "profile" ? [item.field] : []));
      if (new Set(fields).size !== fields.length) ctx.addIssue({ code: "custom", message: "One of each profile field." });
      if (items.length > 1 && items.some((item) => item.kind === "mission" && item.handover !== undefined))
        ctx.addIssue({ code: "custom", message: "A mission that goes on there is sent alone." });
    }),
});
export type CloudImportRequest = z.infer<typeof cloudImportRequestSchema>;
