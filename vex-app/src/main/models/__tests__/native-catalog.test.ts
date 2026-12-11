/**
 * A direct provider's model list (`native-catalog.ts`) and Add key's Load
 * models over it, with the provider's list replaced by an in-memory double.
 * Fake keys only; no request leaves the test.
 */

import { describe, expect, it } from "vitest";
import { ok } from "@shared/ipc/result.js";
import {
  loadNativeModelRows,
  nativeCatalogResult,
  nativeReasoningCapability,
  type NativeListedModel,
} from "../native-catalog.js";
import { listNativeKeyModels } from "../own-keys.js";
import { mapNativeFailure } from "../../onboarding/native-test-client.js";

const CLAUDE_KEY = `sk-ant-api03-${"0".repeat(40)}`;

function listed(id: string, extra: Partial<NativeListedModel> = {}): NativeListedModel {
  return { id, displayName: id, contextWindow: 1_000_000, maxOutputTokens: 64_000, efforts: [], ...extra };
}

describe("a direct provider's model list", () => {
  it("prices a model from the table, keeps the listed window, and leaves an unpriced model's cost unknown", async () => {
    const rows = await loadNativeModelRows("anthropic", CLAUDE_KEY, undefined, {
      list: async () => [listed("claude-sonnet-5-5", { displayName: "Claude Sonnet 5.5" }), listed("claude-unlisted-9")],
    });
    expect(rows.map((row) => row.option.modelId)).toEqual(["claude-sonnet-5-5", "claude-unlisted-9"]);
    expect(rows[0]?.displayName).toBe("Claude Sonnet 5.5");
    expect(rows[0]?.option.pricingInputPerMillion).not.toBeNull();
    expect(rows[1]?.option).toMatchObject({ contextLength: 1_000_000, pricingInputPerMillion: null, pricingOutputPerMillion: null });
    // Anthropic's own list reports the window, which the engine also reads.
    expect(rows[1]?.pickable).toBe(true);
  });

  it("offers a Gemini model the table does not know only for Add key, never as a picker row", async () => {
    const rows = await loadNativeModelRows("gemini", "fake", undefined, {
      list: async () => [listed("gemini-2.5-pro"), listed("gemini-9-flash-experimental")],
    });
    expect(rows.map((row) => [row.option.modelId, row.pickable])).toEqual([
      ["gemini-2.5-pro", true],
      ["gemini-9-flash-experimental", false],
    ]);
  });

  it("drops ids it cannot trust and duplicates", async () => {
    const rows = await loadNativeModelRows("anthropic", CLAUDE_KEY, undefined, {
      list: async () => [listed("claude-a"), listed("claude-a"), listed("bad id"), listed("")],
    });
    expect(rows.map((row) => row.option.modelId)).toEqual(["claude-a"]);
  });

  it("shapes per-model levels: Off only when the model can switch thinking off", () => {
    expect(nativeReasoningCapability(["none", "low", "high"])).toEqual({
      supportedEfforts: ["high", "low", "none"],
      defaultEffort: null,
      defaultEnabled: null,
      mandatory: false,
    });
    expect(nativeReasoningCapability(["low", "medium", "high", "xhigh", "max"])).toMatchObject({
      supportedEfforts: ["max", "xhigh", "high", "medium", "low"],
      mandatory: true,
    });
    expect(nativeReasoningCapability([])).toBeNull();
  });

  it("answers Add key in the endpoint list's shape", async () => {
    const rows = await loadNativeModelRows("anthropic", CLAUDE_KEY, undefined, { list: async () => [listed("claude-a")] });
    const result = nativeCatalogResult(rows);
    expect(result.source).toBe("endpoint");
    expect(result.models).toHaveLength(1);
    expect(result.priceTableDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("Load models for a direct provider", () => {
  it("uses the typed key, else the stored one, and asks for a key when there is none", async () => {
    const seen: string[] = [];
    const list = async (_provider: "anthropic" | "gemini", apiKey: string): Promise<NativeListedModel[]> => {
      seen.push(apiKey);
      return [listed("claude-a")];
    };
    const typed = await listNativeKeyModels({ provider: "anthropic", apiKey: CLAUDE_KEY }, "c1", undefined, {
      list,
      readSecret: async () => ok(null),
    });
    expect(typed.ok).toBe(true);
    const stored = await listNativeKeyModels({ provider: "anthropic" }, "c2", undefined, {
      list,
      readSecret: async (key) => ok(key === "ANTHROPIC_API_KEY" ? "stored-claude-key-0000" : null),
    });
    expect(stored.ok).toBe(true);
    expect(seen).toEqual([CLAUDE_KEY, "stored-claude-key-0000"]);
    const none = await listNativeKeyModels({ provider: "gemini" }, "c3", undefined, { list, readSecret: async () => ok(null) });
    expect(none.ok ? null : none.error.code).toBe("provider.api_key_required");
  });

  it("maps a refused key to copy that names the provider and never its text", async () => {
    const refused = Object.assign(new Error("Anthropic model list failed: the API answered 401"), {
      status: 401,
      errorType: "authentication_error",
    });
    const result = await listNativeKeyModels({ provider: "anthropic", apiKey: CLAUDE_KEY }, "c1", undefined, {
      list: async () => {
        throw refused;
      },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("provider.invalid_api_key");
      expect(result.error.message).toContain("Anthropic rejected the API key");
      expect(JSON.stringify(result.error)).not.toContain(CLAUDE_KEY);
    }
  });
});

describe("a direct provider's failure copy", () => {
  const signal = (fields: Record<string, unknown>) => Object.assign(new Error("lean"), fields);

  it.each([
    [{ status: 401 }, "provider.invalid_api_key"],
    [{ status: 400, errorType: "api_key_invalid" }, "provider.invalid_api_key"],
    [{ status: 403, errorType: "permission_denied" }, "provider.invalid_api_key"],
    [{ status: 402 }, "provider.insufficient_credits"],
    [{ status: 404 }, "provider.model_unsupported"],
    [{ status: 400, errorType: "invalid_request_error" }, "provider.model_unsupported"],
    [{ status: 429 }, "provider.unavailable"],
    [{ status: 529 }, "provider.unavailable"],
    [{ errorClass: "ConnectionError" }, "provider.unavailable"],
    [{}, "provider.test_failed"],
  ])("%o -> %s", (fields, code) => {
    expect(mapNativeFailure(signal(fields), "gemini", "check", "c1").code).toBe(code);
  });
});
