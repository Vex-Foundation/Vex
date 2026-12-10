/**
 * F06: the composer's model picker (docs/design/H3-DESKTOP.md section 1.8),
 * Cloud's picker in desktop's kit. The key is an edged cell (the provider's
 * mark, the model id in mono, the chevron). The panel: a search, the source
 * and the column heads, the Default group first then makers, the session's
 * model checked, a shrink warning, the levels of the session's model with
 * its default tagged, the other own keys, MANAGE KEYS; closed while a turn
 * runs; keyboard picking; Escape.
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
    const head = container.querySelector("[data-vex-model-source-head]");
    expect(head?.textContent).toBe("Vex Inference Recommended");
    const heads = container.querySelector(".vex-mpk__heads")?.textContent ?? "";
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
    expect(screen.getByRole("group", { name: "Default" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "openai" })).toBeTruthy();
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
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ modelId: "google/gemini-3.8-flash" }));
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
    expect(container.querySelector("[data-vex-model-source-head]")?.textContent).toBe("Your OpenRouter key Default");
    expect(screen.getByText("Billed by your provider, not in VEX.")).toBeTruthy();
    const backups = [...container.querySelectorAll("[data-vex-model-backup]")].map((n) => n.getAttribute("data-vex-model-backup"));
    expect(backups).toEqual(["openai", "vexcloud"]);
    expect(container.querySelector('[data-vex-model-backup="openai"]')?.textContent).toContain("gpt-6 · ••••8F2C");
    // They are not options: the default key answers, Settings sets it.
    expect(screen.getAllByRole("option")).toHaveLength(4);
  });

  it("MANAGE KEYS opens Settings, Models on the Own key side and closes the panel", () => {
    const { container, onOpenSettings } = mount();
    fireEvent.click(key(container));
    fireEvent.click(screen.getByRole("button", { name: "Manage keys" }));
    expect(onOpenSettings).toHaveBeenCalledWith("keys");
    expect(panel(container)).toBeNull();
  });

  it("the welcome lists the models but picks nothing, and still sets the level", () => {
    const { container, onLevel } = mount({ onPick: null });
    fireEvent.click(key(container));
    expect(container.querySelector("[data-vex-model-welcome]")?.textContent).toBe(
      "A new chat starts on the default. Pick another model once the chat has started.",
    );
    const row = container.querySelector('[data-vex-model-option="google/gemini-3.8-flash"]') as HTMLElement;
    expect(row.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(row);
    fireEvent.click(within(screen.getByRole("radiogroup")).getAllByRole("radio")[0] as HTMLElement);
    expect(onLevel).toHaveBeenCalledWith("low");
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
