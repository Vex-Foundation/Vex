/**
 * The bridge's strict schema for `EV.engine.inferenceNotice` accepts the
 * foreign withdrawal notice the engine emits and refuses an extra field
 * (the bridge drops what fails, so a widened payload never reaches a window).
 */

import { describe, expect, it } from "vitest";
import { inferenceNoticeEventSchema } from "../schemas/inference-notice.js";

const NOTICE = {
  type: "engine.inference.notice",
  kind: "vex_inference_foreign_withdrawal",
  sessionId: "session-1",
  missionRunId: null,
  provider: "vexcloud",
  withdrawalId: "wd_foreign",
  amountWei: "6000000000000000000000",
  destination: "0x2222222222222222222222222222222222222222",
  releaseAt: "2026-10-22T00:00:00.000Z",
  occurredAt: "2026-10-21T12:00:00.000Z",
} as const;

describe("the foreign withdrawal notice on the wire", () => {
  it("parses the engine's shape", () => {
    expect(inferenceNoticeEventSchema.safeParse(NOTICE).success).toBe(true);
  });

  it("refuses an extra field and a malformed amount", () => {
    expect(inferenceNoticeEventSchema.safeParse({ ...NOTICE, bearer: "x" }).success).toBe(false);
    expect(inferenceNoticeEventSchema.safeParse({ ...NOTICE, amountWei: "6000.5" }).success).toBe(false);
  });
});

const FALLBACK = {
  type: "engine.inference.notice",
  kind: "session_model_fallback",
  sessionId: "session-1",
  missionRunId: null,
  provider: "vexcloud",
  model: "anthropic/claude-haiku-5.5",
  pickedProvider: "openrouter",
  pickedModel: "deepseek/deepseek-v4-flash",
  occurredAt: "2026-10-23T12:00:00.000Z",
} as const;

describe("the session model fallback notice on the wire (F06)", () => {
  it("parses the engine's shape", () => {
    expect(inferenceNoticeEventSchema.safeParse(FALLBACK).success).toBe(true);
  });

  it("parses a pick made on the user's own provider", () => {
    expect(
      inferenceNoticeEventSchema.safeParse({ ...FALLBACK, provider: "openai-compatible", pickedProvider: "openai-compatible" })
        .success,
    ).toBe(true);
  });

  it("refuses an extra field, an unknown backend and a malformed model id", () => {
    expect(inferenceNoticeEventSchema.safeParse({ ...FALLBACK, prompt: "x" }).success).toBe(false);
    expect(inferenceNoticeEventSchema.safeParse({ ...FALLBACK, pickedProvider: "anthropic" }).success).toBe(false);
    expect(inferenceNoticeEventSchema.safeParse({ ...FALLBACK, pickedModel: "-model with spaces" }).success).toBe(false);
    expect(inferenceNoticeEventSchema.safeParse({ ...FALLBACK, missionRunId: "run-1" }).success).toBe(false);
  });
});
