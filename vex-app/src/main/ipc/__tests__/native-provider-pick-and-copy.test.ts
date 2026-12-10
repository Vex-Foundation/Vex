/**
 * A direct provider (Anthropic, Google Gemini) as the backend chats run on:
 * the mode and name main reads, a session pick checked against the
 * provider's own model list (faked: no test reaches a provider), and chat
 * failure copy that names the provider from the adapters' lean signals.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckModelPickDeps } from "../chat/model-pick.js";

vi.mock("../../logger/index.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { classifyEngineError } = await import("../chat/engine-failure-copy.js");
const { checkModelPick } = await import("../chat/model-pick.js");
const { activeInferenceProviderMode, activeNativeApiKey, activeProviderDisplayName } = await import(
  "../../vex-cloud/active-mode.js"
);
const { classifyEngineFailure, classifyEngineRemedy } = await import("@shared/engine-error-classification.js");

const CLAUDE_KEY = `sk-ant-api03-${"0".repeat(40)}`;

afterEach(() => {
  delete process.env.AGENT_PROVIDER;
  delete process.env.AGENT_MODEL;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.GEMINI_API_KEY;
});

function onClaude(model: string): void {
  process.env.AGENT_PROVIDER = "anthropic";
  process.env.AGENT_MODEL = model;
  process.env.ANTHROPIC_API_KEY = CLAUDE_KEY;
}

const signal = new AbortController().signal;

function listing(...rows: ReadonlyArray<readonly [string, boolean]>): CheckModelPickDeps {
  return {
    loadNativeCatalogue: async () => rows.map(([modelId, pickable]) => ({ option: { modelId }, pickable })),
  };
}

describe("a direct provider as the backend", () => {
  it("is the mode and the name main reads, and its key is read only for it", () => {
    onClaude("claude-sonnet-5-5");
    expect(activeInferenceProviderMode()).toBe("anthropic");
    expect(activeProviderDisplayName()).toBe("Anthropic");
    expect(activeNativeApiKey()).toBe(CLAUDE_KEY);
    process.env.AGENT_PROVIDER = "gemini";
    expect(activeProviderDisplayName()).toBe("Google Gemini");
    expect(activeNativeApiKey()).toBeNull();
  });
});

describe("a session pick on a direct provider", () => {
  it("runs the configured model without reading the list", async () => {
    onClaude("claude-sonnet-5-5");
    const unread: CheckModelPickDeps = { loadNativeCatalogue: () => Promise.reject(new Error("must not be read")) };
    await expect(
      checkModelPick({ provider: "anthropic", modelId: "claude-sonnet-5-5" }, "c", signal, unread),
    ).resolves.toBeNull();
  });

  it("accepts a listed model the engine knows the window of, and refuses the rest by name", async () => {
    onClaude("claude-sonnet-5-5");
    const deps = listing(["claude-sonnet-5-5", true], ["claude-haiku-5-5", true], ["claude-odd", false]);
    await expect(checkModelPick({ provider: "anthropic", modelId: "claude-haiku-5-5" }, "c", signal, deps)).resolves.toBeNull();
    const unknownWindow = await checkModelPick({ provider: "anthropic", modelId: "claude-odd" }, "c", signal, deps);
    expect(unknownWindow?.message).toContain("Vex does not know the context window of claude-odd on Anthropic");
    const unlisted = await checkModelPick({ provider: "anthropic", modelId: "claude-gone" }, "c", signal, deps);
    expect(unlisted?.message).toBe("Anthropic does not offer claude-gone. Pick another model, then send.");
  });

  it("answers an unreadable list as retryable, never as a pass", async () => {
    onClaude("claude-sonnet-5-5");
    const failing: CheckModelPickDeps = { loadNativeCatalogue: () => Promise.reject(new Error("down")) };
    const refused = await checkModelPick({ provider: "anthropic", modelId: "claude-haiku-5-5" }, "c", signal, failing);
    expect(refused?.code).toBe("provider.unavailable");
    expect(refused?.retryable).toBe(true);
  });

  it("refuses a pick made for another backend", async () => {
    onClaude("claude-sonnet-5-5");
    const other = await checkModelPick({ provider: "gemini", modelId: "gemini-2.5-pro" }, "c", signal);
    expect(other?.message).toBe(
      "gemini-2.5-pro was picked for Google Gemini, but Vex now runs on Anthropic. Pick a model again, then send.",
    );
  });
});

describe("chat failure copy on a direct provider", () => {
  const lean = (fields: Record<string, unknown>) => Object.assign(new Error("lean"), fields);

  it.each([
    [{ status: 401, errorType: "authentication_error" }, "provider.invalid_api_key", "Anthropic rejected the API key"],
    [{ status: 402, errorType: "billing_error" }, "provider.insufficient_credits", "Your Anthropic account has no credit left"],
    [{ status: 429, errorType: "rate_limit_error" }, "provider.unavailable", "Anthropic is rate limiting your account"],
  ])("%o names Anthropic", (fields, code, copy) => {
    const error = classifyEngineError(lean(fields), "corr", "anthropic", "Anthropic");
    expect(error.code).toBe(code);
    expect(error.message).toContain(copy);
  });

  it("classifies the adapters' error types into the shared categories and remedies", () => {
    expect(classifyEngineFailure({ errorType: "overloaded_error", statusCode: 529 })).toBe("capacity");
    expect(classifyEngineFailure({ errorType: "context_length_exceeded", statusCode: 400 })).toBe("context");
    expect(classifyEngineFailure({ errorType: "api_key_invalid", statusCode: 400 })).toBe("account");
    expect(classifyEngineFailure({ errorType: "resource_exhausted", statusCode: 429 })).toBe("capacity");
    expect(classifyEngineFailure({ errorType: "invalid_argument", statusCode: 400 })).toBe("request");
    expect(classifyEngineRemedy({ errorType: "api_key_invalid", statusCode: 400 }, "gemini")).toBe("config-invalid");
    expect(classifyEngineRemedy({ errorType: "resource_exhausted", statusCode: 429 }, "gemini")).toBe("rate-limited");
    expect(classifyEngineRemedy({ errorType: "billing_error", statusCode: 402 }, "anthropic")).toBe("insufficient-funds");
  });
});
