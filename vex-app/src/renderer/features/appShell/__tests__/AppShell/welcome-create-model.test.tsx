/**
 * The welcome picks a model (H3-DESKTOP.md section 1.8): the pick is held in
 * the renderer until the Send, rides the create (main checks it before the
 * chat is written, `sessions.create`), and the new chat's first turn carries
 * it through `chat.submit`. A refused pick is said in main's own words and
 * nothing is created or sent. A mission created from the welcome never takes
 * it. On an OpenRouter default key, as the owner tested it.
 */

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
import type { ModelsListAvailableResult, SessionModelPick } from "@shared/schemas/models.js";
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
// The composer reads the models list on the welcome and in a chat alike.
const modelsListAvailableMock = vi.fn<
  () => Promise<Result<ModelsListAvailableResult>>
>();

/** An OpenRouter default key's list, as main answers it: the default first, then OpenAI's models. */
function openRouterList(): Result<ModelsListAvailableResult> {
  const row = (modelId: string, isDefault: boolean) => ({
    providerId: "openrouter",
    modelId,
    displayName: modelId,
    brand: modelId.slice(0, modelId.indexOf("/")),
    contextLength: 1_000_000,
    pricingInputPerMillion: "1",
    pricingOutputPerMillion: "5",
    reasoning: null,
    isDefault,
  });
  return {
    ok: true,
    data: {
      source: "catalog",
      fetchedAt: null,
      models: [row("deepseek/deepseek-v4.1-flash", true), row("openai/gpt-6.3-astra", false), row("openai/gpt-6.2-sol", false)],
    },
  };
}

beforeAll(() => {
  // jsdom does not implement ResizeObserver, which SessionsList uses for
  // fit-to-height; a still stub stands in.
  if (typeof globalThis.ResizeObserver === "undefined") {
    class ResizeObserverPolyfill {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: ResizeObserverPolyfill });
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
  // An OpenRouter default key's list, as the owner tested it.
  modelsListAvailableMock.mockResolvedValue(openRouterList());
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
    // Every test's create answers the same id, so no pick may outlive its test.
    reasoningEffortBySession: {},
    modelPickBySession: {},
    welcomeModelPick: null,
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

const NEW_SESSION_ID = "a6bf4f85-e645-4df7-9bc5-70ec2eb0bd51";
const PICK: SessionModelPick = { provider: "openrouter", modelId: "openai/gpt-6.3-astra" };

/** Opens the welcome's picker and presses a row. */
async function pickOnWelcome(modelId: string): Promise<void> {
  const key = await screen.findByRole("button", { name: /Opens the model menu\.$/ }, { timeout: 5000 });
  fireEvent.click(key);
  const row = await waitFor(() => {
    const found = document.querySelector<HTMLElement>(`[data-vex-model-option="${modelId}"]`);
    if (found === null) throw new Error("row not drawn yet");
    return found;
  });
  expect(row.getAttribute("aria-disabled")).toBeNull();
  fireEvent.click(row);
}

async function sendFromWelcome(message: string): Promise<void> {
  const draft = (await screen.findByLabelText("Ask Vex")) as HTMLTextAreaElement;
  fireEvent.change(draft, { target: { value: message } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await screen.findByRole("heading", { name: "New session" });
}

describe("the welcome's model pick", () => {
  it("is held until the Send, rides the create and the new chat's first turn, and the key shows it", async () => {
    useUiStore.setState({ activeSessionId: null });
    renderShell();
    await pickOnWelcome("openai/gpt-6.3-astra");
    expect(useUiStore.getState().welcomeModelPick).toEqual(PICK);
    expect(document.querySelector("[data-vex-model-id]")?.textContent).toBe("gpt-6.3-astra");
    // Nothing is sent or written by a pick.
    expect(sessionsCreateMock).not.toHaveBeenCalled();
    expect(chatSubmitMock).not.toHaveBeenCalled();
    // No line holds the welcome back any more.
    expect(document.body.textContent).not.toContain("Pick another model once the chat has started.");

    await sendFromWelcome("research TAO liquidity");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(sessionsCreateMock).toHaveBeenCalled());
    expect(sessionsCreateMock.mock.calls[0]?.[0]).toMatchObject({ mode: "agent", model: PICK });
    await waitFor(() =>
      expect(chatSubmitMock).toHaveBeenCalledWith({
        sessionId: NEW_SESSION_ID,
        message: "research TAO liquidity",
        model: PICK,
      }),
    );
    // The new chat took it: the next welcome starts on the default.
    expect(useUiStore.getState().welcomeModelPick).toBeNull();
  });

  it("a pick main refuses at the create is said in main's words, and nothing is created or sent", async () => {
    useUiStore.setState({ activeSessionId: null });
    sessionsCreateMock.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "validation.invalid_input",
        domain: "chat",
        message: "OpenRouter does not offer openai/gpt-6.3-astra. Pick another model, then send.",
        retryable: false,
        userActionable: true,
        redacted: true,
        correlationId: "c-1",
      },
    });
    renderShell();
    await pickOnWelcome("openai/gpt-6.3-astra");
    await sendFromWelcome("research TAO liquidity");
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await screen.findAllByText("OpenRouter does not offer openai/gpt-6.3-astra. Pick another model, then send.");
    expect(chatSubmitMock).not.toHaveBeenCalled();
    expect(useUiStore.getState().activeSessionId).toBeNull();
    // The pick stays the welcome's, to change and send again.
    expect(useUiStore.getState().welcomeModelPick).toEqual(PICK);
  });

  it("a mission started from the welcome ignores the pick: missions keep their accepted model", async () => {
    useUiStore.setState({ activeSessionId: null });
    renderShell();
    await pickOnWelcome("openai/gpt-6.3-astra");
    await sendFromWelcome("grow my ETH");
    fireEvent.click(screen.getByRole("radio", { name: /Mission/i }));
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(sessionsCreateMock).toHaveBeenCalled());
    const created = sessionsCreateMock.mock.calls[0]?.[0];
    expect(created?.mode).toBe("mission");
    expect(created !== undefined && "model" in created).toBe(false);
    await waitFor(() => expect(chatSubmitMock).toHaveBeenCalled());
    const turn = chatSubmitMock.mock.calls[0]?.[0];
    expect(turn !== undefined && "model" in turn).toBe(false);
    expect(useUiStore.getState().modelPickBySession[NEW_SESSION_ID]).toBeUndefined();
  });

  it("picking the default again drops the welcome's pick", async () => {
    useUiStore.setState({ activeSessionId: null });
    renderShell();
    await pickOnWelcome("openai/gpt-6.3-astra");
    // The pick closed the panel; the default is picked from it reopened.
    await pickOnWelcome("deepseek/deepseek-v4.1-flash");
    expect(useUiStore.getState().welcomeModelPick).toBeNull();
  });

  it("a pick on the welcome closes the model panel", async () => {
    useUiStore.setState({ activeSessionId: null });
    renderShell();
    await pickOnWelcome("openai/gpt-6.3-astra");
    expect(document.querySelector('[data-vex-model-option="openai/gpt-6.3-astra"]')).toBeNull();
    expect(useUiStore.getState().welcomeModelPick).not.toBeNull();
  });
});
