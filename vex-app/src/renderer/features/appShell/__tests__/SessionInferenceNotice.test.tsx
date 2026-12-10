/**
 * The D16 notice on the turn: retained per session from the engine event,
 * shown as a fill plus a word with the figures, dismissible, and bounded.
 */

import type { JSX } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { InferenceNoticeEvent } from "@shared/schemas/inference-notice.js";
import { useInferenceNoticeRetentionSync } from "../../../lib/api/inference-notices.js";
import { MAX_SESSIONS, useInferenceNoticeStore } from "../../../stores/inferenceNoticeStore.js";
import { makeEngineBridgeStub } from "../../../test/engine-bridge-stub.js";
import { SessionInferenceNotice } from "../SessionInferenceNotice.js";

const SESSION = "3f0d2f7a-1c2b-4b3c-8d4e-5f6a7b8c9d0e";

type ClampNotice = Extract<InferenceNoticeEvent, { kind: "max_tokens_clamped" }>;

function notice(overrides: Partial<ClampNotice> = {}): ClampNotice {
  return {
    type: "engine.inference.notice",
    kind: "max_tokens_clamped",
    sessionId: SESSION,
    missionRunId: null,
    provider: "vexcloud",
    model: "anthropic/claude-haiku-5.5",
    requested: 16_384,
    effective: 4_096,
    reason: "balance",
    occurredAt: "2026-10-20T12:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  useInferenceNoticeStore.setState({ bySessionId: {} });
});

afterEach(() => {
  cleanup();
});

describe("SessionInferenceNotice", () => {
  it("renders nothing without a notice", () => {
    const { container } = render(<SessionInferenceNotice sessionId={SESSION} />);
    expect(container.firstChild).toBeNull();
  });

  it("a balance clamp says so with the figures and the next step", () => {
    act(() => useInferenceNoticeStore.getState().record(notice()));
    render(<SessionInferenceNotice sessionId={SESSION} />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("data-vex-inference-notice")).toBe("balance");
    expect(status.textContent).toContain("Answer limit lowered");
    expect(status.textContent).toContain("4,096 of 16,384 tokens");
    expect(status.textContent).toContain("Top up VEX");
  });

  it("a low-balance crossing names the balance, the alert line and the next step", () => {
    act(() =>
      useInferenceNoticeStore.getState().record({
        type: "engine.inference.notice",
        kind: "vex_inference_balance_low",
        sessionId: SESSION,
        missionRunId: null,
        provider: "vexcloud",
        alertPercent: 20,
        balanceWei: "15000000000000000000",
        thresholdWei: "20000000000000000000",
        referenceWei: "100000000000000000000",
        occurredAt: "2026-10-21T12:00:00.000Z",
      }),
    );
    render(<SessionInferenceNotice sessionId={SESSION} />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("data-vex-inference-notice")).toBe("balance_low");
    expect(status.textContent).toContain("Balance low");
    expect(status.textContent).toContain("15 VEX");
    expect(status.textContent).toContain("20% alert");
    expect(status.textContent).toContain("Top up VEX");
    expect(screen.getByRole("button", { name: "Dismiss the low balance notice" })).toBeTruthy();
  });

  it("a withdrawal this app did not start names the amount, the address and the way to cancel it", () => {
    act(() =>
      useInferenceNoticeStore.getState().record({
        type: "engine.inference.notice",
        kind: "vex_inference_foreign_withdrawal",
        sessionId: SESSION,
        missionRunId: null,
        provider: "vexcloud",
        withdrawalId: "wd_foreign",
        amountWei: "6000000000000000000000",
        destination: "0x2222222222222222222222222222222222222222",
        releaseAt: "2026-10-22T00:00:00.000Z",
        occurredAt: "2026-10-21T12:00:00.000Z",
      }),
    );
    render(<SessionInferenceNotice sessionId={SESSION} />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("data-vex-inference-notice")).toBe("foreign_withdrawal");
    expect(status.textContent).toContain("A withdrawal you did not start in this app is waiting: 6,000 VEX to 0x2222…2222");
    expect(status.textContent).toContain("cancel it now in Funding, Withdraw");
    expect(screen.getByRole("button", { name: "Dismiss the withdrawal notice" })).toBeTruthy();
  });

  it("a pick made under the other backend names both models and the way to change it", () => {
    act(() =>
      useInferenceNoticeStore.getState().record({
        type: "engine.inference.notice",
        kind: "session_model_fallback",
        sessionId: SESSION,
        missionRunId: null,
        provider: "vexcloud",
        model: "anthropic/claude-haiku-5.5",
        pickedProvider: "openrouter",
        pickedModel: "deepseek/deepseek-v4-flash",
        occurredAt: "2026-10-23T12:00:00.000Z",
      }),
    );
    render(<SessionInferenceNotice sessionId={SESSION} />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("data-vex-inference-notice")).toBe("session_model_fallback");
    expect(status.textContent).toContain("Ran on your default model");
    expect(status.textContent).toContain(
      "This session's model, deepseek-v4-flash, was picked for OpenRouter, so this turn ran on claude-haiku-5.5, your default for Vex Inference.",
    );
    expect(status.textContent).toContain("Pick a model in the composer");
    expect(screen.getByRole("button", { name: "Dismiss the model notice" })).toBeTruthy();
  });

  it("a pick on your own key the default key no longer runs says the default key moved", () => {
    act(() =>
      useInferenceNoticeStore.getState().record({
        type: "engine.inference.notice",
        kind: "session_model_fallback",
        sessionId: SESSION,
        missionRunId: null,
        provider: "openai-compatible",
        model: "llama-3.3-70b-versatile",
        pickedProvider: "openai-compatible",
        pickedModel: "gpt-5.2",
        occurredAt: "2026-12-10T12:00:00.000Z",
      }),
    );
    render(<SessionInferenceNotice sessionId={SESSION} />);
    expect(screen.getByRole("status").textContent).toContain(
      "This session's model, gpt-5.2, is not one your default key runs now, so this turn ran on llama-3.3-70b-versatile, that key's default.",
    );
  });

  it("a pick made on your own provider names it in lower case", () => {
    act(() =>
      useInferenceNoticeStore.getState().record({
        type: "engine.inference.notice",
        kind: "session_model_fallback",
        sessionId: SESSION,
        missionRunId: null,
        provider: "vexcloud",
        model: "anthropic/claude-haiku-5.5",
        pickedProvider: "openai-compatible",
        pickedModel: "llama-3.1-8b-instant",
        occurredAt: "2026-12-10T12:00:00.000Z",
      }),
    );
    render(<SessionInferenceNotice sessionId={SESSION} />);
    expect(screen.getByRole("status").textContent).toContain(
      "was picked for your own provider, so this turn ran on claude-haiku-5.5, your default for Vex Inference.",
    );
  });

  it.each([
    ["the default key's model", "llama-3.3-70b-versatile", ", its own model, instead of llama-3.3-70b-versatile."],
    ["a pick", "llama-3.1-8b-instant", ", its own model, instead of llama-3.1-8b-instant."],
  ])("another key that answered %s runs its own model, and the turn says so", (_case, model, clause) => {
    act(() =>
      useInferenceNoticeStore.getState().record({
        type: "engine.inference.notice",
        kind: "own_key_fallback",
        sessionId: SESSION,
        missionRunId: null,
        provider: "openai-compatible",
        model,
        servedProvider: "openrouter",
        servedProviderName: "Your OpenRouter key",
        servedModel: "anthropic/claude-sonnet-4.5",
        reason: "rate_limited",
        occurredAt: "2026-12-10T12:00:00.000Z",
      }),
    );
    render(<SessionInferenceNotice sessionId={SESSION} />);
    const status = screen.getByRole("status");
    expect(status.getAttribute("data-vex-inference-notice")).toBe("own_key_fallback");
    expect(status.textContent).toContain(
      `Your default key is rate limited, so nothing was charged there. This turn ran on claude-sonnet-4.5 with your OpenRouter key${clause}`,
    );
  });

  it("a backup on the same model needs no clause", () => {
    act(() =>
      useInferenceNoticeStore.getState().record({
        type: "engine.inference.notice",
        kind: "own_key_fallback",
        sessionId: SESSION,
        missionRunId: null,
        provider: "openrouter",
        model: "anthropic/claude-sonnet-4.5",
        servedProvider: "openrouter",
        servedProviderName: "Your OpenRouter key",
        servedModel: "anthropic/claude-sonnet-4.5",
        reason: "key_refused",
        occurredAt: "2026-12-10T12:00:00.000Z",
      }),
    );
    render(<SessionInferenceNotice sessionId={SESSION} />);
    expect(screen.getByRole("status").textContent).toContain(
      "This turn ran on claude-sonnet-4.5 with your OpenRouter key. Check your keys in Settings, Models.",
    );
  });

  it("the key this chat chose refused the turn: the notice names it, not the default key", () => {
    act(() =>
      useInferenceNoticeStore.getState().record({
        type: "engine.inference.notice",
        kind: "own_key_fallback",
        sessionId: SESSION,
        missionRunId: null,
        provider: "openai-compatible",
        model: "llama-3.3-70b-versatile",
        servedProvider: "openai-compatible",
        servedProviderName: "Your OpenAI key",
        servedModel: "gpt-5.2",
        reason: "rate_limited",
        fromChosenKey: true,
        occurredAt: "2026-12-10T12:00:00.000Z",
      }),
    );
    render(<SessionInferenceNotice sessionId={SESSION} />);
    expect(screen.getByRole("status").textContent).toContain(
      "The key this chat runs on is rate limited, so nothing was charged there. This turn ran on gpt-5.2 with your OpenAI key, its own model, instead of llama-3.3-70b-versatile.",
    );
  });

  it.each([
    [{ kind: "key" as const, name: "Your Groq key", reason: "key_unverified" as const }, "your Groq key is not verified now"],
    [{ kind: "key" as const, name: null, reason: "key_removed" as const }, "the key this chat ran on is no longer in your keys"],
    [{ kind: "vex" as const, name: "Vex Inference", reason: "signed_out" as const }, "Vex Inference needs a sign-in"],
    [{ kind: "key" as const, name: "Your Groq key", reason: "model_unavailable" as const }, "your Groq key no longer runs it"],
  ])("a chat whose chosen source cannot run its pick says why and that the default ran (%#)", (pickedSource, why) => {
    act(() =>
      useInferenceNoticeStore.getState().record({
        type: "engine.inference.notice",
        kind: "session_model_fallback",
        sessionId: SESSION,
        missionRunId: null,
        provider: "openrouter",
        model: "anthropic/claude-sonnet-4.5",
        pickedProvider: "openai-compatible",
        pickedModel: "llama-3.1-8b-instant",
        pickedSource,
        occurredAt: "2026-12-10T12:00:00.000Z",
      }),
    );
    render(<SessionInferenceNotice sessionId={SESSION} />);
    expect(screen.getByRole("status").textContent).toContain(
      `This chat's model, llama-3.1-8b-instant, could not run: ${why}. This turn ran on claude-sonnet-4.5, your default.`,
    );
  });

  it("a model-limit clamp has no top-up advice", () => {
    act(() => useInferenceNoticeStore.getState().record(notice({ reason: "model_limit", requested: 200_000, effective: 65_536 })));
    render(<SessionInferenceNotice sessionId={SESSION} />);
    const status = screen.getByRole("status");
    expect(status.textContent).toContain("Answer limit capped");
    expect(status.textContent).not.toContain("Top up");
  });

  it("is per session and dismissible", () => {
    act(() => useInferenceNoticeStore.getState().record(notice({ sessionId: "other-session" })));
    const { container } = render(<SessionInferenceNotice sessionId={SESSION} />);
    expect(container.firstChild).toBeNull();
    act(() => useInferenceNoticeStore.getState().record(notice()));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss the answer limit notice" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("the store is bounded: the oldest session's notice is evicted first", () => {
    act(() => {
      for (let i = 0; i < MAX_SESSIONS + 5; i += 1) useInferenceNoticeStore.getState().record(notice({ sessionId: `s-${i}` }));
    });
    const ids = Object.keys(useInferenceNoticeStore.getState().bySessionId);
    expect(ids).toHaveLength(MAX_SESSIONS);
    expect(ids).not.toContain("s-0");
    expect(ids).toContain(`s-${MAX_SESSIONS + 4}`);
  });
});

describe("from the engine event to the turn", () => {
  it("the shell's retention sync records the pushed notice and the turn shows it", () => {
    let push: ((event: InferenceNoticeEvent) => void) | null = null;
    let unsubscribed = false;
    Object.defineProperty(window, "vex", {
      configurable: true,
      value: {
        engine: makeEngineBridgeStub({
          onInferenceNotice: (cb) => {
            push = cb;
            return () => {
              unsubscribed = true;
            };
          },
        }),
      },
    });
    function Shell(): JSX.Element {
      useInferenceNoticeRetentionSync();
      return <SessionInferenceNotice sessionId={SESSION} />;
    }
    const { unmount } = render(<Shell />);
    expect(screen.queryByRole("status")).toBeNull();
    act(() => push?.(notice()));
    expect(screen.getByRole("status").textContent).toContain("4,096 of 16,384 tokens");
    unmount();
    expect(unsubscribed).toBe(true);
  });
});
