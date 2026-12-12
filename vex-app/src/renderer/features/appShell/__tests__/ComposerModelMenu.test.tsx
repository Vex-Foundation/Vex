/**
 * F06: the composer's model picker (docs/design/H3-DESKTOP.md section 1.8),
 * Cloud's picker in desktop's kit. The key is an edged cell (the provider's
 * mark, the model id in mono, the chevron). The panel: a search, the column
 * heads, ONE LIST of every source that can run now (the default first, its
 * Default group then makers, then the other verified keys, then Vex
 * Inference), then NOT SET UP greyed; the session's model checked, a shrink
 * warning, the levels of the session's model with its default tagged, the
 * other own keys, MANAGE KEYS; closed while a turn runs; keyboard picking;
 * Escape.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ModelOptionDto } from "@shared/schemas/models.js";
import type { OwnKeysState } from "@shared/schemas/own-model-keys.js";
import type { ReasoningCapability } from "@shared/schemas/reasoning.js";

vi.mock("@thesvg/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@thesvg/react")>();
  return Object.fromEntries(Object.keys(actual).map((name) => [name, () => null]));
});

const ownKeys: { state: OwnKeysState | null } = { state: null };
vi.mock("../../../lib/api/own-keys.js", () => ({
  useOwnKeys: () => ({ data: ownKeys.state === null ? undefined : { ok: true, data: ownKeys.state } }),
}));

/** Each source's list as main would answer it, by the source's name (`default`, `vex`, `key:{id}`). */
const lists = new Map<string, { ok: true; data: { source: "catalog"; models: readonly ModelOptionDto[]; fetchedAt: null } } | { ok: false; error: { message: string } }>();
type Source = { kind: "vex" } | { kind: "key"; keyId: string } | null;
function listFor(source: Source) {
  return { data: lists.get(source === null ? "default" : source.kind === "vex" ? "vex" : `key:${source.keyId}`), isError: false };
}
/** The NOT SET UP rows main reads from the snapshot, by provider. */
const setup: { state: { providers: { provider: string; models: ModelOptionDto[] }[] } | null } = { state: null };
vi.mock("../../../lib/api/models.js", () => ({
  useAvailableModels: (source: Source) => listFor(source),
  useAvailableModelsFor: (sources: readonly Source[]) => sources.map(listFor),
  useSetupModels: () => ({ data: setup.state === null ? undefined : { ok: true, data: setup.state } }),
}));

const { ComposerModelMenu } = await import("../SessionComposer/ComposerModelMenu.js");

function option(modelId: string, over: Partial<ModelOptionDto> = {}): ModelOptionDto {
  return {
    providerId: "openrouter",
    modelId,
    displayName: modelId,
    brand: modelId.slice(0, modelId.indexOf("/")),
    contextLength: 200_000,
    pricingInputPerMillion: "3",
    pricingOutputPerMillion: "15",
    reasoning: null,
    isDefault: false,
    ...over,
  };
}

const LEVELS: ReasoningCapability = {
  supportedEfforts: ["low", "medium", "high", "xhigh"],
  defaultEffort: "high",
  defaultEnabled: null,
  mandatory: true,
};

const OPTIONS: readonly ModelOptionDto[] = [
  option("anthropic/claude-haiku-5.5", { isDefault: true, pricingInputPerMillion: "0.8", pricingOutputPerMillion: "4" }),
  option("openai/gpt-6-luna", {
    contextLength: 1_050_000,
    pricingInputPerMillion: "1.25",
    pricingOutputPerMillion: "10",
    reasoning: LEVELS,
  }),
  option("google/gemini-3.8-flash", { contextLength: 64_000, pricingInputPerMillion: "0.14375", pricingOutputPerMillion: "0.6" }),
  option("anthropic/claude-sonnet-5.5"),
];

const KEYS: OwnKeysState = {
  keys: [
    {
      id: "k1",
      provider: "openrouter",
      model: "openai/gpt-6-luna",
      keyTail: "_QAA",
      host: null,
      status: "verified",
      failureCode: null,
      checkedAt: null,
      isDefault: true,
    },
    {
      id: "k2",
      provider: "openai",
      model: "gpt-6",
      keyTail: "8F2C",
      host: null,
      status: "verified",
      failureCode: null,
      checkedAt: null,
      isDefault: false,
    },
    {
      id: "k3",
      provider: "groq",
      model: "llama-5",
      keyTail: "ZK41",
      host: null,
      status: "failed",
      failureCode: "provider.invalid_api_key",
      checkedAt: null,
      isDefault: false,
    },
  ],
  defaultId: "k1",
  active: "own",
  fallback: { on: true, model: "vex/flash", blocked: null },
};

afterEach(() => {
  cleanup();
  ownKeys.state = null;
  setup.state = null;
  lists.clear();
});

type Props = Parameters<typeof ComposerModelMenu>[0];

function mount(over: Partial<Props> = {}) {
  const onPick = vi.fn();
  const onOpenSettings = vi.fn();
  const onLevel = vi.fn();
  const props: Props = {
    modelId: "openai/gpt-6-luna",
    options: OPTIONS,
    onPick,
    disabled: false,
    conversationTokens: null,
    onOpenSettings,
    reasoning: { capability: LEVELS, value: "medium", onChange: onLevel },
    ...over,
  };
  const view = render(<ComposerModelMenu {...props} />);
  return { ...view, props, onPick, onOpenSettings, onLevel };
}

function key(container: HTMLElement): HTMLButtonElement {
  const found = container.querySelector<HTMLButtonElement>('[data-vex-area="composer-model-chip"]');
  if (found === null) throw new Error("no model key");
  return found;
}

function panel(container: HTMLElement): HTMLElement | null {
  return container.querySelector<HTMLElement>('[data-vex-area="composer-model-menu"]');
}

describe("ComposerModelMenu", () => {
  it("the key is an edged cell: the maker's mark, the short id in mono and the chevron, named with the full id and the level", () => {
    const { container } = mount();
    const button = key(container);
    expect(button.className).toContain("vex-mpk-key");
    // The maker's mark (the brand marks render nothing here); never the serving provider's.
    expect(button.querySelector("[data-vex-provider-mark]")).toBeNull();
    expect(button.querySelector("[data-vex-model-id]")?.textContent).toBe("gpt-6-luna");
    expect(button.querySelector(".vex-mpk-key__chev")).not.toBeNull();
    expect(button.getAttribute("aria-label")).toBe(
      "Model: openai/gpt-6-luna on OpenRouter. Reasoning: Medium. Opens the model menu.",
    );
    expect(button.getAttribute("aria-haspopup")).toBe("listbox");
    expect(button.className).toContain("focus-visible:ring-inset");
  });

  it("the desk keeps its mark-only cell", () => {
    const { container } = mount({ face: "cell" });
    const button = key(container);
    expect(button.className).toContain("vex-composer-model");
    expect(button.querySelector("[data-vex-model-id]")).toBeNull();
    expect(button.querySelector("[data-vex-provider-mark]")).toBeNull();
  });

  it("rises into the composer's slot when it has one, framed on all four sides", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const { container } = mount({ panelHost: host });
    fireEvent.click(key(container));
    expect(panel(container)).toBeNull();
    const risen = host.querySelector<HTMLElement>('[data-vex-area="composer-model-menu"]');
    expect(risen?.className).toContain("vex-mpk--hosted");
    // A press inside the risen panel keeps it open; one outside closes it.
    fireEvent.mouseDown(within(host).getByRole("combobox", { name: "Search models" }));
    expect(host.querySelector('[data-vex-area="composer-model-menu"]')).not.toBeNull();
    fireEvent.mouseDown(document.body);
    expect(host.querySelector('[data-vex-area="composer-model-menu"]')).toBeNull();
    host.remove();
  });

  it("while the panel is open the welcome, the transcript and the strip step back to 35%, the money card never", () => {
    const css = readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "styles", "global-css", "composer.css"),
      "utf8",
    );
    const at = css.indexOf('[data-vex-area="session-panel"]:has([data-vex-area="composer-model-chip"][aria-expanded="true"])');
    expect(at).toBeGreaterThan(-1);
    const rule = css.slice(at, css.indexOf("}", at));
    expect(rule).toContain('.vex-welcome, [data-vex-area="chat-transcript"], [data-vex-area="composer-strip"]');
    expect(rule).toContain("opacity: 0.35;");
    expect(rule).not.toMatch(/approval|transition/);
  });

  it("Vex Inference heads the list with its Recommended tag and the three column heads", () => {
    const vexOptions = OPTIONS.map((row) => ({ ...row, providerId: "vexcloud" }));
    const { container } = mount({ options: vexOptions });
    fireEvent.click(key(container));
    const head = container.querySelector('[data-vex-model-section="default"] .vex-mpk__srchead');
    expect(head?.textContent).toBe("Vex InferenceRecommended");
    const heads = container.querySelector(".vex-mpk__heads")?.textContent ?? "";
    expect(heads).toContain("Model");
    expect(heads).toContain("Inputper 1M");
    expect(heads).toContain("Outputper 1M");
    expect(heads).toContain("Reasoning");
    expect(container.querySelector("[data-vex-model-backups]")).toBeNull();
  });

  it("lists the Default group first, then makers under their caps name, with prices in mono and the default level", () => {
    const { container } = mount();
    fireEvent.click(key(container));
    const rows = screen.getAllByRole("option").map((row) => row.getAttribute("data-vex-model-option"));
    expect(rows).toEqual([
      "anthropic/claude-haiku-5.5",
      "openai/gpt-6-luna",
      "google/gemini-3.8-flash",
      "anthropic/claude-sonnet-5.5",
    ]);
    // One group per source; the Default model and each maker under their heads.
    const groupHeads = [...container.querySelectorAll('[data-vex-model-section="default"] .vex-mpk__group')].map((n) => n.textContent);
    expect(groupHeads).toEqual(["Default", "openai", "google", "anthropic"]);
    const gemini = container.querySelector('[data-vex-model-option="google/gemini-3.8-flash"]');
    expect(gemini?.querySelector(".vex-mpk__id")?.textContent).toBe("gemini-3.8-flash");
    expect([...(gemini?.querySelectorAll(".vex-mpk__px [aria-hidden]") ?? [])].map((n) => n.textContent)).toEqual([
      "$0.14375",
      "$0.6",
    ]);
    const luna = container.querySelector('[data-vex-model-option="openai/gpt-6-luna"]');
    expect(luna?.querySelector(".vex-mpk__eff")?.textContent).toBe("High");
  });

  it("checks the session's model with the chosen fill", () => {
    const { container } = mount();
    fireEvent.click(key(container));
    const selected = screen.getAllByRole("option").filter((row) => row.getAttribute("aria-selected") === "true");
    expect(selected.map((row) => row.getAttribute("data-vex-model-option"))).toEqual(["openai/gpt-6-luna"]);
    expect(selected[0]?.querySelector(".vex-mpk__check svg")).not.toBeNull();
  });

  it("focuses the search; arrows move the active row; Enter picks it and the panel stays for the level", () => {
    const { container, onPick } = mount();
    fireEvent.click(key(container));
    const search = screen.getByRole("combobox", { name: "Search models" });
    expect(document.activeElement).toBe(search);
    // Opens on the session's model.
    const active = search.getAttribute("aria-activedescendant") ?? "";
    expect(document.getElementById(active)?.getAttribute("data-vex-model-option")).toBe("openai/gpt-6-luna");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    fireEvent.keyDown(search, { key: "Enter" });
    // A row of the default's list: no source.
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ modelId: "google/gemini-3.8-flash" }), null);
    expect(panel(container)).not.toBeNull();
  });

  it("search narrows the rows, and says when nothing matches", () => {
    const { container } = mount();
    fireEvent.click(key(container));
    const search = screen.getByRole("combobox", { name: "Search models" });
    fireEvent.change(search, { target: { value: "gemini" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.change(search, { target: { value: "zzz" } });
    expect(screen.getByText("No model matches.")).toBeTruthy();
  });

  it("warns on a model smaller than the conversation, and only there", () => {
    const { container } = mount({ conversationTokens: 120_000 });
    fireEvent.click(key(container));
    const warned = [...container.querySelectorAll("[data-vex-model-shrink]")].map((node) =>
      node.closest("[data-vex-model-option]")?.getAttribute("data-vex-model-option"),
    );
    expect(warned).toEqual(["google/gemini-3.8-flash"]);
  });

  it("the level block offers only the model's levels, its default tagged, and a pick sets the level", () => {
    const { container, onLevel } = mount();
    fireEvent.click(key(container));
    const group = screen.getByRole("radiogroup", { name: "Reasoning for openai/gpt-6-luna" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((radio) => radio.getAttribute("data-vex-level"))).toEqual(["low", "medium", "high", "xhigh"]);
    expect(radios.filter((radio) => radio.getAttribute("aria-checked") === "true").map((r) => r.getAttribute("data-vex-level"))).toEqual([
      "medium",
    ]);
    expect(group.querySelector("[data-vex-level-default]")?.closest("[data-vex-level]")?.getAttribute("data-vex-level")).toBe(
      "high",
    );
    expect(container.querySelector(".vex-mpk__why-head")?.textContent).toBe("Reasoning for gpt-6-luna");
    expect(container.querySelector(".vex-mpk__why-note")?.textContent).toBe(
      "Only the levels this model offers. Its default is high.",
    );
    fireEvent.click(radios[3] as HTMLElement);
    expect(onLevel).toHaveBeenCalledWith("xhigh");
    fireEvent.keyDown(radios[1] as HTMLElement, { key: "ArrowLeft" });
    expect(onLevel).toHaveBeenLastCalledWith("low");
  });

  it("no level block for a model without levels; Vex Inference keeps PRICES AND LEVELS in the foot", () => {
    const vexOptions = OPTIONS.map((row) => ({ ...row, providerId: "vexcloud" }));
    const { container, onOpenSettings } = mount({ options: vexOptions, reasoning: null });
    fireEvent.click(key(container));
    expect(container.querySelector('[data-vex-area="composer-model-reasoning"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Prices and levels" }));
    expect(onOpenSettings).toHaveBeenCalledWith("vex");
    expect(panel(container)).toBeNull();
  });

  it("own keys: the default key heads the list, the other verified keys and Fallback follow it, never a failed key", () => {
    ownKeys.state = KEYS;
    const { container } = mount();
    fireEvent.click(key(container));
    expect(container.querySelector('[data-vex-model-section="default"] .vex-mpk__srchead')?.textContent).toBe(
      "Your OpenRouter keyDefault",
    );
    expect(screen.getByText("Your keys are billed by your provider, not in VEX.")).toBeTruthy();
    const backups = [...container.querySelectorAll("[data-vex-model-backup]")].map((n) => n.getAttribute("data-vex-model-backup"));
    expect(backups).toEqual(["openai", "vexcloud"]);
    expect(container.querySelector('[data-vex-model-backup="openai"]')?.textContent).toContain("gpt-6 · ••••8F2C");
    // The stand-ins are not options: the default key answers, Settings sets them.
    expect(container.querySelectorAll("[data-vex-model-backup] [role=option]")).toHaveLength(0);
  });

  it("MANAGE KEYS opens Settings, Models on the Own key side and closes the panel", () => {
    const { container, onOpenSettings } = mount();
    fireEvent.click(key(container));
    fireEvent.click(screen.getByRole("button", { name: "Manage keys" }));
    expect(onOpenSettings).toHaveBeenCalledWith("keys");
    expect(panel(container)).toBeNull();
  });

  it("the welcome picks like a chat: no line holding it back, a press and Enter pick", () => {
    const { container, onPick } = mount();
    fireEvent.click(key(container));
    expect(container.querySelector("[data-vex-model-welcome]")).toBeNull();
    expect(container.textContent).not.toContain("Pick another model once the chat has started.");
    const row = container.querySelector('[data-vex-model-option="google/gemini-3.8-flash"]') as HTMLElement;
    expect(row.getAttribute("aria-disabled")).toBeNull();
    fireEvent.click(row);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ modelId: "google/gemini-3.8-flash" }), null);
  });

  it("is closed and cannot open while a turn runs or a decision waits", () => {
    const { container, rerender, props } = mount();
    fireEvent.click(key(container));
    expect(panel(container)).not.toBeNull();
    rerender(<ComposerModelMenu {...props} disabled />);
    expect(panel(container)).toBeNull();
    expect(key(container).disabled).toBe(true);
  });

  it("Escape closes without picking and gives the focus back to the key", () => {
    const { container, onPick } = mount();
    fireEvent.click(key(container));
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Search models" }), { key: "Escape" });
    expect(panel(container)).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(key(container));
  });

  it("draws no inline style of its own (CSP style-src 'self'); the shared provider mark sizes itself", () => {
    ownKeys.state = KEYS;
    const { container } = mount();
    fireEvent.click(key(container));
    expect(container.querySelectorAll("[style]:not([data-vex-provider-mark])")).toHaveLength(0);
  });
});

describe("ComposerModelMenu: one list, runnable first, unset providers greyed", () => {
  const OPENAI_ROWS: readonly ModelOptionDto[] = [
    option("gpt-6", { providerId: "openai-compatible", brand: "openai", isDefault: true }),
    option("gpt-6-mini", { providerId: "openai-compatible", brand: "openai" }),
  ];
  const VEX_ROWS: readonly ModelOptionDto[] = [
    option("vex/flash", { providerId: "vexcloud", brand: "vex", isDefault: true }),
    option("anthropic/claude-sonnet-5.5", { providerId: "vexcloud" }),
  ];
  const SETUP = {
    providers: [
      { provider: "openrouter", models: [] },
      { provider: "anthropic", models: [option("claude-opus-5-5", { providerId: "anthropic", brand: "anthropic" })] },
      { provider: "gemini", models: [option("gemini-4-argon", { providerId: "gemini", brand: "gemini" })] },
      { provider: "openai", models: [option("gpt-6.2-astra", { providerId: "openai-compatible", brand: "openai" })] },
      { provider: "deepseek", models: [option("deepseek-v4-pro", { providerId: "openai-compatible", brand: "deepseek" })] },
      { provider: "groq", models: [option("llama-3.3-70b-versatile", { providerId: "openai-compatible", brand: "groq" })] },
      { provider: "mistral", models: [option("mistral-large-4", { providerId: "openai-compatible", brand: "mistral" })] },
      { provider: "xai", models: [option("grok-4.7", { providerId: "openai-compatible", brand: "xai" })] },
    ],
  };

  function sections(container: HTMLElement): (string | null)[] {
    return [...container.querySelectorAll("[data-vex-model-section]")].map((n) => n.getAttribute("data-vex-model-section"));
  }
  function unsetSources(container: HTMLElement): (string | null)[] {
    return [...container.querySelectorAll("[data-vex-model-unset-source]")].map((n) => n.getAttribute("data-vex-model-unset-source"));
  }

  it("orders the list: the default key, every other verified key, Vex Inference, then NOT SET UP", () => {
    ownKeys.state = KEYS;
    setup.state = SETUP;
    lists.set("key:k2", { ok: true, data: { source: "catalog", models: OPENAI_ROWS, fetchedAt: null } });
    lists.set("vex", { ok: true, data: { source: "catalog", models: VEX_ROWS, fetchedAt: null } });
    const { container } = mount();
    fireEvent.click(key(container));
    expect(sections(container)).toEqual(["default", "key:k2", "vex"]);
    const heads = [...container.querySelectorAll("[data-vex-model-section] .vex-mpk__srchead")].map((n) => n.textContent);
    expect(heads).toEqual(["Your OpenRouter keyDefault", "Your OpenAI key••••8F2C", "Vex InferenceRecommended"]);
    // The failed Groq key, then every hosted provider with no key, in Add key's order.
    expect(unsetSources(container)).toEqual([
      "unset:key:k3",
      "unset:anthropic",
      "unset:gemini",
      "unset:deepseek",
      "unset:mistral",
      "unset:xai",
    ]);
    // Every runnable row comes before every greyed row, and the keyboard reaches only the runnable ones.
    const runnable = [...container.querySelectorAll("[data-vex-model-option]")].map((n) => n.getAttribute("data-vex-model-option"));
    expect(runnable).toEqual([
      "anthropic/claude-haiku-5.5",
      "openai/gpt-6-luna",
      "google/gemini-3.8-flash",
      "anthropic/claude-sonnet-5.5",
      "gpt-6",
      "gpt-6-mini",
      "vex/flash",
      "anthropic/claude-sonnet-5.5",
    ]);
  });

  it("a source with one maker draws no maker head; its rows lead with the maker's mark", () => {
    ownKeys.state = KEYS;
    lists.set("key:k2", { ok: true, data: { source: "catalog", models: OPENAI_ROWS, fetchedAt: null } });
    const { container } = mount();
    fireEvent.click(key(container));
    expect(container.querySelectorAll('[data-vex-model-section="key:k2"] .vex-mpk__group')).toHaveLength(0);
  });

  it("a row of another verified key sets that chat's source and model in one step", () => {
    ownKeys.state = KEYS;
    lists.set("key:k2", { ok: true, data: { source: "catalog", models: OPENAI_ROWS, fetchedAt: null } });
    lists.set("vex", { ok: true, data: { source: "catalog", models: VEX_ROWS, fetchedAt: null } });
    const { container, onPick } = mount();
    fireEvent.click(key(container));
    fireEvent.click(container.querySelector('[data-vex-model-option-source="key:k2"][data-vex-model-option="gpt-6-mini"]') as HTMLElement);
    expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ modelId: "gpt-6-mini" }), { kind: "key", keyId: "k2" });
    fireEvent.click(container.querySelector('[data-vex-model-option-source="vex"][data-vex-model-option="vex/flash"]') as HTMLElement);
    expect(onPick).toHaveBeenLastCalledWith(expect.objectContaining({ modelId: "vex/flash" }), { kind: "vex" });
    // The panel stays open for the level; nothing else to switch.
    expect(panel(container)).not.toBeNull();
    expect(screen.queryByRole("radiogroup", { name: "Run this chat on" })).toBeNull();
  });

  it("the keyboard crosses from one source into the next", () => {
    ownKeys.state = KEYS;
    lists.set("key:k2", { ok: true, data: { source: "catalog", models: OPENAI_ROWS, fetchedAt: null } });
    const { container, onPick } = mount({ modelId: "anthropic/claude-sonnet-5.5" });
    fireEvent.click(key(container));
    const search = screen.getByRole("combobox", { name: "Search models" });
    // On the session's model, the default's last row; down once is the OpenAI key's first.
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(document.getElementById(search.getAttribute("aria-activedescendant") ?? "")?.getAttribute("data-vex-model-option")).toBe("gpt-6");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ modelId: "gpt-6" }), { kind: "key", keyId: "k2" });
  });

  it("greyed rows cannot be picked by press or keyboard, and have no hover", () => {
    ownKeys.state = KEYS;
    setup.state = SETUP;
    const { container, onPick } = mount();
    fireEvent.click(key(container));
    const greyed = container.querySelector('[data-vex-model-option-off="claude-opus-5-5"]') as HTMLElement;
    expect(greyed.getAttribute("aria-disabled")).toBe("true");
    expect(greyed.closest('[role="listbox"]')?.getAttribute("aria-label")).toBe("Anthropic, not set up");
    fireEvent.mouseEnter(greyed);
    expect(greyed.hasAttribute("data-active")).toBe(false);
    fireEvent.click(greyed);
    expect(onPick).not.toHaveBeenCalled();
    // Up from the first row wraps to the last RUNNABLE row, never a greyed one.
    const search = screen.getByRole("combobox", { name: "Search models" });
    for (let i = 0; i < 12; i += 1) fireEvent.keyDown(search, { key: "ArrowDown" });
    const active = document.getElementById(search.getAttribute("aria-activedescendant") ?? "");
    expect(active?.hasAttribute("data-vex-model-option")).toBe(true);
    expect(active?.getAttribute("aria-disabled")).toBeNull();
  });

  it("a provider with no key offers Add key, opening Settings, Models on the Own key side", () => {
    ownKeys.state = KEYS;
    setup.state = SETUP;
    const { container, onOpenSettings } = mount();
    fireEvent.click(key(container));
    const anthropic = container.querySelector('[data-vex-model-unset-source="unset:anthropic"]') as HTMLElement;
    expect(anthropic.querySelector(".vex-mpk__srchead")?.textContent).toBe("AnthropicAdd key");
    fireEvent.click(within(anthropic).getByRole("button", { name: "Add key: Anthropic" }));
    expect(onOpenSettings).toHaveBeenCalledWith("keys");
    expect(panel(container)).toBeNull();
  });

  it("a key whose check failed says so, lists its own model greyed and links to Settings", () => {
    ownKeys.state = KEYS;
    setup.state = SETUP;
    const { container, onOpenSettings } = mount();
    fireEvent.click(key(container));
    const groq = container.querySelector('[data-vex-model-unset-source="unset:key:k3"]') as HTMLElement;
    expect(groq.querySelector(".vex-mpk__offword")?.textContent).toBe("Check failed");
    expect([...groq.querySelectorAll("[data-vex-model-option-off]")].map((n) => n.getAttribute("data-vex-model-option-off"))).toEqual([
      "llama-5",
      "llama-3.3-70b-versatile",
    ]);
    fireEvent.click(within(groq).getByRole("button", { name: "Check in Settings: Your Groq key" }));
    expect(onOpenSettings).toHaveBeenCalledWith("keys");
  });

  it("Vex Inference without a sign-in is greyed with Sign in, opening its side", () => {
    ownKeys.state = { ...KEYS, fallback: { on: false, model: null, blocked: "vex_signed_out" } };
    setup.state = SETUP;
    const { container, onOpenSettings } = mount();
    fireEvent.click(key(container));
    expect(sections(container)).not.toContain("vex");
    const vex = container.querySelector('[data-vex-model-unset-source="unset:vex"]') as HTMLElement;
    expect(unsetSources(container)[0]).toBe("unset:vex");
    expect(vex.textContent).toContain("Sign in to run chats on Vex Inference, paid from your VEX balance.");
    fireEvent.click(within(vex).getByRole("button", { name: "Sign in: Vex Inference" }));
    expect(onOpenSettings).toHaveBeenCalledWith("vex");
  });

  it("OpenRouter with no key shows its head and Add key alone", () => {
    ownKeys.state = {
      ...KEYS,
      keys: [{ ...(KEYS.keys[1] as OwnKeysState["keys"][number]), isDefault: true }],
      defaultId: "k2",
    };
    setup.state = SETUP;
    const { container } = mount({ options: OPENAI_ROWS, modelId: "gpt-6" });
    fireEvent.click(key(container));
    const router = container.querySelector('[data-vex-model-unset-source="unset:openrouter"]') as HTMLElement;
    expect(router.textContent).toContain("Every maker's models on one key.");
    expect(router.querySelectorAll("[data-vex-model-option-off]")).toHaveLength(0);
  });

  it("a source whose list fails says so in its own group; the others still list", () => {
    ownKeys.state = KEYS;
    lists.set("key:k2", { ok: false, error: { message: "unreadable" } });
    lists.set("vex", { ok: true, data: { source: "catalog", models: VEX_ROWS, fetchedAt: null } });
    const { container } = mount();
    fireEvent.click(key(container));
    const openai = container.querySelector('[data-vex-model-section="key:k2"]') as HTMLElement;
    expect(openai.querySelector("[data-vex-model-section-error]")?.textContent).toBe("Could not load models.");
    expect(container.querySelector('[data-vex-model-option-source="vex"][data-vex-model-option="vex/flash"]')).not.toBeNull();
    expect(container.querySelector('[data-vex-model-option-source="default"][data-vex-model-option="openai/gpt-6-luna"]')).not.toBeNull();
  });

  it("a source still reading says so without holding the default's list", () => {
    ownKeys.state = KEYS;
    const { container } = mount();
    fireEvent.click(key(container));
    expect(container.querySelector('[data-vex-model-section="key:k2"] [data-vex-model-section-loading]')?.textContent).toBe(
      "Loading models…",
    );
    expect(container.querySelectorAll('[data-vex-model-option-source="default"]')).toHaveLength(4);
  });

  it("search filters every group; a greyed row can match and stays unpickable", () => {
    ownKeys.state = KEYS;
    setup.state = SETUP;
    lists.set("key:k2", { ok: true, data: { source: "catalog", models: OPENAI_ROWS, fetchedAt: null } });
    const { container, onPick } = mount();
    fireEvent.click(key(container));
    const search = screen.getByRole("combobox", { name: "Search models" });
    fireEvent.change(search, { target: { value: "gpt-6" } });
    expect(sections(container)).toEqual(["default", "key:k2"]);
    expect(unsetSources(container)).toEqual([]);
    fireEvent.change(search, { target: { value: "opus" } });
    expect(sections(container)).toEqual([]);
    expect(unsetSources(container)).toEqual(["unset:anthropic"]);
    expect(screen.getByText("No model matches.")).toBeTruthy();
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onPick).not.toHaveBeenCalled();
  });

  it("a chat on a chosen key: that key's row is checked, and the default key stands in first when it fails", () => {
    ownKeys.state = KEYS;
    lists.set("key:k2", { ok: true, data: { source: "catalog", models: OPENAI_ROWS, fetchedAt: null } });
    const { container } = mount({ modelId: "gpt-6", options: OPENAI_ROWS, source: { kind: "key", keyId: "k2" }, reasoning: null });
    fireEvent.click(key(container));
    const checked = [...container.querySelectorAll('[role="option"][aria-selected="true"]')];
    expect(checked.map((n) => n.getAttribute("data-vex-model-option-source"))).toEqual(["key:k2"]);
    expect(screen.getByText("When this key fails")).toBeTruthy();
    const backups = [...container.querySelectorAll("[data-vex-model-backup]")].map((n) => n.getAttribute("data-vex-model-backup"));
    expect(backups).toEqual(["openrouter", "vexcloud"]);
  });

  it("a chat on Vex Inference runs alone: no stand-ins", () => {
    ownKeys.state = KEYS;
    const { container } = mount({ source: { kind: "vex" }, reasoning: null });
    fireEvent.click(key(container));
    expect(container.querySelector("[data-vex-model-backups]")).toBeNull();
  });

  it("says when the chat's saved key cannot run now, and checks its row on the default", () => {
    ownKeys.state = KEYS;
    const { container } = mount({
      source: { kind: "key", keyId: "k3" },
      staleSource: { source: { kind: "key", keyId: "k3" }, reason: "key_unverified" },
    });
    fireEvent.click(key(container));
    expect(container.querySelector("[data-vex-model-stale]")?.textContent).toBe(
      "This chat ran on your Groq key, which is not verified now. It runs on the default until you pick again.",
    );
    const checked = [...container.querySelectorAll('[role="option"][aria-selected="true"]')];
    expect(checked.map((n) => n.getAttribute("data-vex-model-option-source"))).toEqual(["default"]);
  });
});

describe("ComposerModelMenu: the owner's setup, the chat's source first and a long list cut short", () => {
  // An OpenRouter default (deepseek) with 160 rows, an Anthropic key, Vex Inference signed out.
  const ROUTER: readonly ModelOptionDto[] = [
    option("deepseek/deepseek-v4.1-flash", { isDefault: true }),
    option("openai/gpt-6.3-astra"),
    option("openai/gpt-6.2-astra-pro"),
    option("google/gemini-4-argon"),
    ...Array.from({ length: 156 }, (_, index) => option(`${["openai", "google", "qwen", "x-ai"][index % 4] ?? "openai"}/model-${String(156 - index)}`)),
  ];
  const CLAUDE: readonly ModelOptionDto[] = [
    option("claude-opus-5-5", { providerId: "anthropic", brand: "anthropic", isDefault: true }),
    option("claude-sonnet-5-5", { providerId: "anthropic", brand: "anthropic" }),
    option("claude-haiku-5-5", { providerId: "anthropic", brand: "anthropic" }),
  ];
  const OWNER: OwnKeysState = {
    keys: [
      { ...(KEYS.keys[0] as OwnKeysState["keys"][number]), model: "deepseek/deepseek-v4.1-flash" },
      {
        id: "k4",
        provider: "anthropic",
        model: "claude-opus-5-5",
        keyTail: "CLDE",
        host: null,
        status: "verified",
        failureCode: null,
        checkedAt: null,
        isDefault: false,
      },
    ],
    defaultId: "k1",
    active: "own",
    fallback: { on: false, model: null, blocked: "vex_signed_out" },
  };
  const SETUP = {
    providers: ["openrouter", "anthropic", "gemini", "openai", "deepseek", "groq", "mistral", "xai"].map((provider) => ({
      provider,
      models: provider === "openrouter" ? [] : [option(`${provider}-top`, { providerId: "openai-compatible", brand: provider })],
    })),
  };

  function owner(over: Partial<Props> = {}) {
    ownKeys.state = OWNER;
    setup.state = SETUP;
    lists.set("default", { ok: true, data: { source: "catalog", models: ROUTER, fetchedAt: null } });
    lists.set("key:k4", { ok: true, data: { source: "catalog", models: CLAUDE, fetchedAt: null } });
    const view = mount({
      modelId: "claude-opus-5-5",
      options: CLAUDE,
      source: { kind: "key", keyId: "k4" },
      reasoning: null,
      ...over,
    });
    fireEvent.click(key(view.container));
    return view;
  }
  function sectionIds(container: HTMLElement): (string | null)[] {
    return [...container.querySelectorAll("[data-vex-model-section]")].map((n) => n.getAttribute("data-vex-model-section"));
  }
  function rowsOf(container: HTMLElement, section: string): (string | null)[] {
    return [...container.querySelectorAll(`[data-vex-model-section="${section}"] [data-vex-model-option]`)].map((n) =>
      n.getAttribute("data-vex-model-option"),
    );
  }

  it("the source the chat runs on comes first, its row checked and active; then the default", () => {
    const { container } = owner();
    expect(sectionIds(container)).toEqual(["key:k4", "default"]);
    const first = container.querySelector("[data-vex-model-section]");
    expect(first?.querySelector(".vex-mpk__srchead")?.textContent).toBe("Your Anthropic key••••CLDE");
    const checked = [...container.querySelectorAll('[role="option"][aria-selected="true"]')];
    expect(checked.map((n) => `${n.getAttribute("data-vex-model-option-source") ?? ""} ${n.getAttribute("data-vex-model-option") ?? ""}`)).toEqual([
      "key:k4 claude-opus-5-5",
    ]);
    const search = screen.getByRole("combobox", { name: "Search models" });
    expect(document.getElementById(search.getAttribute("aria-activedescendant") ?? "")).toBe(checked[0]);
  });

  it("on the welcome the default comes first", () => {
    const { container } = owner({ modelId: "deepseek/deepseek-v4.1-flash", options: ROUTER, source: null });
    expect(sectionIds(container)).toEqual(["default", "key:k4"]);
  });

  it("OpenRouter's 160 rows are cut to eight, the default first, then Show all; its rows say who bills them", () => {
    const { container } = owner();
    const rows = rowsOf(container, "default");
    expect(rows).toHaveLength(8);
    expect(rows[0]).toBe("deepseek/deepseek-v4.1-flash");
    expect(rows).toContain("openai/gpt-6.3-astra");
    const more = container.querySelector('[data-vex-model-more="default"]');
    expect(more?.textContent).toBe("Show all 160 models from OpenRouter");
    expect(more?.getAttribute("role")).toBe("option");
    expect(more?.getAttribute("aria-disabled")).toBe("true");
    expect(container.querySelector('[data-vex-model-section="default"] .vex-mpk__srcsub')?.textContent).toBe(
      "Every maker's models, billed by OpenRouter",
    );
    // OpenAI's and Google's rows on the OpenRouter key run: they are options, not greyed.
    const openai = container.querySelector('[data-vex-model-option="openai/gpt-6.3-astra"]');
    expect(openai?.getAttribute("aria-disabled")).toBeNull();
  });

  it("Show all expands the source in place, by press or by Enter, and never picks", () => {
    const { container, onPick } = owner();
    fireEvent.click(container.querySelector('[data-vex-model-more="default"]') as HTMLElement);
    expect(rowsOf(container, "default")).toHaveLength(160);
    expect(container.querySelector('[data-vex-model-more="default"]')).toBeNull();
    expect(onPick).not.toHaveBeenCalled();
    cleanup();

    const again = owner();
    const search = screen.getByRole("combobox", { name: "Search models" });
    // Active on the checked Claude row: three Claude rows, then eight OpenRouter rows, then Show all.
    for (let i = 0; i < 11; i += 1) fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(document.getElementById(search.getAttribute("aria-activedescendant") ?? "")?.getAttribute("data-vex-model-more")).toBe(
      "default",
    );
    fireEvent.keyDown(search, { key: "Enter" });
    expect(rowsOf(again.container, "default")).toHaveLength(160);
    expect(again.onPick).not.toHaveBeenCalled();
    // The first row it revealed is the active one.
    const active = document.getElementById(search.getAttribute("aria-activedescendant") ?? "");
    expect(active?.getAttribute("data-vex-model-option-source")).toBe("default");
    expect(rowsOf(again.container, "default").indexOf(active?.getAttribute("data-vex-model-option") ?? "")).toBeGreaterThan(0);
  });

  it("a search covers every row, those past the cut included", () => {
    const { container, onPick } = owner();
    expect(container.querySelector('[data-vex-model-option="qwen/model-2"]')).toBeNull();
    const search = screen.getByRole("combobox", { name: "Search models" });
    fireEvent.change(search, { target: { value: "qwen/model-2" } });
    expect(rowsOf(container, "default")).toContain("qwen/model-2");
    expect(container.querySelector("[data-vex-model-more]")).toBeNull();
    fireEvent.click(container.querySelector('[data-vex-model-option="qwen/model-2"]') as HTMLElement);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ modelId: "qwen/model-2" }), null);
  });

  it("NOT SET UP follows: Vex Inference to sign in, then every provider with no key", () => {
    const { container } = owner();
    expect([...container.querySelectorAll("[data-vex-model-unset-source]")].map((n) => n.getAttribute("data-vex-model-unset-source"))).toEqual([
      "unset:vex",
      "unset:gemini",
      "unset:openai",
      "unset:deepseek",
      "unset:groq",
      "unset:mistral",
      "unset:xai",
    ]);
    expect(within(container.querySelector('[data-vex-model-unset-source="unset:vex"]') as HTMLElement).getByRole("button", { name: "Sign in: Vex Inference" })).toBeTruthy();
    expect(within(container.querySelector('[data-vex-model-unset-source="unset:gemini"]') as HTMLElement).getByRole("button", { name: "Add key: Google Gemini" })).toBeTruthy();
  });
});
