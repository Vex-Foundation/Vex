/**
 * The "your own provider" form (not yet mounted in the step).
 *
 * Pinned:
 *  - a hosted preset shows its fixed address and needs a key; the key is
 *    read from the field, cleared before the save is awaited, and never
 *    shown back;
 *  - Custom asks for an address and refuses plain http to a public host
 *    without naming the address;
 *  - a listed model with a known window saves WITHOUT a context window;
 *  - a model the table does not know (unlisted, or listed with no window)
 *    ASKS for the window, refuses to save without a valid one, and sends it;
 *  - "tool support unknown" and "unpriced" are shown, with the table date;
 *  - main's error copy (which names the preset) is shown as is.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { EnvState } from "@shared/schemas/onboarding.js";
import type {
  ProviderListOpenAICompatibleModelsInput,
  ProviderPersistInput,
} from "@shared/schemas/provider.js";

const mockPersist = vi.fn();
const mockList = vi.fn();

vi.mock("../../../../../lib/api/provider.js", () => ({
  persistProvider: (input: ProviderPersistInput) => mockPersist(input),
  listOpenAICompatibleModels: (input: ProviderListOpenAICompatibleModelsInput) => mockList(input),
  useInvalidateEnvStateAfterProviderWrite: () => () => undefined,
}));

const { OpenAICompatibleProviderForm, parseContextWindow } = await import("../OpenAICompatibleProviderForm.js");

function env(provider: Partial<EnvState["provider"]> = {}): EnvState {
  return {
    hasKeystorePassword: true,
    hasJupiterApiKey: true,
    apiKeys: { jupiterConfigured: true, tavilyConfigured: false, rettiwtConfigured: false, relayConfigured: false },
    secrets: { vaultConfigured: true, unlocked: true },
    embeddings: { configured: true, reachable: true, baseUrlRedacted: null, allFieldsConfigured: true, dbReachable: true },
    walletStatus: { evm: "present", solana: "present" },
    provider: { configured: false, name: null, modelLabel: null, endpointTag: null, ...provider },
    setupCompleteFlag: false,
  } as EnvState;
}

const LIST = {
  ok: true,
  data: {
    source: "endpoint",
    priceTableDate: "2026-12-07",
    models: [
      {
        modelId: "llama-3.3-70b-versatile",
        contextLength: 131_072,
        maxOutputTokens: 32_768,
        pricingInputPerMillion: "0.59",
        pricingOutputPerMillion: "0.79",
        toolSupport: "supported",
      },
      {
        modelId: "brand-new-model",
        contextLength: null,
        maxOutputTokens: null,
        pricingInputPerMillion: null,
        pricingOutputPerMillion: null,
        toolSupport: "unknown",
      },
    ],
  },
} as const;

const onSaved = vi.fn(async () => undefined);

function renderForm(state: EnvState = env()) {
  return render(
    <OpenAICompatibleProviderForm
      env={state}
      flowMode="first-pass"
      choice={null}
      onSaved={onSaved}
      onContinueWithout={null}
      advancePending={false}
      advanceError={null}
    />,
  );
}

function pickPreset(label: RegExp): void {
  fireEvent.click(screen.getByRole("combobox", { name: "Provider" }));
  fireEvent.click(screen.getByRole("option", { name: label }));
}

function typeInto(id: string, value: string): void {
  const field = document.getElementById(id) as HTMLInputElement;
  fireEvent.change(field, { target: { value } });
}

async function submit(): Promise<void> {
  const form = document.querySelector("form");
  if (form === null) throw new Error("no form");
  await act(async () => {
    fireEvent.submit(form);
  });
}

beforeEach(() => {
  mockPersist.mockReset();
  mockList.mockReset();
  onSaved.mockClear();
  mockPersist.mockResolvedValue({ ok: true, data: { fieldsWritten: [], verifiedLatencyMs: 42 } });
  mockList.mockResolvedValue(LIST);
});

afterEach(() => cleanup());

describe("OpenAICompatibleProviderForm", () => {
  it("saves a hosted preset's listed model with the typed key and no window, then clears the key", async () => {
    renderForm();
    pickPreset(/^Groq$/);
    expect(screen.getByText("https://api.groq.com/openai/v1")).toBeTruthy();
    typeInto("vex-provider-oac-key", "gsk-typed-secret");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Load models" }));
    });
    expect(mockList).toHaveBeenCalledWith({ preset: "groq", apiKey: "gsk-typed-secret" });
    typeInto("vex-provider-oac-model", "llama-3.3-70b-versatile");
    expect(document.querySelector("[data-vex-provider-context-window]")).toBeNull();
    await submit();
    expect(mockPersist).toHaveBeenCalledWith({
      provider: "openai-compatible",
      preset: "groq",
      model: "llama-3.3-70b-versatile",
      apiKey: "gsk-typed-secret",
    });
    expect((document.getElementById("vex-provider-oac-key") as HTMLInputElement).value).toBe("");
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(screen.getByRole("status").textContent).toContain("Groq saved");
  });

  it("asks for the context window of a model the table does not know, and sends it", async () => {
    renderForm();
    pickPreset(/^Ollama/);
    expect(screen.getByText("http://localhost:11434/v1")).toBeTruthy();
    expect(document.querySelector("[data-vex-provider-local-note]")).not.toBeNull();
    typeInto("vex-provider-oac-model", "qwen3:8b");
    expect(document.querySelector("[data-vex-provider-context-window]")).not.toBeNull();

    await submit();
    expect(mockPersist).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("context window");

    typeInto("vex-provider-oac-window", "32,768");
    await submit();
    expect(mockPersist).toHaveBeenCalledWith({
      provider: "openai-compatible",
      preset: "ollama",
      model: "qwen3:8b",
      contextWindow: 32_768,
    });
  });

  it("asks for the window of a listed model with no window, and marks it unknown and unpriced", async () => {
    renderForm();
    pickPreset(/^Groq$/);
    typeInto("vex-provider-oac-key", "k");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Load models" }));
    });
    expect(screen.getByText(/models\.dev table of 2026-12-07/)).toBeTruthy();
    const input = document.getElementById("vex-provider-oac-model") as HTMLInputElement;
    fireEvent.focus(input);
    expect(screen.getByRole("listbox", { name: "Groq models" }).textContent).toContain(
      "tool support unknown · unpriced",
    );
    typeInto("vex-provider-oac-model", "brand-new-model");
    expect(document.querySelector("[data-vex-provider-context-window]")).not.toBeNull();
    expect(document.querySelector("[data-vex-provider-tool-note]")).not.toBeNull();
  });

  it("needs an address for Custom, refuses plain http to a public host, and never echoes it", async () => {
    renderForm();
    pickPreset(/^Custom endpoint$/);
    typeInto("vex-provider-oac-address", "http://llm.example.com/v1");
    expect(screen.getByText(/Plain http is allowed only for localhost/)).toBeTruthy();
    expect(document.body.textContent?.includes("llm.example.com/v1")).toBe(false);
    typeInto("vex-provider-oac-model", "m");
    await submit();
    expect(mockPersist).not.toHaveBeenCalled();

    typeInto("vex-provider-oac-address", "http://localhost:8080/v1");
    typeInto("vex-provider-oac-window", "65536");
    await submit();
    expect(mockPersist).toHaveBeenCalledWith({
      provider: "openai-compatible",
      preset: "custom",
      baseUrl: "http://localhost:8080/v1",
      model: "m",
      contextWindow: 65_536,
    });
  });

  it("refuses a hosted preset with no key typed or stored, and keeps a stored key when left empty", async () => {
    renderForm();
    pickPreset(/^OpenAI$/);
    typeInto("vex-provider-oac-model", "gpt-5");
    await submit();
    expect(mockPersist).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Enter your OpenAI API key");
    cleanup();

    renderForm(
      env({ configured: true, name: "openai-compatible", modelLabel: "gpt-5", preset: "openai", keyStored: true, baseUrl: "https://api.openai.com/v1" }),
    );
    expect(screen.getByText(/Your OpenAI key is stored/)).toBeTruthy();
    // gpt-5 is not listed (no list loaded): the window is asked.
    typeInto("vex-provider-oac-window", "400000");
    await submit();
    expect(mockPersist).toHaveBeenCalledWith({
      provider: "openai-compatible",
      preset: "openai",
      model: "gpt-5",
      contextWindow: 400_000,
    });
  });

  it("shows main's error copy, which names the preset", async () => {
    mockPersist.mockResolvedValue({
      ok: false,
      error: { code: "provider.invalid_api_key", domain: "onboarding", message: "Groq rejected the API key. Check the key in your Groq account and try again.", retryable: false, userActionable: true, redacted: true },
    });
    renderForm();
    pickPreset(/^Groq$/);
    typeInto("vex-provider-oac-key", "bad");
    typeInto("vex-provider-oac-model", "llama-3.3-70b-versatile");
    typeInto("vex-provider-oac-window", "131072");
    await submit();
    expect(screen.getByRole("alert").textContent).toContain("Groq rejected the API key");
    expect(onSaved).not.toHaveBeenCalled();
  });
});

describe("parseContextWindow", () => {
  it("accepts grouped whole numbers in range only", () => {
    expect(parseContextWindow("32,768")).toBe(32_768);
    expect(parseContextWindow("128 000")).toBe(128_000);
    expect(parseContextWindow("999")).toBeNull();
    expect(parseContextWindow("2000001")).toBeNull();
    expect(parseContextWindow("12.5k")).toBeNull();
    expect(parseContextWindow("")).toBeNull();
  });
});

describe("OpenAICompatibleProviderForm: loading and a failed list", () => {
  it("says loading with one ellipsis character while the list is read", async () => {
    mockList.mockReturnValue(new Promise(() => undefined));
    renderForm();
    pickPreset(/^Groq$/);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Load models" }));
    });
    expect(screen.getByRole("button", { name: "Loading models…" })).toBeTruthy();
    expect(screen.queryByText(/Loading models\.\.\./)).toBeNull();
  });

  it("says a failed list read once, under the model field, with Retry", async () => {
    mockList.mockResolvedValue({
      ok: false,
      error: { code: "provider.unavailable", message: "Groq rejected the API key", correlationId: "c" },
    });
    renderForm();
    pickPreset(/^Groq$/);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Load models" }));
    });
    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.textContent).toBe("Groq rejected the API key. Manual entry still works.");
    // Opening the picker does not say it a second time.
    fireEvent.focus(document.getElementById("vex-provider-oac-model") as HTMLInputElement);
    expect(screen.queryByText(/Catalogue unavailable/)).toBeNull();
    expect(screen.getAllByText(/Groq rejected the API key/)).toHaveLength(1);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    expect(mockList).toHaveBeenCalledTimes(2);
  });
});
