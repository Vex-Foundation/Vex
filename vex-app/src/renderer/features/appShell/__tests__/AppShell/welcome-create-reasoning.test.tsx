import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeEngineBridgeStub } from "../../../../test/engine-bridge-stub.js";
import { spendLimitsSettingsStub } from "../../../../test/spend-limits-stub.js";
import type { Result } from "@shared/ipc/result.js";
import type {
  ChatSubmitInput,
  ChatSubmitResult,
} from "@shared/schemas/chat.js";
import type { AbortableInvocation } from "@shared/types/bridge/common.js";
import type {
  SessionCreateInput,
  SessionDeleteResult,
  SessionListItem,
} from "@shared/schemas/sessions.js";
import type { ModelsListAvailableResult } from "@shared/schemas/models.js";
import type { ReasoningCapability } from "@shared/schemas/reasoning.js";
import type { HealthReport } from "@shared/schemas/system.js";
import { sessionKeys } from "../../../../lib/api/sessions.js";
import { useUiStore } from "../../../../stores/uiStore.js";
import {
  createShellRenderers,
  makeAgentRow,
  makeHealthReport,
  localIsoDaysAgo,
} from "./_appshell-render.js";

// Phase 2b: the Settings ShellScreen hosts the wizard step forms, whose
// module graph (icons, RHF, brand marks) is far beyond this suite's
// partial mocks. The screen has its own suite; a stub keeps THIS suite's
// AppShell import light.
// The model picker reads the own keys while its panel is open on an own-key model.
vi.mock("../../../../lib/api/own-keys.js", () => ({
  useOwnKeys: () => ({ data: undefined }),
}));
vi.mock("../../screens/SettingsScreen.js", () => ({
  SettingsScreen: () => null,
}));

vi.mock("../../lighterTrading/LighterCenter.js", () => ({
  LighterCenter: () => null,
}));

// Every brand mark stubs to null, whatever its name: the marks are
// presentation-only here, and a hand-listed mock breaks the whole suite
// file each time a component references a new mark.
vi.mock("@thesvg/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@thesvg/react")>();
  return Object.fromEntries(Object.keys(actual).map((name) => [name, () => null]));
});

// Stage 4: the always-mounted BookPanel renders SessionRuntimeBar (in the
// RUNTIME & COST block) → ModelBrandIcon, which statically imports ~20 brand
// icons from "@thesvg/react". Mock the component so this suite's partial
// @thesvg mock (AppShell.tsx's own icons) stays sufficient and the runtime
// bar's model-name path is isolated from the icon lib.
vi.mock("../../../wizard/steps/provider/ModelBrandIcon.js", () => ({
  ModelBrandIcon: () => null,
}));

const { AppShell } = await import("../../AppShell.js");
const { renderShell } = createShellRenderers(AppShell);

const sessionsListMock = vi.fn<() => Promise<Result<readonly SessionListItem[]>>>();
const sessionsGetMock = vi.fn<
  (input: { readonly id: string }) => Promise<Result<SessionListItem | null>>
>();
const sessionsCreateMock = vi.fn<
  (input: SessionCreateInput) => Promise<Result<SessionListItem>>
>();
const sessionsSetPinnedMock = vi.fn<
  (input: { readonly id: string; readonly pinned: boolean }) => Promise<Result<SessionListItem | null>>
>();
const sessionsDeleteMock = vi.fn<
  (input: { readonly id: string }) => Promise<Result<SessionDeleteResult>>
>();
const chatSubmitMock = vi.fn<
  (input: ChatSubmitInput) => AbortableInvocation<ChatSubmitResult>
>();
const healthMock = vi.fn<() => Promise<Result<HealthReport>>>();
const messagesListMock = vi.fn();
const missionGetDraftMock = vi.fn();
const runtimeGetStateMock = vi.fn();
// E1/E2: the composer now sources reasoning capability from the GLOBAL
// models query on BOTH stages (welcome and in-session) instead of the
// per-session query — every test in this file that mounts the shell needs
// this stubbed. Defaults to "unconfigured" (resolved, no capability) so the
// existing welcome→create assertions below (no `reasoningEffort` key) keep
// holding without every test needing to know about capability.
const modelsListAvailableMock = vi.fn<
  () => Promise<Result<ModelsListAvailableResult>>
>();

function reasoningModelsResult(
  reasoning: ReasoningCapability | null,
): Result<ModelsListAvailableResult> {
  return {
    ok: true,
    data: {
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
    },
  };
}

function fullEffortCapability(
  over: Partial<ReasoningCapability> = {},
): ReasoningCapability {
  return {
    supportedEfforts: ["high", "medium", "low", "none"],
    defaultEffort: null,
    defaultEnabled: null,
    mandatory: false,
    ...over,
  };
}

beforeAll(() => {
  // jsdom does not implement ResizeObserver, which SessionsList uses for
  // fit-to-height. The component's effect feature-detects it, so without a
  // stub it just leaves containerHeight at 0 (the planned fallback) — but
  // a stub keeps test failures honest if we ever assert on observed sizes.
  if (typeof globalThis.ResizeObserver === "undefined") {
    class ResizeObserverPolyfill {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver =
      ResizeObserverPolyfill as unknown as typeof ResizeObserver;
  }
});

beforeEach(() => {
  window.localStorage.clear();
  sessionsListMock.mockReset();
  sessionsGetMock.mockReset();
  sessionsCreateMock.mockReset();
  sessionsSetPinnedMock.mockReset();
  sessionsDeleteMock.mockReset();
  chatSubmitMock.mockReset();
  healthMock.mockReset();
  missionGetDraftMock.mockReset();
  runtimeGetStateMock.mockReset();
  modelsListAvailableMock.mockReset();
  // SessionComposer queries mission.getDraft + runtime.getState as soon as a
  // session is active (Send gate moved to activeSessionId). Benign defaults:
  // no draft, no run status (free text allowed).
  missionGetDraftMock.mockResolvedValue({ ok: true, data: null });
  runtimeGetStateMock.mockResolvedValue({ ok: true, data: { status: null } });
  // Default: resolved, no capability — keeps every EXISTING assertion below
  // (first hand-off submit carries no `reasoningEffort`) holding without
  // requiring every test to know about the models query. Tests that pin the
  // capability-driven behavior override this per-test.
  modelsListAvailableMock.mockResolvedValue({
    ok: true,
    data: { source: "unconfigured", models: [], fetchedAt: null },
  });
  useUiStore.setState({
    sidebarOpen: true,
    currentView: "appShell",
    wizardEntryMode: "setup",
    unlockReturnView: "appShell",
    logBuffer: [],
    sessionModeFilter: "all",
    activeSessionId: null,
    shellScreen: "none",
    shellScreenOrigin: null,
    createSessionOpen: false,
    createSessionInitialTurn: null,
    // `NEW_SESSION_ID` is a fixed constant every test's session-create mock
    // returns, so a value left here by an earlier test (e.g. a welcome
    // reasoning pick that rode into the store) would otherwise bleed into
    // the next test's assertions on this same key — mirrors the reset
    // `composer-reasoning-select.test.tsx` already does.
    reasoningEffortBySession: {},
  });
  sessionsListMock.mockResolvedValue({ ok: true, data: [] });
  sessionsGetMock.mockResolvedValue({ ok: true, data: null });
  sessionsCreateMock.mockImplementation(async (input) => {
    const row: SessionListItem = {
      id: "a6bf4f85-e645-4df7-9bc5-70ec2eb0bd51",
      mode: input.mode,
      permission: input.permission,
      title: input.name,
      initialGoal: null,
      startedAt: localIsoDaysAgo(0),
      endedAt: null,
      missionStatus: null,
      pinnedAt: null,
    };
    return { ok: true, data: row };
  });
  sessionsSetPinnedMock.mockImplementation(async ({ id, pinned }) => {
    return {
      ok: true,
      data: {
        id,
        mode: "agent",
        permission: "restricted",
        title: "Pinned row",
        initialGoal: null,
        startedAt: localIsoDaysAgo(0),
        endedAt: null,
        missionStatus: null,
        pinnedAt: pinned ? new Date().toISOString() : null,
      },
    };
  });
  sessionsDeleteMock.mockResolvedValue({ ok: true, data: { outcome: "removed" } });
  chatSubmitMock.mockReturnValue({
    promise: Promise.resolve({
      ok: true,
      data: {
        text: "Message sent.",
        toolCallsMade: 0,
        pendingApprovals: [],
        stopReason: null,
        missionStatus: null,
        treatedAsInitialGoal: false,
      },
    }),
    cancel: vi.fn(),
  });
  healthMock.mockResolvedValue({ ok: true, data: makeHealthReport("ok") });
  messagesListMock.mockResolvedValue({
    ok: true,
    data: { items: [], nextCursor: null, hasMore: false },
  });
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: {
      sessions: {
        list: sessionsListMock,
        get: sessionsGetMock,
        create: sessionsCreateMock,
        setPinned: sessionsSetPinnedMock,
        delete: sessionsDeleteMock,
      },
      chat: {
        submit: chatSubmitMock,
      },
      mission: {
        getDraft: missionGetDraftMock,
      },
      runtime: {
        getState: runtimeGetStateMock,
      },
      models: {
        listAvailable: modelsListAvailableMock,
      },
      system: {
        health: healthMock,
      },
      // Stage 8-2b: a selected-session SessionPanel mounts SessionTranscript,
      // which pages through window.vex.messages.list. Default = empty page.
      messages: {
        list: messagesListMock,
      },
      // Agent integration puzzle 2/09 + F5: SessionPanel mounts the engine
      // live-sync hooks, which subscribe to the engine bridge. The shared stub
      // supplies the FULL bridge surface, so adding a subscriber does not
      // break every AppShell test at once.
      engine: makeEngineBridgeStub(),
      // The header's PAUSE ALL cell reads the spending limits.
      settings: spendLimitsSettingsStub(),
      // T1: the sidebar mounts VexTokenCardCompact → useVexMarket reads
      // getVexSnapshot + subscribes onVexUpdate. Stubs keep the widget in its
      // loading state without a live market feed.
      market: {
        getVexSnapshot: () => Promise.resolve({ ok: true, data: null }),
        onVexUpdate: () => () => {},
      },
    },
  });
});

/** The welcome's level block, in the model picker's panel (H3-DESKTOP.md section 1.8). */
async function findLevels(): Promise<HTMLElement> {
  const key = await screen.findByRole(
    "button",
    { name: /Reasoning: .*Opens the model menu\.$/ },
    { timeout: 5000 },
  );
  if (key.getAttribute("aria-expanded") !== "true") fireEvent.click(key);
  return screen.getByRole("radiogroup", { name: /^Reasoning for / });
}

function checkedLevel(group: HTMLElement): string {
  return group.querySelector('[role="radio"][aria-checked="true"]')?.textContent ?? "";
}

function pickLevel(group: HTMLElement, label: string): void {
  fireEvent.click(within(group).getByRole("radio", { name: new RegExp(`^${label}( Default)?$`) }));
}

describe("AppShell", () => {
  // Fixed constant every test's session-create mock returns below.
  const NEW_SESSION_ID = "a6bf4f85-e645-4df7-9bc5-70ec2eb0bd51";

  it("welcome: the reasoning selector renders from the global models query and a NON-DEFAULT pick rides the first submit verbatim", async () => {
    sessionsListMock.mockResolvedValueOnce({ ok: true, data: [] });
    useUiStore.setState({ activeSessionId: null });
    modelsListAvailableMock.mockResolvedValue(
      reasoningModelsResult(fullEffortCapability()),
    );
    renderShell();

    // Preselect with no upstream default → "medium" (selectDefaultReasoningEffort).
    const levels = await findLevels();
    expect(checkedLevel(levels)).toContain("Medium");

    // Pick something OTHER than the default so a passing test can only mean
    // the EXACT pick rode, never a recomputed default.
    pickLevel(levels, "Low");
    expect(checkedLevel(levels)).toContain("Low");

    const draft = (await screen.findByLabelText("Ask Vex")) as HTMLTextAreaElement;
    fireEvent.change(draft, { target: { value: "research TAO liquidity" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await screen.findByRole("heading", { name: "New session" });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(chatSubmitMock).toHaveBeenCalledWith({
        sessionId: NEW_SESSION_ID,
        message: "research TAO liquidity",
        reasoningEffort: "low",
      }),
    );
    // The new session's own store slot reflects the carried pick too (the
    // hand-off seeds it, same as an in-session pick would).
    expect(useUiStore.getState().reasoningEffortBySession[NEW_SESSION_ID]).toBe(
      "low",
    );
  });

  it("submit-before-resolution: the first hand-off submit omits reasoningEffort and never seeds the store, even once the query resolves afterward", async () => {
    sessionsListMock.mockResolvedValueOnce({ ok: true, data: [] });
    useUiStore.setState({ activeSessionId: null });
    // The selector re-check below happens in the POST-create composer
    // (keyed by the new session id), which only treats the stage as
    // agent when its OWN session detail resolves with `mode: "agent"` —
    // the suite-wide default `sessionsGetMock` (`data: null`) would gate
    // the selector off forever regardless of the models query resolving.
    sessionsGetMock.mockResolvedValue({
      ok: true,
      data: {
        id: NEW_SESSION_ID,
        mode: "agent",
        permission: "restricted",
        title: "research TAO liquidity",
        initialGoal: null,
        startedAt: localIsoDaysAgo(0),
        endedAt: null,
        missionStatus: null,
        pinnedAt: null,
      },
    });
    let resolveModels!: (value: Result<ModelsListAvailableResult>) => void;
    modelsListAvailableMock.mockReturnValue(
      new Promise((resolve) => {
        resolveModels = resolve;
      }),
    );
    renderShell();

    // The control slot shows the quiet inert placeholder, never the real
    // selector, while the query is unresolved — and Send is NOT blocked.
    const draft = (await screen.findByLabelText("Ask Vex")) as HTMLTextAreaElement;
    expect(screen.queryByRole("button", { name: /Reasoning: / })).toBeNull();
    const send = screen.getByRole("button", { name: "Send message" });
    fireEvent.change(draft, { target: { value: "research TAO liquidity" } });
    expect((send as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(send);
    await screen.findByRole("heading", { name: "New session" });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() =>
      expect(chatSubmitMock).toHaveBeenCalledWith({
        sessionId: NEW_SESSION_ID,
        message: "research TAO liquidity",
      }),
    );
    const input = chatSubmitMock.mock.calls[0]![0] as object;
    expect("reasoningEffort" in input).toBe(false);
    expect(
      useUiStore.getState().reasoningEffortBySession[NEW_SESSION_ID],
    ).toBeUndefined();

    // Resolve the query only AFTER the turn already went out — the selector
    // appearing later must never retro-alter the already-sent turn (no
    // second submit, no late store seed from a value that was never there
    // to snapshot).
    resolveModels(reasoningModelsResult(fullEffortCapability()));
    await findLevels();
    expect(chatSubmitMock).toHaveBeenCalledTimes(1);
    expect(
      useUiStore.getState().reasoningEffortBySession[NEW_SESSION_ID],
    ).toBeUndefined();
  });

});
