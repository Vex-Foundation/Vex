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
let models: ReadonlyArray<{
  modelId: string;
  reasoning: ReasoningCapability | null;
  providerId?: string;
  isDefault?: boolean;
}> | null = null;
vi.mock("../../../../lib/api/models.js", () => ({
  useAvailableModels: () => ({
    data:
      models === null
        ? undefined
        : {
            ok: true,
            data: {
              // The DTO fields this suite does not vary, as the real list carries them.
              models: models.map((m) => ({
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
  }),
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
vi.mock("../../PlanDisplayModal.js", () => ({ PlanDisplayModal: () => null }));
vi.mock("../../SessionExportDialog.js", () => ({
  SessionExportDialog: () => null,
}));
vi.mock("../../../wizard/steps/provider/ModelBrandIcon.js", () => ({
  ModelBrandIcon: () => <svg data-testid="model-brand-icon" />,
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
    const label = container.querySelector("[data-vex-model-label]") as HTMLElement | null;
    expect(label).not.toBeNull();
    const name = label as HTMLElement;
    // The name MAY shrink: `min-w-0`, and no `shrink-0` pinning it.
    expect(name.className).toContain("min-w-0");
    expect(name.className).not.toContain("shrink-0");
    // Its frame and its cell are the shrinkable ones (the model cell, D2).
    const frame = name.parentElement as HTMLElement;
    expect(frame.className).toContain("min-w-0");
    expect((frame.parentElement as HTMLElement).className).toContain("vex-composer-modelcell");
  });

  it("labels own the ellipsis, on the options control the bar draws", () => {
    models = [
      { modelId: "anthropic/claude-opus-4-1-20250805-extended", reasoning: null },
    ];
    const { container } = mountDocked();
    const label = container.querySelector(
      "[data-vex-model-label]",
    ) as HTMLElement;
    expect(label.className).toContain("truncate");
    expect(label.className).toContain("min-w-0");
    // The model's name is a sans word inside the one options frame - no
    // glyph beside it (the glyph is the model cell's), so the label is the
    // only thing that concedes.
    expect(label.className).toContain("vex-composer-options__model");
    expect(label.className).toContain("font-sans");
    expect(label.className).not.toContain("font-mono");
    expect(label.closest('[data-vex-area="composer-options"]')?.className).toContain(
      "vex-composer-options",
    );
    expect(label.querySelector("svg")).toBeNull();
    expect(container.querySelector('[data-testid="model-brand-icon"]')).toBeNull();
  });

  it("the model cell reads the name over \"Reasoning: High\", the effort key after the words", () => {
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
    const frame = container.querySelector(
      '[data-vex-area="composer-options"]',
    ) as HTMLElement;
    expect(frame).not.toBeNull();
    expect(frame.textContent).toContain("claude-sonnet-4");
    expect(frame.textContent).not.toContain("·");
    const effort = frame.querySelector('[role="combobox"][aria-label="Reasoning effort"]');
    expect(effort).not.toBeNull();
    // "Reasoning:" stands before the effort key, under the name (D2,
    // section 6.5); the words are a picture, the key keeps its own name.
    const line = frame.querySelector(".vex-composer-options__reasoning");
    expect(line?.querySelector(".vex-composer-options__prefix")?.textContent).toBe("Reasoning:");
    expect(line?.querySelector(".vex-composer-options__prefix")?.getAttribute("aria-hidden")).toBe("true");
    expect(line?.contains(effort)).toBe(true);
    expect(frame.querySelector("[data-vex-model-label]")?.compareDocumentPosition(line as Node)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    // In the bottom row's model cell, beside the model key, not the strip.
    const cell = frame.closest('[data-vex-area="composer-model-group"]');
    expect(cell?.closest('[data-vex-area="composer-row"]')).not.toBeNull();
    expect(cell?.querySelector(".vex-composer-model")).not.toBeNull();
    expect(frame.closest('[data-vex-area="composer-strip"]')).toBeNull();
  });

  it("the chip shows the bare model name; the full routed id stays the accessible name", () => {
    // Display-only trim (owner QA round 3 follow-up): `deepseek/deepseek-v4-pro`
    // reads as `deepseek-v4-pro` on the chip, the way the field draws it. The
    // FULL id must survive everywhere the identity matters: here, the
    // aria-label.
    models = [{ modelId: "deepseek/deepseek-v4-pro", reasoning: null }];
    const { container } = mountDocked();
    const label = container.querySelector(
      "[data-vex-model-label]",
    ) as HTMLElement;
    expect(label.textContent).toBe("deepseek-v4-pro");
    const chip = container.querySelector(
      '[data-vex-area="composer-model-chip"]',
    ) as HTMLElement;
    expect(chip.getAttribute("aria-label")).toContain(
      "deepseek/deepseek-v4-pro",
    );
  });

  it("in an agent session the model key opens the model menu; its footer opens Settings, Inference", async () => {
    const { useUiStore } = await import("../../../../stores/uiStore.js");
    models = [{ modelId: "openai/gpt-6-luna", reasoning: null }];
    const { container } = mountDocked();
    const chip = container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement;
    expect(chip.getAttribute("aria-label")).toBe("Model: openai/gpt-6-luna. Opens the model menu.");
    fireEvent.click(chip);
    expect(container.querySelector('[data-vex-area="composer-model-menu"]')).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Default model and key in Settings" }));
    expect(useUiStore.getState().shellRoute).toEqual({
      kind: "settings",
      origin: null,
      section: "inference",
      inferenceProvider: null,
    });
    useUiStore.setState({ shellRoute: { kind: "none" } });
  });

  it("the model cell wears the vx disc when Vex Inference serves the model, and says so", () => {
    models = [{ modelId: "openai/gpt-6-luna", reasoning: null, providerId: "vexcloud" }];
    const { container } = mountDocked();
    const chip = container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement;
    // The key is the row's model cell (docs/design/H3-DESKTOP.md section 1.8).
    expect(chip.className).toContain("vex-composer-model");
    expect(chip.closest('[data-vex-area="composer-row"]')).not.toBeNull();
    const disc = chip.querySelector('[data-vex-provider-mark="vexcloud"] [data-vex-vx-token] svg');
    expect([disc?.getAttribute("width"), disc?.getAttribute("height")]).toEqual(["20", "20"]);
    expect(disc?.getAttribute("aria-hidden")).toBe("true");
    // The glyph is the cell's one child; the words carry the model and the
    // provider, and the name reads in the options over the row.
    expect(chip.children).toHaveLength(1);
    expect(chip.firstElementChild?.getAttribute("data-vex-provider-mark")).toBe("vexcloud");
    expect(chip.getAttribute("aria-label")).toBe(
      "Model: openai/gpt-6-luna on Vex Inference. Opens the model menu.",
    );
    expect(chip.querySelector("[data-vex-model-label]")).toBeNull();
    expect(container.querySelector("[data-vex-model-label]")?.textContent).toBe("gpt-6-luna");
  });

  it("the model key wears OpenRouter's one-ink mark when OpenRouter serves the model", () => {
    models = [{ modelId: "deepseek/deepseek-v4-pro", reasoning: null, providerId: "openrouter" }];
    const { container } = mountDocked();
    const chip = container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement;
    const mark = chip.querySelector('[data-vex-provider-mark="openrouter"] svg[data-vex-brand-mark="openrouter"]');
    expect(mark?.getAttribute("fill")).toBe("currentColor");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(chip.querySelector('[data-vex-provider-mark="vexcloud"]')).toBeNull();
    expect(chip.getAttribute("aria-label")).toBe(
      "Model: deepseek/deepseek-v4-pro on OpenRouter. Opens the model menu.",
    );
  });

  it("an unknown provider draws the line model glyph and claims no provider", () => {
    models = [{ modelId: "openai/gpt-6-luna", reasoning: null, providerId: "somewhere-else" }];
    const { container } = mountDocked();
    const chip = container.querySelector('[data-vex-area="composer-model-chip"]') as HTMLElement;
    expect(chip.querySelector("[data-vex-provider-mark]")).toBeNull();
    expect(chip.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(chip.getAttribute("aria-label")).toBe("Model: openai/gpt-6-luna. Opens the model menu.");
  });

  it("F06: a model picked in the menu shows at once and rides the next send", async () => {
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
    expect(container.querySelector("[data-vex-model-label]")?.textContent).toBe("claude-sonnet-4.5");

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

  it("an unrouted model id passes through the display trim untouched", () => {
    // Only the FIRST provider segment is cut; a bare id has nothing to cut,
    // and a variant suffix after the model name must survive.
    models = [{ modelId: "vex-local-model", reasoning: null }];
    const { container } = mountDocked();
    expect(
      container.querySelector("[data-vex-model-label]")?.textContent,
    ).toBe("vex-local-model");
  });

  it("the reasoning placeholder carries no width FLOOR that the row cannot reclaim", () => {
    const { container } = mountDocked();
    const placeholder = container.querySelector(
      "[data-vex-reasoning-placeholder]",
    ) as HTMLElement;
    // A preferred width inside the options frame, not a min-width the row
    // must honour.
    expect(placeholder.className).toContain("w-16");
    expect(placeholder.className).toContain("min-w-0");
    expect(placeholder.className).not.toMatch(/min-w-\[|min-w-16/);
    expect(placeholder.className).not.toContain("shrink-0");
    // No "Reasoning:" before a value nobody has read yet.
    expect(
      container.querySelector('[data-vex-area="composer-options"]')?.textContent,
    ).not.toContain("Reasoning:");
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
