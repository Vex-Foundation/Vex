/**
 * Composer reasoning-effort selector (S6/D4+D5, E2 source swap) — the quiet
 * Grok-slot control in the pill's right cluster, replacing the retired
 * REASON cycle chip. Real SessionComposer, lib/api hooks mocked (same
 * isolated harness as composer-console). Pins the full W2 contract:
 *   - capability source is the GLOBAL `useAvailableModels` query (E2), not a
 *     per-session query — welcome and an in-session composer share ONE
 *     mocked source here, matching production;
 *   - mount gate: `ModelOptionDto.reasoning !== null` AND an agent-stage
 *     session (mission sessions NEVER see it);
 *   - options = the normalized `supportedEfforts` VERBATIM (DTO order),
 *     "none" labelled "Off"; a mandatory set (no "none") shows no Off;
 *   - preselect = the shared tested `selectDefaultReasoningEffort` (never
 *     re-derived in the component);
 *   - D5 submit: capability non-null → the turn ALWAYS carries the
 *     effective selection (untouched → the computed default; explicit Off
 *     → "none" verbatim); capability null → the field is OMITTED entirely,
 *     even over a stale store value;
 *   - Retry resends the exact effort that rode the failed submit, even if
 *     the selector moved since.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { SessionListItem } from "@shared/schemas/sessions.js";
import type { ModelsListAvailableResult } from "@shared/schemas/models.js";
import type { ReasoningCapability } from "@shared/schemas/reasoning.js";
import type { Result } from "@shared/ipc/result.js";
import { useUiStore } from "../../../../stores/uiStore.js";

// Brand-icon lib mocked per sibling suites — keeps this suite immune to
// transitive TokenIcon/ModelBrandIcon imports reaching "@thesvg/react".
// Every brand mark stubs to null, whatever its name: the marks are
// presentation-only here, and a hand-listed mock breaks the whole suite
// file each time a component references a new mark.
vi.mock("@thesvg/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@thesvg/react")>();
  return Object.fromEntries(Object.keys(actual).map((name) => [name, () => null]));
});

const mockSubmitChat = {
  isPending: false,
  mutateAsync: vi.fn(),
  stop: vi.fn(),
};
vi.mock("../../../../lib/api/chat.js", () => ({
  useSubmitChat: () => mockSubmitChat,
  // Session-filtered pending: the resident composer reads this, not the
  // hook-wide `isPending`. The fixture drives one session, so the two
  // answers coincide here.
  useIsChatSubmitting: () => mockSubmitChat.isPending,
}));
vi.mock("../../../../lib/api/messages.js", () => ({
  useTranscriptInfinite: () => ({ data: undefined, isSuccess: false }),
  flattenTranscriptPages: () => [],
}));
vi.mock("../../../../lib/api/runtime.js", () => ({
  useRuntimeState: () => ({ data: { ok: true, data: { status: null } } }),
  useRequestStop: () => ({ mutateAsync: async () => undefined }),
}));

const mockUseAvailableModels = vi.fn();
vi.mock("../../../../lib/api/models.js", () => ({
  useAvailableModels: (...a: unknown[]) => mockUseAvailableModels(...a),
  // The open panel reads every source's list and the providers with no key.
  useAvailableModelsFor: (sources: readonly unknown[]) => sources.map((source) => mockUseAvailableModels(source)),
  useSetupModels: () => ({ data: undefined }),
}));

// Capsule seats (F3): the plan/export/context queries and their heavy leaf
// surfaces are out of scope for the reasoning contract - stub them so the
// composer mounts without a QueryClient.
// The question card reads the session's questions; none waits in these tests.
vi.mock("../../../../lib/api/ask-user.js", () => ({
  useSessionQuestions: () => ({ data: undefined }),
  pendingQuestionOf: () => null,
}));
vi.mock("../../../../lib/api/usage.js", () => ({
  useContextWindow: () => ({ data: undefined }),
}));
// The model picker reads the own keys while its panel is open on an own-key model.
vi.mock("../../../../lib/api/own-keys.js", () => ({
  useOwnKeys: () => ({ data: undefined }),
}));
vi.mock("../../../../lib/api/sessions.js", () => ({
  useSessionModel: () => ({ data: undefined }),
  useSessionPlan: () => ({ data: { ok: true, data: null } }),
  useExportSessionMarkdown: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("../../PlanDisplayModal.js", () => ({
  PlanDisplayModal: () => null,
}));
vi.mock("../../SessionExportDialog.js", () => ({
  SessionExportDialog: () => null,
}));

const { SessionComposer } = await import("../../SessionComposer.js");

const SESSION = "00000000-0000-4000-8000-00000000cc01";

function agentRow(over: Partial<SessionListItem> = {}): SessionListItem {
  return {
    id: SESSION,
    mode: "agent",
    permission: "restricted",
    title: "Reasoning selector",
    initialGoal: null,
    startedAt: new Date().toISOString(),
    endedAt: null,
    missionStatus: null,
    pinnedAt: null,
    ...over,
  };
}

/** Normalized capability fixture — mirrors `normalizeReasoningCapability`
 * output shapes (final set already includes/excludes "none"). */
function capability(over: Partial<ReasoningCapability> = {}): ReasoningCapability {
  return {
    supportedEfforts: ["low", "medium", "high", "none"],
    defaultEffort: null,
    defaultEnabled: null,
    mandatory: false,
    ...over,
  };
}

function modelsState(
  reasoning: ReasoningCapability | null,
): { data: Result<ModelsListAvailableResult> } {
  const result: ModelsListAvailableResult = {
    source: "global_default",
    fetchedAt: null,
    models: [
      {
        providerId: "openrouter",
        modelId: "anthropic/claude-sonnet-4",
        displayName: "anthropic/claude-sonnet-4",
        brand: "openrouter",
        contextLength: null,
        pricingInputPerMillion: null,
        pricingOutputPerMillion: null,
        reasoning,
        isDefault: true,
      },
    ],
  };
  return { data: { ok: true, data: result } };
}

/**
 * The levels now live in the model picker's panel (docs/design/H3-DESKTOP.md
 * section 1.8): opens the panel through the model key when the composer
 * offers one; a mission session's key opens Settings instead, so nothing
 * opens there.
 */
function ensureOpen(): void {
  if (document.querySelector('[data-vex-area="composer-model-menu"]') !== null) return;
  const key = document.querySelector<HTMLButtonElement>('[data-vex-area="composer-model-chip"]');
  if (key === null || key.disabled || key.getAttribute("aria-haspopup") !== "listbox") return;
  fireEvent.click(key);
}

function levelGroup(): HTMLElement | null {
  ensureOpen();
  return screen.queryByRole("radiogroup", { name: /^Reasoning for / });
}

/** The checked level, or null when the composer offers no levels. */
function selector(): HTMLElement | null {
  return levelGroup()?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ?? null;
}

function openSelector(): HTMLElement {
  const group = levelGroup();
  if (group === null) throw new Error("no level block");
  return group;
}

/** The levels' words in order, without the default's tag. */
function levelWords(): string[] {
  return within(openSelector())
    .getAllByRole("radio")
    .map((radio) => (radio.textContent ?? "").replace(/ Default$/, ""));
}

function pick(label: string): void {
  fireEvent.click(within(openSelector()).getByRole("radio", { name: new RegExp(`^${label}( Default)?$`) }));
}

async function submitText(text: string): Promise<void> {
  fireEvent.change(screen.getByLabelText("Ask Vex"), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(mockSubmitChat.mutateAsync).toHaveBeenCalled());
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSubmitChat.isPending = false;
  mockSubmitChat.mutateAsync.mockResolvedValue({
    ok: true,
    data: {
      text: "ok",
      toolCallsMade: 0,
      pendingApprovals: [],
      stopReason: null,
      missionStatus: null,
      treatedAsInitialGoal: false,
    },
  });
  mockUseAvailableModels.mockReturnValue(modelsState(capability()));
  useUiStore.setState({
    createSessionInitialTurn: null,
    reasoningEffortBySession: {},
  });
});

describe("SessionComposer reasoning selector - mount gate", () => {
  it("mounts for an agent session whose model reports a capability", () => {
    render(<SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />);
    // Preselect (no upstream default, "medium" in set) → Medium.
    expect(selector()?.textContent).toContain("Medium");
  });

  it("stays hidden for a MISSION session even when the model has a capability, and the submit omits the field", async () => {
    render(
      <SessionComposer
        activeSession={agentRow({ mode: "mission" })}
        activeSessionId={SESSION}
      />,
    );
    expect(selector()).toBeNull();
    // Mission ingress ignores per-turn options (plan D4 v1 scope) — the
    // composer must not ride a choice the engine would silently drop.
    await submitText("mission goal");
    const input = mockSubmitChat.mutateAsync.mock.calls[0]![0] as object;
    expect("reasoningEffort" in input).toBe(false);
  });

  it("stays hidden when reasoning is null, and while the query is unresolved the model cell stands empty", () => {
    // Resolved, but the model has no reasoning capability.
    mockUseAvailableModels.mockReturnValue(modelsState(null));
    const first = render(
      <SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />,
    );
    expect(selector()).toBeNull();
    first.unmount();

    // Unresolved query (loading/error), no data at all: no model to pick
    // and no levels; the model cell keeps its box (section 1.8).
    mockUseAvailableModels.mockReturnValue({ data: undefined });
    const { container } = render(
      <SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />,
    );
    expect(selector()).toBeNull();
    expect(container.querySelector('[data-vex-area="composer-model-cell"]')).not.toBeNull();
  });

  it("welcome stage counts as agent: shows the selector with the DEFAULT selection when capability data exists", () => {
    // E2: welcome sources capability from the SAME global query as an
    // in-session composer (already mocked resolved in beforeEach) — the
    // gate itself treats no-session as agent-stage.
    render(<SessionComposer activeSession={null} activeSessionId={null} />);
    expect(selector()?.textContent).toContain("Medium");
  });

  it("stays hidden for a selected but UNRESOLVED session even when the model capability has already resolved (blocker 2)", () => {
    // `SessionPanel` represents a loading/errored session detail as
    // `activeSession = null` while `activeSessionId` stays set. The model
    // capability query is keyed on `sessionId` alone, so it can resolve
    // BEFORE the session detail does — for an existing MISSION session,
    // that used to flash the selector on (and forward a value main/ingress
    // silently drops) until the detail query caught up. A selected-but-
    // unresolved session must never be treated as agent-stage.
    render(<SessionComposer activeSession={null} activeSessionId={SESSION} />);
    expect(selector()).toBeNull();
  });
});

describe("SessionComposer reasoning selector - options", () => {
  it("lists supportedEfforts VERBATIM in DTO order with none labelled Off", () => {
    mockUseAvailableModels.mockReturnValue(
      modelsState(
        capability({ supportedEfforts: ["high", "medium", "low", "none"] }),
      ),
    );
    render(<SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />);
    expect(levelWords()).toEqual(["High", "Medium", "Low", "Off"]);
  });

  it("shows no Off for a mandatory capability (final set has no none)", () => {
    mockUseAvailableModels.mockReturnValue(
      modelsState(
        capability({ supportedEfforts: ["max", "high"], mandatory: true }),
      ),
    );
    render(<SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />);
    expect(levelWords()).toEqual(["Max", "High"]);
    expect(within(openSelector()).queryByRole("radio", { name: /^Off/ })).toBeNull();
  });
});

describe("SessionComposer reasoning selector - preselect (selectDefaultReasoningEffort)", () => {
  it("preselects the upstream defaultEffort when it is in the final set", () => {
    mockUseAvailableModels.mockReturnValue(
      modelsState(capability({ defaultEffort: "high" })),
    );
    render(<SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />);
    expect(selector()?.textContent).toContain("High");
  });

  it("preselects Off when defaultEnabled is false on a non-mandatory model", () => {
    mockUseAvailableModels.mockReturnValue(
      modelsState(capability({ defaultEnabled: false })),
    );
    render(<SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />);
    expect(selector()?.textContent).toContain("Off");
  });

  it("preselects the only positive effort for a mandatory single-level model", () => {
    mockUseAvailableModels.mockReturnValue(
      modelsState(
        capability({ supportedEfforts: ["high"], mandatory: true }),
      ),
    );
    render(<SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />);
    expect(selector()?.textContent).toContain("High");
  });
});

describe("SessionComposer reasoning selector - D5 submit contract", () => {
  it("a pick updates the per-session store and rides the next submit", async () => {
    render(<SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />);
    pick("Low");
    expect(useUiStore.getState().reasoningEffortBySession[SESSION]).toBe("low");
    expect(selector()?.textContent).toContain("Low");
    await submitText("Deep dive on the TAO thesis");
    expect(mockSubmitChat.mutateAsync).toHaveBeenCalledWith({
      sessionId: SESSION,
      message: "Deep dive on the TAO thesis",
      reasoningEffort: "low",
    });
  });

  it("an UNTOUCHED selector still carries the computed dynamic default", async () => {
    mockUseAvailableModels.mockReturnValue(
      modelsState(capability({ defaultEffort: "high" })),
    );
    render(<SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />);
    await submitText("untouched default");
    expect(mockSubmitChat.mutateAsync).toHaveBeenCalledWith({
      sessionId: SESSION,
      message: "untouched default",
      reasoningEffort: "high",
    });
  });

  it("an explicit Off pick submits none verbatim", async () => {
    render(<SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />);
    pick("Off");
    await submitText("no reasoning please");
    expect(mockSubmitChat.mutateAsync).toHaveBeenCalledWith({
      sessionId: SESSION,
      message: "no reasoning please",
      reasoningEffort: "none",
    });
  });

  it("a stored pick no longer in the model's final set falls back to the preselect", async () => {
    mockUseAvailableModels.mockReturnValue(
      modelsState(
        capability({ supportedEfforts: ["high", "none"], defaultEffort: "high" }),
      ),
    );
    // Stale pick from a previous model whose set included "low".
    useUiStore.setState({ reasoningEffortBySession: { [SESSION]: "low" } });
    render(<SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />);
    expect(selector()?.textContent).toContain("High");
    await submitText("validated at read");
    expect(mockSubmitChat.mutateAsync).toHaveBeenCalledWith({
      sessionId: SESSION,
      message: "validated at read",
      reasoningEffort: "high",
    });
  });

  it("OMITS reasoningEffort entirely when reasoning is null - even over a stale store value", async () => {
    mockUseAvailableModels.mockReturnValue(modelsState(null));
    useUiStore.setState({ reasoningEffortBySession: { [SESSION]: "high" } });
    render(<SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />);
    await submitText("hello");
    expect(mockSubmitChat.mutateAsync).toHaveBeenCalledWith({
      sessionId: SESSION,
      message: "hello",
    });
    const input = mockSubmitChat.mutateAsync.mock.calls[0]![0] as object;
    expect("reasoningEffort" in input).toBe(false);
  });
});

describe("SessionComposer reasoning selector - retry preserves the ridden effort", () => {
  it("Retry resends the exact value that rode the failed submit, even after the selector changes", async () => {
    mockSubmitChat.mutateAsync.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "provider.unavailable",
        domain: "chat",
        message: "No inference provider is available.",
        retryable: true,
        userActionable: true,
        redacted: true,
        correlationId: "c",
      },
    });
    render(<SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />);

    // First submit rides the untouched default ("medium").
    await submitText("do the thing");
    expect(mockSubmitChat.mutateAsync).toHaveBeenCalledWith({
      sessionId: SESSION,
      message: "do the thing",
      reasoningEffort: "medium",
    });
    const retry = await screen.findByRole("button", {
      name: "Retry sending the message",
    });

    // Move the selector to High AFTER the failure — the retry must ignore it.
    pick("High");
    expect(selector()?.textContent).toContain("High");

    fireEvent.click(retry);
    await waitFor(() =>
      expect(mockSubmitChat.mutateAsync).toHaveBeenCalledTimes(2),
    );
    expect(mockSubmitChat.mutateAsync).toHaveBeenLastCalledWith({
      sessionId: SESSION,
      message: "do the thing",
      reasoningEffort: "medium",
    });
  });
});

describe("SessionComposer reasoning selector - a11y (the picker's level block)", () => {
  it("the model key toggles aria-expanded; the levels are a named radio group with the effective level checked", () => {
    render(<SessionComposer activeSession={agentRow()} activeSessionId={SESSION} />);
    const key = screen.getByRole("button", { name: /^Model: anthropic\/claude-sonnet-4/ });
    expect(key.getAttribute("aria-haspopup")).toBe("listbox");
    expect(key.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(key);
    expect(key.getAttribute("aria-expanded")).toBe("true");
    const group = screen.getByRole("radiogroup", { name: "Reasoning for anthropic/claude-sonnet-4" });
    // Effective selection ("Medium", the preselect and so the default) is checked.
    expect(within(group).getByRole("radio", { name: "Medium Default" }).getAttribute("aria-checked")).toBe("true");
    expect(within(group).getByRole("radio", { name: "Off" }).getAttribute("aria-checked")).toBe("false");
  });
});
