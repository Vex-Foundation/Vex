/**
 * Composer status strip (docs/design/H3-DESKTOP.md sections 1.8 and 6.5 and
 * Appendix A.5; once the toolbar row) - its four cells (AI PERMISSION, the
 * promise, the state, CONTEXT), standing in the shell box's row between the
 * model cell and SEND, the shrink chain, the protected seats, the model
 * cell, and the context meter's panel (UIUX round 3, lane F2; codex Bug
 * 3 + the deepseek cross-check §2).
 *
 * WHAT THIS FILE CAN AND CANNOT PROVE. jsdom performs no layout: `offsetWidth`
 * and `scrollWidth` are always 0 and container queries never evaluate. So the
 * overflow contract is pinned STRUCTURALLY - every rule the reference uses to
 * avoid horizontal overflow is asserted as a present, correctly-placed class on
 * the element that owns it, and the collapse is asserted as the declared
 * container-query variant plus the invariant that makes collapsing SAFE (the
 * accessible name does not live on the collapsible label). Pixel proof needs a
 * Chromium run; see the lane report.
 *
 * Pinned here:
 *  - leading cluster concedes (min-w-0, no `shrink-0` on the text seats), its
 *    labels own the ellipsis, its glyphs are fixed;
 *  - trailing cluster is `flex-none` and its seats never shrink;
 *  - the permission's words collapse to its icon at the strip container's
 *    600px threshold while the seat keeps its accessible name;
 *  - no focusable control is blanket-clipped, and every one carries a visible
 *    focus ring;
 *  - the context meter's click panel: dialog semantics, Escape and outside
 *    dismissal, focus restoration, tooltip suppression while open, and the
 *    honest total-only bar;
 *  - the welcome's task rows are a function of the STAGE, not a second
 *    emptiness read.
 */

import type { OwnKeysState } from "@shared/schemas/own-model-keys.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReasoningCapability } from "@shared/schemas/reasoning.js";
import type { SessionListItem } from "@shared/schemas/sessions.js";
import { resetDraftsForTest } from "../../../../lib/composer-drafts.js";
import { resetComposerQueueForTest } from "../../../../lib/composer-queue.js";

const submitMock = vi.hoisted(() => vi.fn());
vi.mock("../../../../lib/api/chat.js", () => ({
  useSubmitChat: () => ({
    isPending: false,
    mutateAsync: submitMock,
    stop: vi.fn(),
  }),
  // R3-F1 session-scoped the composer's pending read; this suite never
  // exercises an in-flight turn, so the scoped read is a constant false.
  useIsChatSubmitting: () => false,
}));
vi.mock("../../../../lib/api/runtime.js", () => ({
  useRuntimeState: () => ({ data: { ok: true, data: { status: null } } }),
  useRequestStop: () => ({ mutateAsync: async () => undefined }),
}));
// Reconfigurable: `undefined` is the cold-start case (the REASON control is a
// quiet placeholder); a resolved model mounts the model chip.
type ModelRows = ReadonlyArray<{
  modelId: string;
  reasoning: ReasoningCapability | null;
  providerId?: string;
  brand?: string;
  isDefault?: boolean;
}>;
let models: ModelRows | null = null;
/** A chosen source's list (per-chat key), by `key:{id}` or `vex`; the default's is `models`. */
const sourceModels = new Map<string, ModelRows>();
type ListSource = { kind: "vex" } | { kind: "key"; keyId: string } | null;
function listOf(source: ListSource = null) {
  const rows =
    source === null ? models : (sourceModels.get(source.kind === "vex" ? "vex" : `key:${source.keyId}`) ?? null);
  return {
    data:
      rows === null
        ? undefined
        : {
            ok: true,
            data: {
              // The DTO fields this suite does not vary, as the real list carries them.
              models: rows.map((m) => ({
                isDefault: true,
                displayName: m.modelId,
                brand: "vendor",
                contextLength: null,
                pricingInputPerMillion: null,
                pricingOutputPerMillion: null,
                ...m,
              })),
            },
          },
  };
}
vi.mock("../../../../lib/api/models.js", () => ({
  useAvailableModels: (source: ListSource = null) => listOf(source),
  useAvailableModelsFor: (sources: readonly ListSource[]) => sources.map((source) => listOf(source)),
}));

let contextWindow: {
  tokensUsed: number;
  contextLimit: number | null;
  pressureBarrierFraction?: number;
} | null = null;
// The question card reads the session's questions; none waits in these tests.
vi.mock("../../../../lib/api/ask-user.js", () => ({
  useSessionQuestions: () => ({ data: undefined }),
  pendingQuestionOf: () => null,
}));
vi.mock("../../../../lib/api/usage.js", () => ({
  useContextWindow: () => ({
    data: contextWindow === null ? undefined : { ok: true, data: contextWindow },
  }),
}));

// Compaction is the meter panel's action block; its own state table is pinned
// by CompactionApplyButton.test.tsx, so it stays inert here.
vi.mock("../../../../lib/api/compaction.js", () => ({
  useCompactionLiveSync: vi.fn(),
  useCompactionStatus: () => ({ data: { ok: true, data: null } }),
}));
vi.mock("../../../../lib/api/compaction-preparation.js", () => ({
  usePreparationLiveSync: vi.fn(),
  usePreparation: () => ({ data: { ok: true, data: null } }),
  useRequestCompactionApply: () => ({ isPending: false, mutate: vi.fn() }),
}));

vi.mock("../../../../lib/api/sessions.js", () => ({
  useSessionModel: () => ({ data: undefined }),
  useSessionPlan: () => ({ data: { ok: true, data: null } }),
  useExportSessionMarkdown: () => ({ isPending: false, mutate: vi.fn() }),
}));
let ownKeysState: OwnKeysState | null = null;
vi.mock("../../../../lib/api/own-keys.js", () => ({
  useOwnKeys: () => ({ data: ownKeysState === null ? undefined : { ok: true, data: ownKeysState } }),
}));
vi.mock("../../PlanDisplayModal.js", () => ({ PlanDisplayModal: () => null }));
vi.mock("../../SessionExportDialog.js", () => ({
  SessionExportDialog: () => null,
}));
vi.mock("../../../wizard/steps/provider/ModelBrandIcon.js", () => ({
  ModelBrandIcon: ({ modelId }: { readonly modelId: string }) => (
    <svg data-testid="model-brand-icon" data-maker={modelId.slice(0, Math.max(0, modelId.indexOf("/")))} />
  ),
}));

const { SessionComposer } = await import("../../SessionComposer.js");

const SESSION = "00000000-0000-4000-8000-00000000cc02";

function agentRow(over: Partial<SessionListItem> = {}): SessionListItem {
  return {
    id: SESSION,
    mode: "agent",
    permission: "full",
    title: "Toolbar",
    initialGoal: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastMessageAt: null,
    messageCount: 0,
    pinned: false,
    archived: false,
    ...over,
  } as SessionListItem;
}

function mountDocked(over: Partial<SessionListItem> = {}) {
  return render(
    <SessionComposer
      activeSession={agentRow(over)}
      activeSessionId={SESSION}
      variant="docked"
    />,
  );
}

beforeEach(() => {
  resetDraftsForTest();
  resetComposerQueueForTest();
  contextWindow = { tokensUsed: 45_000, contextLimit: 100_000 };
  models = null;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** The status strip: the permission seat's cell's parent. */
function toolbarRow(container: HTMLElement): HTMLElement {
  const seat = container.querySelector(
    '[data-vex-area="composer-permission-chip"]',
  );
  const row = seat?.parentElement?.parentElement ?? null;
  expect(row).not.toBeNull();
  return row as HTMLElement;
}

describe("composer toolbar - the shrink chain (Bug 3)", () => {
  it("in the box the row is the query container the permission collapse answers to, the strip none", () => {
    // docs/design/H3-DESKTOP.md section 6.5: the strip's cells stand in the
    // box's row, so its steps answer to the row's width (console.css,
    // `.vex-composer-row`'s `container: composer-row / inline-size`).
    const { container } = mountDocked();
    const strip = toolbarRow(container);
    expect(strip.getAttribute("data-vex-area")).toBe("composer-strip");
    expect(strip.className).not.toContain("@container");
    expect(strip.parentElement?.className).toBe("vex-composer-row");
  });

  it("the strip is D2's four cells, in the box's row between the model cell and SEND", () => {
    // docs/design/H3-DESKTOP.md section 6.5: the model and its effort are the
    // model cell's; the strip's cells (AI permission, the promise, the
    // state, the context) follow it in the one row, and SEND ends it.
    const { container } = mountDocked();
    const strip = toolbarRow(container);
    expect(Array.from(strip.children).map((cell) => cell.className.split(" ")[1])).toEqual([
      "vex-composer-strip__access",
      "vex-composer-strip__promise",
      "vex-composer-strip__state",
      "vex-composer-strip__context",
    ]);
    expect(strip.querySelector(".vex-composer-strip__access")?.textContent).toBe("AI permission");
    expect(strip.querySelector('[data-vex-area="composer-options"]')).toBeNull();
    expect(strip.previousElementSibling?.getAttribute("data-vex-area")).toBe("composer-model-group");
    expect(strip.nextElementSibling?.getAttribute("aria-label")).toBe("Send message");
    // No daily budget: the context meter takes its cell (section 4.1).
    expect(strip.textContent).not.toMatch(/budget/i);
    expect(
      strip.querySelector('.vex-composer-strip__context [data-vex-area="composer-context-ring"]'),
    ).not.toBeNull();
  });

  it("the leading cluster concedes width instead of painting outside the row", () => {
    // A long model id is exactly what codex named as the second overflow
    // trigger, alongside "Full access".
    models = [
      { modelId: "anthropic/claude-opus-4-1-20250805-extended", reasoning: null },
    ];
    const { container } = mountDocked();
    const id = container.querySelector("[data-vex-model-id]") as HTMLElement | null;
    expect(id).not.toBeNull();
    const name = id as HTMLElement;
    // The id owns the ellipsis (model-picker.css: min-width 0, ellipsis).
    expect(name.className).toBe("vex-mpk-key__id");
    // The key and its cell are the shrinkable ones (the model cell, D2).
    const key = name.closest('[data-vex-area="composer-model-chip"]') as HTMLElement;
    expect(key.className).toContain("vex-mpk-key");
    expect(key.closest(".vex-composer-modelcell")).not.toBeNull();
  });

  it("section 1.8: the box's model cell is one edged key, the id in mono and the chevron, no effort key of its own", () => {
    models = [
      {
        modelId: "anthropic/claude-sonnet-4",
        reasoning: {
          supportedEfforts: ["low", "medium", "high"],
          defaultEffort: "medium",
          defaultEnabled: null,
          mandatory: true,
        },
      },
    ];
    const { container } = mountDocked();
    const cell = container.querySelector('[data-vex-area="composer-model-group"]') as HTMLElement;
    expect(cell.closest('[data-vex-area="composer-row"]')).not.toBeNull();
    const key = cell.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement;
    expect(key.querySelector("[data-vex-model-id]")?.textContent).toBe("claude-sonnet-4");
    expect(key.querySelector(".vex-mpk-key__chev")).not.toBeNull();
    expect(key.getAttribute("aria-label")).toBe(
      "Model: anthropic/claude-sonnet-4. Reasoning: Medium. Opens the model menu.",
    );
    // The levels live in the panel: no effort key and no options control in the row.
    expect(container.querySelector('[role="combobox"][aria-label="Reasoning effort"]')).toBeNull();
    expect(container.querySelector('[data-vex-area="composer-options"]')).toBeNull();
    fireEvent.click(key);
    const levels = screen.getByRole("radiogroup", { name: "Reasoning for anthropic/claude-sonnet-4" });
    expect(levels.textContent).toContain("Medium Default");
  });

  it("the panel rises from the composer's top edge, across its width", () => {
    models = [{ modelId: "openai/gpt-6-luna", reasoning: null }];
    const { container } = mountDocked();
    const slot = container.querySelector('[data-vex-area="composer-model-slot"]') as HTMLElement;
    expect(slot.className).toBe("vex-mpk-slot");
    expect(slot.parentElement?.getAttribute("data-vex-area")).toBe("chat-composer");
    fireEvent.click(container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement);
    expect(slot.querySelector('[data-vex-area="composer-model-menu"]')).not.toBeNull();
  });

  it("in an agent session the key opens the picker; MANAGE KEYS opens Settings, Models on the Own key side", async () => {
    const { useUiStore } = await import("../../../../stores/uiStore.js");
    models = [{ modelId: "openai/gpt-6-luna", reasoning: null }];
    const { container } = mountDocked();
    const chip = container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement;
    expect(chip.getAttribute("aria-label")).toBe("Model: openai/gpt-6-luna. Opens the model menu.");
    fireEvent.click(chip);
    expect(container.querySelector('[data-vex-area="composer-model-menu"]')).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Manage keys" }));
    expect(useUiStore.getState().shellRoute).toEqual({
      kind: "settings",
      origin: null,
      section: "inference",
      inferenceProvider: "openrouter",
    });
    useUiStore.setState({ shellRoute: { kind: "none" } });
  });

  it.each([
    ["vexcloud", "Vex Inference"],
    ["openrouter", "OpenRouter"],
  ])("the key wears the maker's mark and the short id on %s; its name keeps the full id and who serves it", (providerId, served) => {
    models = [{ modelId: "anthropic/claude-sonnet-5.5", reasoning: null, providerId }];
    const { container } = mountDocked();
    const chip = container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement;
    expect(chip.closest('[data-vex-area="composer-row"]')).not.toBeNull();
    expect(chip.firstElementChild?.getAttribute("data-maker")).toBe("anthropic");
    expect(chip.querySelector("[data-vex-provider-mark]")).toBeNull();
    expect(chip.querySelector("[data-vex-model-id]")?.textContent).toBe("claude-sonnet-5.5");
    expect(chip.getAttribute("aria-label")).toBe(
      `Model: anthropic/claude-sonnet-5.5 on ${served}. Opens the model menu.`,
    );
    expect(chip.getAttribute("title")).toBe(`Model: anthropic/claude-sonnet-5.5 on ${served}.`);
  });

  it("the panel's source head names the source the key no longer marks", () => {
    models = [{ modelId: "openai/gpt-6-luna", reasoning: null, providerId: "vexcloud" }];
    const { container } = mountDocked();
    fireEvent.click(container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement);
    expect(container.querySelector('[data-vex-model-section="default"] .vex-mpk__srchead')?.textContent).toBe(
      "Vex InferenceRecommended",
    );
  });

  it("an id with no maker prefix shows whole; an unknown provider is claimed in no words", () => {
    models = [{ modelId: "my-finetune", reasoning: null, providerId: "somewhere-else" }];
    const { container } = mountDocked();
    const chip = container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement;
    expect(chip.querySelector("[data-vex-model-id]")?.textContent).toBe("my-finetune");
    expect(chip.querySelector("svg")?.getAttribute("data-maker")).toBe("");
    expect(chip.getAttribute("aria-label")).toBe("Model: my-finetune. Opens the model menu.");
  });

  it("F06: a model picked in the picker shows at once and rides the next send", async () => {
    const { useUiStore } = await import("../../../../stores/uiStore.js");
    submitMock.mockResolvedValue({
      ok: true,
      data: { text: "ok", toolCallsMade: 0, pendingApprovals: [], stopReason: null, missionStatus: null, treatedAsInitialGoal: false },
    });
    models = [
      { modelId: "openai/gpt-6-luna", reasoning: null, providerId: "openrouter" },
      { modelId: "anthropic/claude-sonnet-4.5", reasoning: null, providerId: "openrouter", isDefault: false },
    ];
    const { container } = mountDocked();
    const chip = container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement;
    fireEvent.click(chip);
    fireEvent.click(
      container.querySelector('[data-vex-model-option="anthropic/claude-sonnet-4.5"]') as HTMLElement,
    );
    expect(container.querySelector("[data-vex-model-id]")?.textContent).toBe("claude-sonnet-4.5");

    const field = container.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(field, { target: { value: "hello" } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    await vi.waitFor(() => expect(submitMock).toHaveBeenCalled());
    expect(submitMock.mock.calls[0]?.[0]).toMatchObject({
      sessionId: SESSION,
      message: "hello",
      model: { provider: "openrouter", modelId: "anthropic/claude-sonnet-4.5" },
    });
    // A send that ran clears the pending pick (the session's model query reports it now).
    await vi.waitFor(() => expect(useUiStore.getState().modelPickBySession[SESSION]).toBeUndefined());
    submitMock.mockReset();
    useUiStore.setState({ modelPickBySession: {} });
  });

  it("an OpenRouter default key: in an existing chat a press and Enter both set the pick, the key shows it, the send carries it", async () => {
    const { useUiStore } = await import("../../../../stores/uiStore.js");
    submitMock.mockResolvedValue({
      ok: true,
      data: { text: "ok", toolCallsMade: 0, pendingApprovals: [], stopReason: null, missionStatus: null, treatedAsInitialGoal: false },
    });
    // The owner's list: the DeepSeek default, then OpenAI's group.
    models = [
      { modelId: "deepseek/deepseek-v4.1-flash", reasoning: null, providerId: "openrouter", brand: "deepseek" },
      { modelId: "openai/gpt-6.3-astra", reasoning: null, providerId: "openrouter", brand: "openai", isDefault: false },
      { modelId: "openai/gpt-6.2-sol", reasoning: null, providerId: "openrouter", brand: "openai", isDefault: false },
    ];
    ownKeysState = {
      keys: [
        {
          id: "k_router",
          provider: "openrouter",
          model: "deepseek/deepseek-v4.1-flash",
          keyTail: "_QAA",
          host: null,
          status: "verified",
          failureCode: null,
          checkedAt: null,
          isDefault: true,
        },
      ],
      defaultId: "k_router",
      active: "own",
      fallback: { on: false, model: null, blocked: "vex_signed_out" },
    };
    try {
      const { container } = mountDocked();
      const chip = container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLButtonElement;
      expect(chip.disabled).toBe(false);
      fireEvent.click(chip);
      const row = container.querySelector('[data-vex-model-option="openai/gpt-6.3-astra"]') as HTMLElement;
      expect(row.getAttribute("aria-disabled")).toBeNull();
      fireEvent.click(row);
      expect(useUiStore.getState().modelPickBySession[SESSION]).toEqual({ provider: "openrouter", modelId: "openai/gpt-6.3-astra" });
      expect(container.querySelector("[data-vex-model-id]")?.textContent).toBe("gpt-6.3-astra");
      // A pick closes the panel; reopened, the picked row is the checked one.
      expect(container.querySelector('[data-vex-model-option="openai/gpt-6.3-astra"]')).toBeNull();
      fireEvent.click(chip);
      expect(container.querySelector('[data-vex-model-option="openai/gpt-6.3-astra"]')?.getAttribute("aria-selected")).toBe("true");

      // Enter picks the active row the same way.
      const search = screen.getByRole("combobox", { name: "Search models" });
      fireEvent.keyDown(search, { key: "ArrowDown" });
      fireEvent.keyDown(search, { key: "Enter" });
      expect(useUiStore.getState().modelPickBySession[SESSION]).toEqual({ provider: "openrouter", modelId: "openai/gpt-6.2-sol" });
      expect(container.querySelector("[data-vex-model-id]")?.textContent).toBe("gpt-6.2-sol");

      const field = container.querySelector("textarea") as HTMLTextAreaElement;
      fireEvent.change(field, { target: { value: "hello" } });
      fireEvent.submit(field.closest("form") as HTMLFormElement);
      await vi.waitFor(() => expect(submitMock).toHaveBeenCalled());
      expect(submitMock.mock.calls[0]?.[0]).toMatchObject({
        sessionId: SESSION,
        message: "hello",
        model: { provider: "openrouter", modelId: "openai/gpt-6.2-sol" },
      });
    } finally {
      submitMock.mockReset();
      useUiStore.setState({ modelPickBySession: {} });
      ownKeysState = null;
    }
  });

  it.each([
    ["groq", "llama-3.3-70b-versatile", "llama-3.1-8b-instant", "Groq"],
    ["custom", "my-finetune", "my-finetune-large", "your custom endpoint"],
  ])(
    "a pick on an OpenAI-compatible default key (%s) rides the next send, naming its provider",
    async (preset, first, picked, served) => {
      const { useUiStore } = await import("../../../../stores/uiStore.js");
      submitMock.mockResolvedValue({
        ok: true,
        data: { text: "ok", toolCallsMade: 0, pendingApprovals: [], stopReason: null, missionStatus: null, treatedAsInitialGoal: false },
      });
      models = [
        { modelId: first, reasoning: null, providerId: "openai-compatible", brand: preset },
        { modelId: picked, reasoning: null, providerId: "openai-compatible", brand: preset, isDefault: false },
      ];
      const { container } = mountDocked();
      const chip = container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement;
      expect(chip.getAttribute("aria-label")).toBe(`Model: ${first} on ${served}. Opens the model menu.`);
      fireEvent.click(chip);
      fireEvent.click(container.querySelector(`[data-vex-model-option="${picked}"]`) as HTMLElement);
      expect(useUiStore.getState().modelPickBySession[SESSION]).toEqual({
        provider: "openai-compatible",
        modelId: picked,
      });

      const field = container.querySelector("textarea") as HTMLTextAreaElement;
      fireEvent.change(field, { target: { value: "hello" } });
      fireEvent.submit(field.closest("form") as HTMLFormElement);
      await vi.waitFor(() => expect(submitMock).toHaveBeenCalled());
      expect(submitMock.mock.calls[0]?.[0]).toMatchObject({
        sessionId: SESSION,
        message: "hello",
        model: { provider: "openai-compatible", modelId: picked },
      });
      submitMock.mockReset();
      useUiStore.setState({ modelPickBySession: {} });
    },
  );

  it("per-chat key: a row of another saved key moves the chat to it in one step, and the send carries the key", async () => {
    const { useUiStore } = await import("../../../../stores/uiStore.js");
    submitMock.mockResolvedValue({
      ok: true,
      data: { text: "ok", toolCallsMade: 0, pendingApprovals: [], stopReason: null, missionStatus: null, treatedAsInitialGoal: false },
    });
    models = [{ modelId: "anthropic/claude-sonnet-4.5", reasoning: null, providerId: "openrouter" }];
    sourceModels.set("key:k_openai", [
      { modelId: "gpt-6", reasoning: null, providerId: "openai-compatible", brand: "openai" },
      { modelId: "gpt-6-mini", reasoning: null, providerId: "openai-compatible", brand: "openai", isDefault: false },
    ]);
    const view = (id: string, provider: "openrouter" | "openai", model: string, isDefault: boolean) => ({
      id,
      provider,
      model,
      keyTail: "AB12",
      host: null,
      status: "verified" as const,
      failureCode: null,
      checkedAt: null,
      isDefault,
    });
    ownKeysState = {
      keys: [view("k_router", "openrouter", "anthropic/claude-sonnet-4.5", true), view("k_openai", "openai", "gpt-6", false)],
      defaultId: "k_router",
      active: "own",
      fallback: { on: false, model: null, blocked: null },
    };
    try {
      const { container } = mountDocked();
      fireEvent.click(container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement);
      fireEvent.click(
        container.querySelector('[data-vex-model-option-source="key:k_openai"][data-vex-model-option="gpt-6"]') as HTMLElement,
      );
      expect(useUiStore.getState().modelPickBySession[SESSION]).toEqual({
        provider: "openai-compatible",
        modelId: "gpt-6",
        source: { kind: "key", keyId: "k_openai" },
      });
      expect(container.querySelector("[data-vex-model-id]")?.textContent).toBe("gpt-6");

      const field = container.querySelector("textarea") as HTMLTextAreaElement;
      fireEvent.change(field, { target: { value: "hello" } });
      fireEvent.submit(field.closest("form") as HTMLFormElement);
      await vi.waitFor(() => expect(submitMock).toHaveBeenCalled());
      expect(submitMock.mock.calls[0]?.[0]).toMatchObject({
        model: { provider: "openai-compatible", modelId: "gpt-6", source: { kind: "key", keyId: "k_openai" } },
      });
    } finally {
      submitMock.mockReset();
      useUiStore.setState({ modelPickBySession: {} });
      ownKeysState = null;
      sourceModels.clear();
    }
  });

  it("a mission session's key has no chevron and opens Settings, Models", () => {
    models = [{ modelId: "openai/gpt-6-luna", reasoning: null }];
    const { container } = mountDocked({ mode: "mission" });
    const chip = container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement;
    expect(chip.getAttribute("aria-label")).toBe("Model: openai/gpt-6-luna. Opens Settings, Models.");
    expect(chip.querySelector(".vex-mpk-key__chev")).toBeNull();
    expect(chip.getAttribute("aria-haspopup")).toBeNull();
  });

  it("the trailing cluster is protected: it never concedes", () => {
    const { container } = mountDocked();
    const seat = container.querySelector(
      '[data-vex-area="composer-permission-chip"]',
    ) as HTMLElement;
    const trailing = seat.parentElement as HTMLElement;
    expect(trailing.className).toContain("flex-none");
    // Every seat inside it is fixed.
    expect(seat.className).toContain("shrink-0");
    const meter = container.querySelector(
      '[data-vex-area="composer-context-ring"]',
    ) as HTMLElement;
    expect(meter.className).toContain("shrink-0");
    expect(
      container.querySelector('button[aria-label="Send message"]')?.className,
    ).toContain("shrink-0");
  });

  it("the permission LABEL collapses second, and the seat keeps its name", () => {
    const { container } = mountDocked({ permission: "full" });
    const seat = container.querySelector(
      '[data-vex-area="composer-permission-chip"]',
    ) as HTMLElement;
    const label = container.querySelector(
      "[data-vex-permission-label]",
    ) as HTMLElement;
    // The reference threshold, declared on the LABEL - never on the seat, and
    // never on a focusable control.
    expect(label.className).toContain("@max-[600px]:hidden");
    expect(label.className).toContain("truncate");
    // H3 draws the words alone; the grant's icon stands in only once they
    // have collapsed.
    const icon = seat.querySelector("svg") as SVGElement;
    expect(icon.getAttribute("class")).toContain("hidden");
    expect(icon.getAttribute("class")).toContain("@max-[600px]:block");
    // The invariant that makes the collapse safe: the accessible name is on
    // the seat, so hiding the text cannot leave an unnamed control.
    expect(seat.getAttribute("aria-label")).toBe("Access mode: Full access");
    expect(seat.className).not.toContain("@max-[600px]:hidden");
  });

  it("no focusable seat is clipped, and every one shows focus", () => {
    const { container } = mountDocked();
    const row = toolbarRow(container);
    // A blanket clip on a cluster would hide focusable controls that are still
    // reachable by keyboard.
    for (const cluster of Array.from(row.children)) {
      expect(cluster.className).not.toContain("overflow-hidden");
    }
    const focusables = Array.from(
      row.querySelectorAll<HTMLElement>("button, [tabindex]"),
    );
    expect(focusables.length).toBeGreaterThan(0);
    for (const node of focusables) {
      if (node.getAttribute("tabindex") === "0" && node.tagName === "SPAN") {
        // The static permission seat is a tooltip anchor, not a control.
        continue;
      }
      expect(node.className).toContain("focus-visible:ring");
    }
  });
});

describe("composer toolbar - the access-mode seat", () => {
  it("names the session grant beside the context meter and never offers a toggle", () => {
    const { container } = mountDocked({ permission: "restricted" });
    const seat = container.querySelector(
      '[data-vex-area="composer-permission-chip"]',
    ) as HTMLElement;
    // The grant as its promise, FUNDS REQUIRE APPROVAL in Restricted.
    expect(seat.textContent).toBe("Funds require approval");
    expect(seat.querySelector("button")).toBeNull();
    // Adjacency is the owner's requirement: mode next to the counter, with
    // only H3's narrow state cell between them.
    const cell = seat.parentElement as HTMLElement;
    expect(cell.nextElementSibling?.className).toContain("vex-composer-strip__state");
    expect(
      cell.nextElementSibling?.nextElementSibling?.querySelector(
        '[data-vex-area="composer-context-ring"]',
      ),
    ).not.toBeNull();
  });

  it("says FULL ACCESS in Full access, and nothing about approval", () => {
    const { container } = mountDocked({ permission: "full" });
    const seat = container.querySelector(
      '[data-vex-area="composer-permission-chip"]',
    ) as HTMLElement;
    expect(seat.textContent).toBe("Full access");
    expect(container.querySelector(".vex-composer-strip")?.textContent).not.toMatch(
      /require approval/i,
    );
  });
});

describe("composer toolbar - the context meter panel", () => {
  it("the trigger is CONTEXT, the ten cell meter and the share, named by its percentage; no fabricated denominator", () => {
    contextWindow = { tokensUsed: 45_000, contextLimit: null };
    const { container, unmount } = mountDocked();
    expect(
      container.querySelector('[data-vex-area="composer-context-ring"]'),
    ).toBeNull();
    unmount();

    contextWindow = { tokensUsed: 45_000, contextLimit: 100_000 };
    const second = mountDocked();
    const trigger = second.container.querySelector(
      '[data-vex-area="composer-context-ring"]',
    ) as HTMLButtonElement;
    expect(trigger.tagName).toBe("BUTTON");
    expect(trigger.getAttribute("aria-label")).toBe("Context 45% used");
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(trigger.className).toContain("vex-composer-context");
    // H3's DAILY BUDGET form, desktop's real figure: the label, the meter,
    // then the share.
    expect(trigger.textContent).toBe("Context45%");
    expect(trigger.querySelector(".vex-composer-context__label")?.textContent).toBe("Context");
    expect(trigger.querySelector(".vex-composer-context__share")?.textContent).toBe("45%");
    // The drawing is the shared CellMeter (ten cells, 45% => five filled),
    // decoration to the button's own name, between the label and the share.
    const meter = trigger.querySelector(".vex-cell-meter");
    expect(meter).not.toBeNull();
    expect(meter?.getAttribute("aria-hidden")).toBe("true");
    expect(meter?.previousElementSibling?.className).toContain("vex-composer-context__label");
    expect(meter?.querySelectorAll("i")).toHaveLength(10);
    expect(meter?.querySelectorAll("i[data-on]")).toHaveLength(5);
    expect(meter?.querySelectorAll("i[data-head]")).toHaveLength(1);
    expect(trigger.querySelector("svg")).toBeNull();
  });

  it("click opens a dialog with the occupancy sentence, the tokens and a TOTAL-ONLY bar", () => {
    contextWindow = {
      tokensUsed: 45_000,
      contextLimit: 100_000,
      pressureBarrierFraction: 0.8,
    };
    const { container } = mountDocked();
    fireEvent.click(
      container.querySelector(
        '[data-vex-area="composer-context-ring"]',
      ) as HTMLButtonElement,
    );
    const panel = screen.getByRole("dialog", { name: "Session context" });
    expect(panel.textContent).toContain("Context 45% used");
    expect(panel.textContent).toContain("45.0k of 100.0k tokens");
    expect(panel.textContent).toContain("Auto-compact at ~80%");
    expect(panel.textContent).toContain("lags the live turn by one");
    // The DTO carries no category split, so exactly one bar exists (the
    // same cell meter at twenty cells) and no legend is invented.
    expect(panel.querySelectorAll("[data-vex-context-bar]").length).toBe(1);
    expect(
      panel.querySelector("[data-vex-context-bar]")?.querySelectorAll("i[data-on]"),
    ).toHaveLength(9);
    expect(panel.textContent).not.toContain("Messages");
    expect(panel.textContent).not.toContain("Tools");
  });

  it("Escape closes the panel and returns focus to the trigger", () => {
    const { container } = mountDocked();
    const trigger = container.querySelector(
      '[data-vex-area="composer-context-ring"]',
    ) as HTMLButtonElement;
    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog")).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("an outside pointer closes the panel without stealing focus back", () => {
    const { container } = mountDocked();
    fireEvent.click(
      container.querySelector(
        '[data-vex-area="composer-context-ring"]',
      ) as HTMLButtonElement,
    );
    expect(screen.queryByRole("dialog")).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the tooltip serves the closed state only - the two never stack", () => {
    const { container } = mountDocked();
    const trigger = container.querySelector(
      '[data-vex-area="composer-context-ring"]',
    ) as HTMLButtonElement;
    fireEvent.focus(trigger);
    expect(screen.queryByRole("tooltip")).not.toBeNull();
    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog")).not.toBeNull();
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("composer - the welcome's task rows follow the STAGE", () => {
  it("the hero stage carries the slot", () => {
    const { container } = render(
      <SessionComposer
        activeSession={agentRow()}
        activeSessionId={SESSION}
        variant="hero"
      />,
    );
    expect(container.querySelector("[data-vex-composer-starters]")).not.toBeNull();
  });

  it("the docked stage carries NO slot - no remnant under the card", () => {
    const { container } = mountDocked();
    expect(container.querySelector("[data-vex-composer-starters]")).toBeNull();
  });
});
