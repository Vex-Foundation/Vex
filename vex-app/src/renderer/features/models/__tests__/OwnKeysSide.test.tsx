/**
 * Settings > Models, the Own key side, against a mocked `window.vex.models`
 * bridge: the list rows, the row menu, Remove asking first, Add key reading
 * the key from its field and clearing it before the call, and Fallback held
 * off without a Vex Inference sign-in. Fake keys only.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { err as errResult, ok as okResult, type Result } from "@shared/ipc/result.js";
import type { OwnKeyProviderId, OwnKeyView, OwnKeysState } from "@shared/schemas/own-model-keys.js";
import { OwnKeysSide } from "../OwnKeysSide.js";
import {
  FALLBACK_OFF,
  FALLBACK_ON,
  FALLBACK_SIGNED_OUT,
  failureReason,
  fallbackLine,
  initialSide,
  maskedKey,
} from "../own-key-view.js";
import { requireValue } from "../../../../../../src/__tests__/helpers/require-value.js";

function key(over: Partial<OwnKeyView>): OwnKeyView {
  return {
    id: "k_1",
    provider: "openai",
    model: "gpt-5",
    keyTail: "_QAA",
    host: null,
    status: "verified",
    failureCode: null,
    checkedAt: "2026-12-10T10:00:00.000Z",
    isDefault: true,
    ...over,
  };
}

function state(over: Partial<OwnKeysState> = {}): OwnKeysState {
  return {
    keys: [
      key({}),
      key({ id: "k_2", provider: "openrouter", model: "anthropic/claude-sonnet-4.5", keyTail: "WXYZ", isDefault: false }),
      key({
        id: "k_3",
        provider: "groq",
        model: "openai/gpt-oss-120b",
        keyTail: "9999",
        isDefault: false,
        status: "failed",
        failureCode: "provider.invalid_api_key",
      }),
    ],
    defaultId: "k_1",
    active: "own",
    fallback: { on: false, model: null, blocked: null },
    ...over,
  };
}

const models = {
  listAvailable: vi.fn(),
  ownKeysList: vi.fn(),
  ownKeysAdd: vi.fn(),
  ownKeysCheck: vi.fn(),
  ownKeysMakeDefault: vi.fn(),
  ownKeysRemove: vi.fn(),
  ownKeysSetFallback: vi.fn(),
  ownKeysUse: vi.fn(),
  ownKeysListModels: vi.fn(),
};
const onboarding = {
  providerListModels: vi.fn(),
  providerListOpenAICompatibleModels: vi.fn(),
};

const ok = (data: OwnKeysState): Result<OwnKeysState> => okResult(data);

function renderSide(addKey: OwnKeyProviderId | null = null): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <OwnKeysSide addKey={addKey} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  for (const fn of [...Object.values(models), ...Object.values(onboarding)]) fn.mockReset();
  onboarding.providerListModels.mockResolvedValue(
    okResult({ models: [], fetchedAt: "2026-12-10T10:00:00.000Z" }),
  );
  Object.assign(window, { vex: { models, onboarding } });
});
afterEach(() => cleanup());

describe("own-key view helpers", () => {
  it("opens on the side chats run on, unless a link names one", () => {
    expect(initialSide(null, null)).toBe("vex");
    expect(initialSide(null, "vexcloud")).toBe("vex");
    expect(initialSide(null, "openai-compatible")).toBe("keys");
    expect(initialSide("vexcloud", "openrouter")).toBe("vex");
    expect(initialSide("openrouter", "vexcloud")).toBe("keys");
  });

  it("masks the key to its tail and names a failed check", () => {
    expect(maskedKey(key({}))).toBe("••••_QAA");
    expect(maskedKey(key({ keyTail: null }))).toBe("No key");
    expect(failureReason(key({ status: "failed", failureCode: "provider.invalid_api_key" }))).toBe(
      "OpenAI refused this key. It is not used until a check passes.",
    );
    expect(failureReason(key({}))).toBeNull();
  });

  it("says Fallback's line for each state, the held reason first", () => {
    expect(fallbackLine(state())).toBe(FALLBACK_OFF);
    expect(fallbackLine(state({ fallback: { on: true, model: "m", blocked: null } }))).toBe(FALLBACK_ON);
    expect(fallbackLine(state({ fallback: { on: false, model: null, blocked: "vex_signed_out" } }))).toBe(
      FALLBACK_SIGNED_OUT,
    );
    expect(fallbackLine(state({ fallback: { on: true, model: "m", blocked: "vex_signed_out" } }))).toBe(
      FALLBACK_SIGNED_OUT,
    );
  });
});

describe("the Own key side", () => {
  it("lists each key with its mark, the default tag, the masked key and its state", async () => {
    models.ownKeysList.mockResolvedValue(ok(state()));
    renderSide();
    await screen.findByText("Your API keys", { selector: "h3" });
    expect(
      screen.getByText("With a verified key, chats run on your own provider account. The default key is used first."),
    ).not.toBeNull();
    const first = requireValue(document.querySelector('[data-vex-models-key="k_1"]'));
    expect(first.querySelector("[data-vex-models-default]")?.textContent).toBe("Default");
    expect(first.querySelector("[data-vex-models-key-meta]")?.textContent).toBe("gpt-5 · ••••_QAA");
    // The state is a status word beside its drawn square, never a boxed tag.
    const verified = requireValue(first.querySelector("[data-vex-models-verified]"));
    expect(verified.textContent).toBe("Verified");
    expect(verified.querySelector('.vex-sq[data-state="done"]')).not.toBeNull();
    expect(first.querySelector('[data-vex-own-key-mark="openai"]')).not.toBeNull();
    const failed = requireValue(document.querySelector('[data-vex-models-key="k_3"]'));
    const unverified = requireValue(failed.querySelector("[data-vex-models-unverified]"));
    expect(unverified.textContent).toBe("Check failed");
    expect(unverified.querySelector('.vex-sq[data-state="error"]')).not.toBeNull();
    expect(failed.textContent).toContain("Groq refused this key.");
    expect(document.body.textContent).not.toContain("sk-");
  });

  it("the row menu makes a verified key the default", async () => {
    models.ownKeysList.mockResolvedValue(ok(state()));
    models.ownKeysMakeDefault.mockResolvedValue(ok(state({ defaultId: "k_2" })));
    renderSide();
    fireEvent.click(await screen.findByRole("button", { name: "Actions for OpenRouter, anthropic/claude-sonnet-4.5" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Make default" }));
    await waitFor(() => expect(models.ownKeysMakeDefault).toHaveBeenCalledWith({ id: "k_2" }));
  });

  it("offers no Make default on a key that failed its check", async () => {
    models.ownKeysList.mockResolvedValue(ok(state()));
    renderSide();
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Groq, openai/gpt-oss-120b" }));
    await screen.findByRole("menuitem", { name: "Check again" });
    expect(screen.queryByRole("menuitem", { name: "Make default" })).toBeNull();
  });

  it("Remove asks first, and only the confirmation removes", async () => {
    models.ownKeysList.mockResolvedValue(ok(state()));
    models.ownKeysRemove.mockResolvedValue(ok(state({ keys: state().keys.slice(0, 2) })));
    renderSide();
    fireEvent.click(await screen.findByRole("button", { name: "Actions for Groq, openai/gpt-oss-120b" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove" }));
    expect(models.ownKeysRemove).not.toHaveBeenCalled();
    expect(await screen.findByText("Remove this key?")).not.toBeNull();
    fireEvent.click(requireValue(document.querySelector<HTMLElement>("[data-vex-models-remove-confirm]")));
    await waitFor(() => expect(models.ownKeysRemove).toHaveBeenCalledWith({ id: "k_3" }));
  });

  it("says a refusal from main in the side", async () => {
    models.ownKeysList.mockResolvedValue(ok(state()));
    models.ownKeysRemove.mockResolvedValue(
      errResult({
        code: "validation.invalid_input",
        domain: "models",
        message: "Your chats run on this key.",
        retryable: false,
        userActionable: true,
        redacted: true,
        correlationId: "t",
      }),
    );
    renderSide();
    fireEvent.click(await screen.findByRole("button", { name: "Actions for OpenAI, gpt-5" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Remove" }));
    fireEvent.click(requireValue(document.querySelector<HTMLElement>("[data-vex-models-remove-confirm]")));
    expect(await screen.findByText("Your chats run on this key.")).not.toBeNull();
  });

  it("Add key reads the key from its field, clears it before the call, and sends one check", async () => {
    models.ownKeysList.mockResolvedValue(ok(state({ keys: [], defaultId: null, active: "none" })));
    let resolve: (value: Result<OwnKeysState>) => void = () => undefined;
    models.ownKeysAdd.mockReturnValue(
      new Promise<Result<OwnKeysState>>((done) => {
        resolve = done;
      }),
    );
    renderSide();
    expect(await screen.findByText("No keys yet. Add one to run chats on your own provider account.")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add key" }));
    const form = requireValue(document.querySelector("[data-vex-models-add-key]"));
    expect(form.querySelector("[data-vex-models-provider-select]")?.textContent).toContain("OpenRouter");
    expect(
      screen.getByText(
        "Your chats are sent to this provider and billed to your account there. The key is stored encrypted and never shown again.",
      ),
    ).not.toBeNull();
    const field = requireValue(form.querySelector<HTMLInputElement>('input[type="password"]'));
    fireEvent.change(field, { target: { value: "sk-or-v1-test-0000000000000_QAA" } });
    const modelInput = requireValue(form.querySelector<HTMLInputElement>('input[role="combobox"]'));
    fireEvent.change(modelInput, { target: { value: "anthropic/claude-sonnet-4.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Check key" }));
    await waitFor(() =>
      expect(models.ownKeysAdd).toHaveBeenCalledWith({
        provider: "openrouter",
        model: "anthropic/claude-sonnet-4.5",
        apiKey: "sk-or-v1-test-0000000000000_QAA",
      }),
    );
    expect(field.value).toBe("");
    resolve(ok(state()));
    await waitFor(() => expect(document.querySelector("[data-vex-models-add-key]")).toBeNull());
  });

  it("Add key is a bare key at the list's foot, and the open form holds the view's one blue key", async () => {
    models.ownKeysList.mockResolvedValue(ok(state({ active: "vex" })));
    renderSide();
    const add = await screen.findByRole("button", { name: "Add key" });
    expect(add.getAttribute("data-vex-button")).toBe("bare");
    const list = screen.getByRole("list", { name: "Your API keys" });
    expect(list.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Closed, "Use my keys for chats" is the side's one blue.
    expect([...document.querySelectorAll('[data-vex-button="primary"]')].map((key) => key.textContent)).toEqual([
      "Use my keys for chats",
    ]);
    fireEvent.click(add);
    expect(screen.queryByRole("button", { name: "Add key" })).toBeNull();
    expect([...document.querySelectorAll('[data-vex-button="primary"]')].map((key) => key.textContent)).toEqual([
      "Check key",
    ]);
    expect(screen.getByRole("button", { name: "Cancel" }).getAttribute("data-vex-button")).toBe("quiet");
  });

  it("the provider select lists every provider Desktop supports, with marks", async () => {
    models.ownKeysList.mockResolvedValue(ok(state()));
    renderSide();
    fireEvent.click(await screen.findByRole("button", { name: "Add key" }));
    fireEvent.click(requireValue(document.querySelector<HTMLElement>("[data-vex-models-provider-select]")));
    const items = await screen.findAllByRole("menuitem");
    const expected = [
      "OpenRouter",
      "Anthropic",
      "Google Gemini",
      "OpenAI",
      "DeepSeek",
      "Groq",
      "Mistral",
      "xAI",
      "Ollama (on this computer)",
      "LM Studio (on this computer)",
      "Custom",
    ];
    expect(items).toHaveLength(expected.length);
    for (const name of expected) expect(screen.getByRole("menuitem", { name })).not.toBeNull();
    expect(document.querySelectorAll("[data-vex-own-key-mark]").length).toBeGreaterThanOrEqual(10);
    fireEvent.click(screen.getByRole("menuitem", { name: "Custom" }));
    expect(await screen.findByText("Address")).not.toBeNull();
  });

  it("the picker's Connect opens Add key at once on the provider it named; a later Add key starts on OpenRouter", async () => {
    models.ownKeysList.mockResolvedValue(ok(state()));
    renderSide("anthropic");
    const form = requireValue(await waitFor(() => requireValue(document.querySelector("[data-vex-models-add-key]"))));
    expect(form.textContent).toContain("A Claude API key from console.anthropic.com");
    expect(document.querySelector("[data-vex-models-provider-select]")?.textContent).toContain("Anthropic");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add key" }));
    expect(document.querySelector("[data-vex-models-provider-select]")?.textContent).toContain("OpenRouter");
  });

  it("Add key for Anthropic says where the key comes from, loads Claude's models with the typed key, and sends the listed window", async () => {
    // Fake key shape, built at run time.
    const claudeKey = `sk-ant-api03-${"0".repeat(36)}CLDE`;
    models.ownKeysList.mockResolvedValue(ok(state({ keys: [], defaultId: null, active: "none" })));
    models.ownKeysListModels.mockResolvedValue(
      okResult({
        models: [
          {
            modelId: "claude-unlisted-9",
            contextLength: 300_000,
            maxOutputTokens: 64_000,
            pricingInputPerMillion: null,
            pricingOutputPerMillion: null,
            toolSupport: "supported" as const,
          },
        ],
        source: "endpoint" as const,
        priceTableDate: "2026-12-01",
      }),
    );
    models.ownKeysAdd.mockResolvedValue(ok(state()));
    renderSide();
    fireEvent.click(await screen.findByRole("button", { name: "Add key" }));
    fireEvent.click(requireValue(document.querySelector<HTMLElement>("[data-vex-models-provider-select]")));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Anthropic" }));
    const form = requireValue(document.querySelector("[data-vex-models-add-key]"));
    expect(form.textContent).toContain("A Claude API key from console.anthropic.com");
    const field = requireValue(form.querySelector<HTMLInputElement>('input[type="password"]'));
    fireEvent.change(field, { target: { value: claudeKey } });
    fireEvent.click(screen.getByRole("button", { name: "Load models" }));
    await waitFor(() => expect(models.ownKeysListModels).toHaveBeenCalledWith({ provider: "anthropic", apiKey: claudeKey }));
    expect(await screen.findByRole("button", { name: "Reload models" })).not.toBeNull();
    const modelInput = requireValue(form.querySelector<HTMLInputElement>('input[role="combobox"]'));
    fireEvent.change(modelInput, { target: { value: "claude-unlisted-9" } });
    // A direct provider's list reports the window: no window field.
    expect(form.querySelector("[data-vex-models-context-window]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Check key" }));
    await waitFor(() =>
      expect(models.ownKeysAdd).toHaveBeenCalledWith({
        provider: "anthropic",
        model: "claude-unlisted-9",
        apiKey: claudeKey,
        contextWindow: 300_000,
      }),
    );
    expect(field.value).toBe("");
  });

  it("holds Fallback off and says why without a Vex Inference sign-in", async () => {
    models.ownKeysList.mockResolvedValue(ok(state({ fallback: { on: false, model: null, blocked: "vex_signed_out" } })));
    renderSide();
    const toggle = await screen.findByRole("switch", { name: "Use the built-in model when my keys fail" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect((toggle as HTMLButtonElement).disabled).toBe(true);
    const reason = screen.getByText(FALLBACK_SIGNED_OUT);
    expect(toggle.getAttribute("aria-describedby")).toBe(reason.id);
  });

  it("turns Fallback on and names the built-in model", async () => {
    models.ownKeysList.mockResolvedValue(ok(state()));
    models.ownKeysSetFallback.mockResolvedValue(ok(state({ fallback: { on: true, model: "openai/gpt-5", blocked: null } })));
    renderSide();
    expect(await screen.findByText(FALLBACK_OFF)).not.toBeNull();
    fireEvent.click(await screen.findByRole("switch", { name: "Use the built-in model when my keys fail" }));
    await waitFor(() => expect(models.ownKeysSetFallback).toHaveBeenCalledWith({ on: true }));
    expect(await screen.findByText("openai/gpt-5")).not.toBeNull();
    expect(screen.getByText(FALLBACK_ON)).not.toBeNull();
  });

  it("offers Use my keys for chats only while Vex Inference runs chats", async () => {
    models.ownKeysList.mockResolvedValue(ok(state({ active: "vex" })));
    models.ownKeysUse.mockResolvedValue(ok(state()));
    renderSide();
    fireEvent.click(await screen.findByRole("button", { name: "Use my keys for chats" }));
    await waitFor(() => expect(models.ownKeysUse).toHaveBeenCalled());
  });
});
