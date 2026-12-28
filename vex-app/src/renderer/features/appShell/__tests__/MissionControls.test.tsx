/**
 * MissionControls - runtime-gated mission control surface (Phase 4b-2).
 * Verifies Start gating, the status-gated toolbar (Continue/Recover/Edit/Stop),
 * dispatch wiring to the mission IPC, the in-flight/pending disable, refusal
 * outcomes (ok:true non-success) surfacing a notice, the review-&-accept bar
 * (ready-unaccepted state, store wiring), and its turn-gated reveal.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeEngineBridgeStub } from "../../../test/engine-bridge-stub.js";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";

import { useSubmitChat } from "../../../lib/api/chat.js";
import { useUiStore } from "../../../stores/uiStore.js";
import { ASK_WHAT_HAPPENED, EDIT_CONTRACT_HINT, MissionControls } from "../MissionControls.js";
import { readDraft, resetDraftsForTest, writeDraft } from "../../../lib/composer-drafts.js";
import { MISSION_SETUP_STALL_PROMPT_MS } from "../MissionSetupProgress.js";
import { resetMissionContractRequests } from "../mission-contract-request.js";
import { CONTINUED_IN_CLOUD_NOTICE, HANDED, MISSION_IN_CLOUD } from "../cloud-mission-copy.js";
import { resetNextStepRiseMemory } from "../MissionControls/MissionNextStepBar.js";
import {
  clearMissionStripCell,
  setMissionStripCell,
} from "../MissionControls/mission-strip-slot.js";

const SESSION = "00000000-0000-4000-8000-0000000000d1";
const MISSION = "mission-1";

function ok<T>(data: T) {
  return { ok: true as const, data };
}

const getStateMock = vi.fn();
const getDraftMock = vi.fn();
const getDiffMock = vi.fn();
const getRenewableMock = vi.fn();
const startMock = vi.fn();
const continueMock = vi.fn();
const retryMock = vi.fn();
const editMock = vi.fn();
const stopMock = vi.fn();
const renewMock = vi.fn();
const chatSubmitMock = vi.fn();
const getPlanMock = vi.fn();
const listPendingMock = vi.fn();
const handoverMock = vi.fn();
const onTranscriptAppendMock = vi.fn(() => vi.fn());
import type { MissionUpdateEvent } from "@shared/schemas/mission-update.js";
type MissionUpdateListener = (event: MissionUpdateEvent) => void;
const onMissionUpdateMock = vi.fn(
  (_cb: MissionUpdateListener): (() => void) => vi.fn(),
);

function setVex(): void {
  Object.defineProperty(window, "vex", {
    configurable: true,
    writable: true,
    value: {
      runtime: { getState: getStateMock },
      sessions: { plan: { get: getPlanMock } },
      mission: {
        getDraft: getDraftMock,
        getDiff: getDiffMock,
        getRenewableSource: getRenewableMock,
        start: startMock,
        continue: continueMock,
        retry: retryMock,
        edit: editMock,
        stop: stopMock,
        renew: renewMock,
      },
      cloudSend: { missionHandover: handoverMock, mission: async () => ok({ status: "handed_over", missionId: MISSION, state: "offered" }) },
      chat: { submit: chatSubmitMock },
      approvals: { listPending: listPendingMock },
      engine: makeEngineBridgeStub({
        onTranscriptAppend: onTranscriptAppendMock,
        onMissionUpdate: onMissionUpdateMock,
      }),
    },
  });
}

function runtimeState(over: Record<string, unknown>) {
  return ok({
    sessionId: SESSION,
    hasActiveRun: false,
    missionRunId: null,
    status: null,
    stopReason: null,
    lastCheckpointAt: null,
    startedAt: null,
    iterationCount: null,
    leaseActive: false,
    leaseExpiresAt: null,
    pendingControlKind: null,
    // Wave 2 (M5/M6): both are REQUIRED on the DTO, so a stub without them is
    // not a valid `runtime.getState` response. They default to the quiet
    // answer - not stoppable, doing nothing - and each test that needs the
    // other answer says so, which is what makes the Stop assertions below
    // mean something instead of riding on an absent field.
    stoppable: false,
    activity: { kind: "none" },
    ...over,
  });
}

function draftReady() {
  return ok({
    missionId: MISSION,
    status: "ready",
    // The OWNER's capability answer, carried on the DTO. The renderer no longer
    // re-derives acceptability from `status`, so a stub that omits it is not a
    // valid `mission.getDraft` response.
    canAcceptContract: true,
    missingFields: [],
  });
}

/** A contract the agent is still writing - the state the dead end lived in. */
function draftInSetup(missingFields: readonly string[] = ["goal", "stopConditions"]) {
  return {
    missionId: MISSION,
    status: "draft",
    canAcceptContract: false,
    missingFields,
  };
}

function diffAccepted(isAccepted: boolean, isDirty = false) {
  return ok({
    outcome: "ready",
    isAccepted,
    isDirty,
    currentHash: "h".repeat(64),
  });
}

function freshClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function Wrapper({ children }: { readonly children: ReactNode }) {
  return createElement(QueryClientProvider, { client: freshClient() }, children);
}

function renderControls() {
  setVex();
  return render(createElement(MissionControls, { sessionId: SESSION }), {
    wrapper: Wrapper,
  });
}

/**
 * Renders MissionControls against a CALLER-SUPPLIED client (instead of the
 * one-off client `Wrapper` creates internally) so a `useSubmitChat` hook
 * driven separately in the same test can share the mutation cache
 * `useIsChatSubmitting` reads - used by the turn-gated reveal test.
 */
function renderControlsOnClient(client: QueryClient) {
  setVex();
  function SharedWrapper({ children }: { readonly children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  }
  return render(createElement(MissionControls, { sessionId: SESSION }), {
    wrapper: SharedWrapper,
  });
}

beforeEach(() => {
  // Default: no renewable source. The hook fires for every render (active or
  // not), so give it a safe value; renew-specific tests override it.
  getRenewableMock.mockResolvedValue(ok(null));
  getPlanMock.mockResolvedValue(ok({ enabled: false, accepted: false, planMd: "" }));
  // Nothing waiting in the chat by default: the next-step bar keeps its blue.
  listPendingMock.mockResolvedValue(ok([]));
  handoverMock.mockResolvedValue(ok({ state: null }));
  useUiStore.setState({ reviewModal: "none" });
});

afterEach(() => {
  vi.clearAllMocks();
  // Any request left pending by a test settles as `cancelled` - never leaks
  // into the next test, and never resolves as anything but the truth.
  resetMissionContractRequests();
  resetNextStepRiseMemory();
  useUiStore.setState({ reviewModal: "none" });
  Reflect.deleteProperty(window, "vex");
});

describe("MissionControls", () => {
  it("shows Start (and dispatches mission.start) for a ready+accepted contract with no active run", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    startMock.mockResolvedValue(
      ok({ outcome: "dispatched", missionRunId: "r1", sessionId: SESSION }),
    );
    renderControls();

    const startBtn = await screen.findByRole("button", { name: "Start mission" });
    // Accepted-clean contract → the acceptance-pending notice AND the review
    // bar must be gone (the Start CTA is the deterministic signal from here).
    expect(screen.queryByText(/stay blocked until the contract is accepted/i)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Review & accept contract" }),
    ).toBeNull();
    fireEvent.click(startBtn);
    await waitFor(() => expect(startMock).toHaveBeenCalledTimes(1));
    expect(startMock).toHaveBeenCalledWith({ sessionId: SESSION, missionId: MISSION });
  });

  it("shows the Review & accept contract bar (not Start, not the notice) for a ready, unaccepted contract - the MISSION READY state", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(false));
    renderControls();

    // One next-step surface at a time: the bar replaces the standing notice.
    const reviewBtn = await screen.findByRole("button", {
      name: "Review & accept contract",
    });
    expect(screen.queryByText(/stay blocked until the contract is accepted/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Start mission" })).toBeNull();
    // Store wiring: clicking the bar opens the mission dialog via uiStore.
    expect(useUiStore.getState().reviewModal).toBe("none");
    fireEvent.click(reviewBtn);
    expect(useUiStore.getState().reviewModal).toBe("mission");
  });

  it("keeps the bar hidden while the plan read is still PENDING - unknown plan state is not readiness", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(false));
    getPlanMock.mockImplementation(() => new Promise(() => {})); // never settles
    renderControls();

    await screen.findByText(/stay blocked until the contract is accepted/i);
    expect(
      screen.queryByRole("button", { name: "Review & accept contract" }),
    ).toBeNull();
  });

  it("keeps the bar hidden after a FAILED plan read - a failed read must not unlock readiness", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(false));
    getPlanMock.mockResolvedValue({
      ok: false as const,
      error: { code: "session.plan_read_failed", message: "boom", correlationId: "t" },
    });
    renderControls();

    await screen.findByText(/stay blocked until the contract is accepted/i);
    expect(
      screen.queryByRole("button", { name: "Review & accept contract" }),
    ).toBeNull();
  });

  it("keeps the bar hidden while an enabled plan is still missing - MissionRail's Preparing state must win", async () => {
    // Shared readiness predicate (planMissing, exported by MissionRail): a
    // ready draft with plan-mode ON but an empty plan body is NOT the
    // MISSION READY state - the rail says Preparing, and the bar must agree.
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(false));
    getPlanMock.mockResolvedValue(ok({ enabled: true, accepted: false, planMd: "" }));
    renderControls();

    // The standing notice (the pre-existing affordance) stays instead.
    await screen.findByText(/stay blocked until the contract is accepted/i);
    expect(
      screen.queryByRole("button", { name: "Review & accept contract" }),
    ).toBeNull();
  });

  /**
   * DELIBERATE EXPECTATION CHANGE. This test previously read:
   *
   *   it("shows the standing acceptance-pending notice while the draft is
   *      still in setup", ...)
   *     await screen.findByText(/stay blocked until the contract is accepted/i);
   *     expect(screen.queryByRole("button", { name: "Start mission" })).toBeNull();
   *     expect(
   *       screen.queryByRole("button", { name: "Review & accept contract" }),
   *     ).toBeNull();
   *
   * It asserted that in the setup state the surface offers NO control at all -
   * it codified the reported dead end as intended behaviour. Start and Review &
   * accept must still be absent (the contract genuinely is not acceptable yet,
   * and offering Accept on a `draft`-status contract would only relocate the
   * dead end to `commit-start`'s `not_ready`), but "no next action" is exactly
   * the bug. The notice now names the state, the blocked consequence, the actor
   * who must act, the exact missing fields, and carries a control.
   */
  it("names the state, the actor and the missing fields, and carries a control, while the draft is still in setup", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(ok(draftInSetup(["goal", "stopConditions"])));
    getDiffMock.mockResolvedValue(diffAccepted(false));
    renderControls();

    const notice = await screen.findByRole("status");
    expect(notice.getAttribute("data-vex-readiness")).toBe("drafting");
    // State + consequence.
    expect(notice.textContent).toMatch(/Vex is still writing the mission contract/i);
    expect(notice.textContent).toMatch(
      /On-chain actions \(swaps, bridges, sends\) stay blocked/i,
    );
    // The actor: NOT the user. This is the specific defect being fixed.
    expect(notice.textContent).toMatch(/Only Vex can fill these fields/i);
    // The concrete losses, enumerated - not summarised.
    const missing = notice.querySelector(
      '[data-vex-state="mission-missing-fields"]',
    );
    expect(missing).not.toBeNull();
    expect(missing?.textContent).toMatch(/Goal/);
    expect(missing?.textContent).toMatch(/Stop conditions/);
    // Inline in the transcript: the names run on after the ask's colon, and
    // the block follows them, never the other way round.
    expect(missing?.getAttribute("class")).toBe("inline");
    expect(notice.textContent).toMatch(
      /still missing: Goal, Stop conditions\. On-chain actions/,
    );
    // The way forward. Keyboard-reachable and correctly named.
    const control = screen.getByRole("button", { name: "Show mission contract" });
    expect((control as HTMLButtonElement).disabled).toBe(false);
    control.focus();
    expect(document.activeElement).toBe(control);
    fireEvent.click(control);
    expect(useUiStore.getState().reviewModal).toBe("mission");

    // Still correctly withheld: the contract is not acceptable or startable yet.
    expect(screen.queryByRole("button", { name: "Start mission" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Review & accept contract" }),
    ).toBeNull();
  });

  it("escalates to the stalled copy after a setup turn that wrote nothing", async () => {
    vi.useFakeTimers();
    try {
      getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
      getDraftMock.mockResolvedValue(ok(draftInSetup(["goal"])));
      getDiffMock.mockResolvedValue(diffAccepted(false));
      let emit: MissionUpdateListener | null = null;
      onMissionUpdateMock.mockImplementation((cb: MissionUpdateListener) => {
        emit = cb;
        return vi.fn();
      });
      renderControls();
      await vi.waitFor(() =>
        expect(
          document.querySelector('[data-vex-readiness="drafting"]'),
        ).not.toBeNull(),
      );
      expect(screen.getByRole("status").textContent).toMatch(
        /Vex is still writing the mission contract/i,
      );

      // The engine reports a setup turn that produced no patch.
      act(() => {
        emit?.({
          type: "engine.mission.update" as const,
          sessionId: SESSION,
          missionId: MISSION,
          kind: "setup_no_progress",
          occurredAt: new Date().toISOString(),
        });
      });
      // A threshold, not a spinner: nothing escalates before it elapses, so an
      // ordinary clarifying question the user is already answering never trips.
      expect(screen.getByRole("status").textContent).not.toMatch(
        /did not add anything/i,
      );
      act(() => {
        vi.advanceTimersByTime(MISSION_SETUP_STALL_PROMPT_MS);
      });
      expect(screen.getByRole("status").textContent).toMatch(
        /Vex's last reply did not add anything to the mission contract/i,
      );
      // The escape hatch is named explicitly.
      expect(screen.getByRole("status").textContent).toMatch(
        /Nothing will change until you reply/i,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears the stalled state when a later mission update reports real progress", async () => {
    vi.useFakeTimers();
    try {
      getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
      getDraftMock.mockResolvedValue(ok(draftInSetup(["goal"])));
      getDiffMock.mockResolvedValue(diffAccepted(false));
      let emit: MissionUpdateListener | null = null;
      onMissionUpdateMock.mockImplementation((cb: MissionUpdateListener) => {
        emit = cb;
        return vi.fn();
      });
      renderControls();
      await vi.waitFor(() =>
        expect(
          document.querySelector('[data-vex-readiness="drafting"]'),
        ).not.toBeNull(),
      );

      const update = (kind: MissionUpdateEvent["kind"]): MissionUpdateEvent => ({
        type: "engine.mission.update",
        sessionId: SESSION,
        missionId: MISSION,
        kind,
        occurredAt: new Date().toISOString(),
      });
      act(() => emit?.(update("setup_no_progress")));
      act(() => emit?.(update("draft_updated")));
      act(() => {
        vi.advanceTimersByTime(MISSION_SETUP_STALL_PROMPT_MS * 2);
      });
      // The armed escalation was cancelled by the real change.
      expect(screen.getByRole("status").textContent).not.toMatch(
        /did not add anything/i,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds the review bar until the chat turn settles, revealing it only once chatSubmitting goes false (no mid-turn flash)", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(false));
    let settleSubmit!: (r: { ok: true; data: { text: null } }) => void;
    chatSubmitMock.mockReturnValue({
      promise: new Promise((resolve) => {
        settleSubmit = resolve;
      }),
      cancel: vi.fn(),
    });
    setVex();
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    function SharedWrapper({ children }: { readonly children: ReactNode }) {
      return createElement(QueryClientProvider, { client }, children);
    }
    const submitHook = renderHook(() => useSubmitChat(), {
      wrapper: SharedWrapper,
    });
    void submitHook.result.current.mutate({ sessionId: SESSION, message: "hi" });
    await waitFor(() => expect(chatSubmitMock).toHaveBeenCalledTimes(1));

    renderControlsOnClient(client);

    // Turn still in flight → the bar is HELD; the pre-existing standing
    // notice covers this state instead (never both at once).
    await screen.findByText(/stay blocked until the contract is accepted/i);
    expect(
      screen.queryByRole("button", { name: "Review & accept contract" }),
    ).toBeNull();

    await act(async () => {
      settleSubmit({ ok: true, data: { text: null } });
      await Promise.resolve();
    });

    // Settled → the bar reveals.
    await screen.findByRole("button", { name: "Review & accept contract" });
  });

  // Owner decision (R3): only the controls that apply are drawn. A key its
  // status rules out is absent, not a dotted dead key; the gates are the ones
  // that used to disable it.
  it("running: Stop mission + Edit contract enabled, Continue and Recover not drawn", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "running",
        missionRunId: "r1",
        // M6: Stop is offered from main's `stoppable`, not from "a run row
        // exists" - the same answer the composer's Stop key reads.
        stoppable: true,
        leaseActive: true,
        activity: { kind: "running" },
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    renderControls();

    const stopBtn = await screen.findByRole("button", { name: "Stop mission" });
    expect((stopBtn as HTMLButtonElement).disabled).toBe(false);
    expect(
      (screen.getByRole("button", { name: "Edit contract" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    expect(screen.queryByRole("button", { name: "Continue mission" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue now" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Recover mission" })).toBeNull();
  });

  it("running: Edit contract says before the press that it stops the run and returns a draft", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "running",
        missionRunId: "r1",
        stoppable: true,
        leaseActive: true,
        activity: { kind: "running" },
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    renderControls();

    await screen.findByRole("button", { name: "Stop mission" });
    const edit = screen.getByRole("button", { name: "Edit contract" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(edit);
    expect(screen.getByRole("tooltip").textContent).toBe(EDIT_CONTRACT_HINT);
    expect(EDIT_CONTRACT_HINT).toBe(
      "Stops the run and returns the mission to a draft you change with Vex.",
    );
    fireEvent.blur(edit);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("paused_error: Recover enabled in the error callout (dispatches mission.retry), Continue not drawn", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "paused_error",
        missionRunId: "r1",
        // Recover requires the POSITIVE answer now. Main computes this mirror
        // for every `paused_error` state it pushes, so a ready one is the
        // ordinary shape; the absent case is its own test below.
        recoveryReady: { kind: "ready" },
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    retryMock.mockResolvedValue(ok({ outcome: "resumed", runId: "r1" }));
    renderControls();

    const recoverBtn = await screen.findByRole("button", { name: "Recover mission" });
    expect((recoverBtn as HTMLButtonElement).disabled).toBe(false);
    // Recover is the callout's key, the one blue key of the paused state.
    expect(recoverBtn.closest('[data-vex-area="mission-error-alert"]')).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Continue mission" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue now" })).toBeNull();
    // Edit contract and Stop mission still apply while paused on an error.
    expect(screen.getByRole("button", { name: "Edit contract" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Stop mission" })).toBeTruthy();
    fireEvent.click(recoverBtn);
    await waitFor(() => expect(retryMock).toHaveBeenCalledWith({ sessionId: SESSION }));
  });

  it("paused_error: Ask Vex what happened puts the question in this session's box, never over a draft, and sends nothing", async () => {
    resetDraftsForTest();
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "paused_error",
        missionRunId: "r1",
        recoveryReady: { kind: "ready" },
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    renderControls();

    const ask = await screen.findByRole("button", { name: "Ask Vex what happened" });
    expect(ask.closest('[data-vex-area="mission-error-alert"]')).not.toBeNull();
    fireEvent.click(ask);
    expect(readDraft(SESSION)).toBe(ASK_WHAT_HAPPENED);
    // a draft the user typed is never replaced
    writeDraft(SESSION, "my own words");
    fireEvent.click(ask);
    expect(readDraft(SESSION)).toBe("my own words");
    // nothing recovered, nothing sent
    expect(retryMock).not.toHaveBeenCalled();
    resetDraftsForTest();
  });

  // M3/M5: the money gate. `recoveryReady` is a display MIRROR of the reader
  // the privileged retry IPC enforces with; these pin that the mirror is
  // OBEYED and that it FAILS CLOSED - an answer nobody computed is not
  // permission.
  it("paused_error with a blocked money state: Recover disabled, and it says why", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "paused_error",
        missionRunId: "r1",
        recoveryReady: { kind: "blocked", reasonKinds: ["wallet_intent_live"] },
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    renderControls();

    const recoverBtn = await screen.findByRole("button", { name: "Recover mission" });
    expect((recoverBtn as HTMLButtonElement).disabled).toBe(true);
    // A disabled attribute says nothing to anyone (rule 08), so the reason is
    // on screen as a standing status - and it names no row, provider or
    // internal reason kind.
    const why = await screen.findByRole("status");
    expect(why.textContent).toContain("no confirmed outcome yet");
    expect(why.textContent).not.toContain("wallet_intent_live");
    // Disabled means NOT dispatched: the click must not reach the IPC at all.
    fireEvent.click(recoverBtn);
    expect(retryMock).not.toHaveBeenCalled();
  });

  /**
   * THE fail-closed case, and the one that regressed. `!blocked` is true for
   * `undefined`, so an absent mirror - the one answer nobody computed - was
   * read as permission and Recover was offered on it. Unknown is not ready.
   */
  it("paused_error with NO mirror at all: Recover disabled and says it is unconfirmed", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({ hasActiveRun: true, status: "paused_error", missionRunId: "r1" }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    renderControls();

    const recoverBtn = await screen.findByRole("button", { name: "Recover mission" });
    expect((recoverBtn as HTMLButtonElement).disabled).toBe(true);
    const why = await screen.findByRole("status");
    expect(why.textContent).toContain("has not confirmed");
    fireEvent.click(recoverBtn);
    expect(retryMock).not.toHaveBeenCalled();
  });

  /**
   * "Could not check" is a different sentence from "something is settling".
   * The unresolved-outcome copy asserts an action EXISTS and is in flight,
   * which tells an operator to wait for something that may not be there.
   */
  it("an unreadable money state says it could not check, not that work is pending", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "paused_error",
        missionRunId: "r1",
        recoveryReady: {
          kind: "blocked",
          reasonKinds: ["money_state_unreadable"],
        },
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    renderControls();

    const recoverBtn = await screen.findByRole("button", { name: "Recover mission" });
    expect((recoverBtn as HTMLButtonElement).disabled).toBe(true);
    const why = await screen.findByRole("status");
    expect(why.textContent).toContain("could not check");
    expect(why.textContent).not.toContain("no confirmed outcome yet");
    expect(why.textContent).not.toContain("money_state_unreadable");
  });

  /**
   * Blocking recovery must not delete the ACCOUNT of what happened. The alert
   * was gated on the button's availability, so a blocked money state removed
   * the restart-orphan / tool-call-loop explanation entirely and left a
   * disabled control with no reason for either fact.
   */
  it("keeps the cause alert visible while recovery is blocked", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "paused_error",
        missionRunId: "r1",
        stopReason: "restart_orphan",
        recoveryReady: {
          kind: "blocked",
          reasonKinds: ["wallet_intent_live"],
        },
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    renderControls();

    const alert = await screen.findByRole("alert");
    expect(alert.getAttribute("data-vex-area")).toBe("mission-error-alert");
    expect(alert.textContent).toMatch(/interrupted by a restart/i);
    expect(
      (
        await screen.findByRole("button", { name: "Recover mission" })
      ) as HTMLButtonElement,
    ).toHaveProperty("disabled", true);
  });

  it("paused_error with a ready money state: Recover stays enabled", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "paused_error",
        missionRunId: "r1",
        recoveryReady: { kind: "ready" },
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    retryMock.mockResolvedValue(ok({ outcome: "resumed", runId: "r1" }));
    renderControls();

    const recoverBtn = await screen.findByRole("button", { name: "Recover mission" });
    expect((recoverBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(recoverBtn);
    await waitFor(() => expect(retryMock).toHaveBeenCalledWith({ sessionId: SESSION }));
  });

  it("paused_wake: Continue now enabled (dispatches mission.continue)", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({ hasActiveRun: true, status: "paused_wake", missionRunId: "r1" }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    continueMock.mockResolvedValue(ok({ outcome: "resumed", runId: "r1" }));
    renderControls();

    const continueBtn = await screen.findByRole("button", { name: "Continue now" });
    expect((continueBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(continueBtn);
    await waitFor(() =>
      expect(continueMock).toHaveBeenCalledWith({ sessionId: SESSION }),
    );
  });

  it("paused_user: Continue enabled (dispatches mission.continue)", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({ hasActiveRun: true, status: "paused_user", missionRunId: "r1" }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    continueMock.mockResolvedValue(ok({ outcome: "resumed", runId: "r1" }));
    renderControls();

    const continueBtn = await screen.findByRole("button", { name: "Continue mission" });
    expect(continueBtn.textContent).toBe("Continue");
    expect((continueBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(continueBtn);
    await waitFor(() =>
      expect(continueMock).toHaveBeenCalledWith({ sessionId: SESSION }),
    );
  });

  it("paused_approval: Edit contract is not drawn, Stop mission is", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "paused_approval",
        missionRunId: "r1",
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    renderControls();

    await screen.findByRole("button", { name: "Stop mission" });
    expect(screen.queryByRole("button", { name: "Edit contract" })).toBeNull();
  });

  it("disables every control while a control request is already pending", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "paused_wake",
        missionRunId: "r1",
        pendingControlKind: "resume",
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    renderControls();

    const continueBtn = await screen.findByRole("button", { name: "Continue now" });
    expect((continueBtn as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Stop mission" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Edit contract" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("draws the run keys in the composer strip's cell when the strip publishes one", async () => {
    // The strip (ComposerMissionStrip) publishes a cell per session; the keys
    // stay owned here and only their DOM moves into it.
    const cell = document.createElement("span");
    document.body.appendChild(cell);
    setMissionStripCell(SESSION, "controls", cell);
    try {
      getStateMock.mockResolvedValue(
        runtimeState({
          hasActiveRun: true,
          status: "running",
          missionRunId: "r1",
          stoppable: true,
          leaseActive: true,
          activity: { kind: "running" },
        }),
      );
      getDraftMock.mockResolvedValue(draftReady());
      getDiffMock.mockResolvedValue(diffAccepted(true));
      stopMock.mockResolvedValue(ok({ outcome: "stopped" }));
      const { container } = renderControls();

      const stopBtn = await screen.findByRole("button", { name: "Stop mission" });
      expect(cell.contains(stopBtn)).toBe(true);
      expect(container.contains(stopBtn)).toBe(false);
      fireEvent.click(stopBtn);
      await waitFor(() => expect(stopMock).toHaveBeenCalledWith({ sessionId: SESSION }));
    } finally {
      clearMissionStripCell(SESSION, "controls", cell);
      cell.remove();
    }
  });

  it("surfaces a refusal outcome (Start not_accepted → notice)", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    startMock.mockResolvedValue(ok({ outcome: "not_accepted", missionId: MISSION }));
    renderControls();

    const startBtn = await screen.findByRole("button", { name: "Start mission" });
    fireEvent.click(startBtn);
    await screen.findByText(/Accept the contract before starting/i);
  });

  it("renders the active-run toolbar even when getDraft is null (mission row is past 'ready' mid-run)", async () => {
    // Reality: a started mission's row is flipped to running/terminal, so
    // getDraft returns null for the whole active run. The toolbar must key off
    // runtime alone - this pins the gate fix.
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "paused_error",
        missionRunId: "r1",
        recoveryReady: { kind: "ready" },
      }),
    );
    getDraftMock.mockResolvedValue(ok(null));
    renderControls();

    const recoverBtn = await screen.findByRole("button", { name: "Recover mission" });
    expect((recoverBtn as HTMLButtonElement).disabled).toBe(false);
    expect(
      screen.getByRole("button", { name: "Stop mission" }),
    ).toBeTruthy();
  });

  it("no active run + renew source (no startable draft) → Renew dispatches mission.renew", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(ok(null));
    getRenewableMock.mockResolvedValue(ok({ missionId: "m-done" }));
    renewMock.mockResolvedValue(
      ok({ outcome: "renewed", newMissionId: "m-new", sourceMissionId: "m-done" }),
    );
    renderControls();

    const renewBtn = await screen.findByRole("button", { name: "Renew mission" });
    fireEvent.click(renewBtn);
    await waitFor(() =>
      expect(renewMock).toHaveBeenCalledWith({
        sessionId: SESSION,
        previousMissionId: "m-done",
      }),
    );
  });

  it("Start wins over Renew when an accepted ready draft exists", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    getRenewableMock.mockResolvedValue(ok({ missionId: "m-done" }));
    renderControls();

    await screen.findByRole("button", { name: "Start mission" });
    expect(screen.queryByRole("button", { name: "Renew mission" })).toBeNull();
  });

  it("hides Renew once a fresh draft exists (post-renew) - no duplicate-draft loop", async () => {
    // After mission.renew, a fresh status='draft' mission exists, but
    // getRenewableSource STILL returns the old terminal accepted mission. Renew
    // must NOT linger - else it looks like it "did nothing" and each extra click
    // clones another duplicate draft. The fresh draft's acceptance UI wins.
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(ok(draftInSetup()));
    getDiffMock.mockResolvedValue(diffAccepted(false));
    getRenewableMock.mockResolvedValue(ok({ missionId: "m-done" }));
    renderControls();

    await screen.findByText(/stay blocked until the contract is accepted/i);
    expect(screen.queryByRole("button", { name: "Renew mission" })).toBeNull();
  });

  it("surfaces a renew refusal (not_terminal_yet → notice)", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(ok(null));
    getRenewableMock.mockResolvedValue(ok({ missionId: "m-done" }));
    renewMock.mockResolvedValue(
      ok({
        outcome: "not_terminal_yet",
        sourceMissionId: "m-done",
        missionRunId: "r1",
        runStatus: "running",
      }),
    );
    renderControls();

    const renewBtn = await screen.findByRole("button", { name: "Renew mission" });
    fireEvent.click(renewBtn);
    await screen.findByText(/isn't finished yet/i);
  });

  it("surfaces a renew refusal (session_has_pending_draft → notice, WP-D transactional close)", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(ok(null));
    getRenewableMock.mockResolvedValue(ok({ missionId: "m-done" }));
    renewMock.mockResolvedValue(
      ok({
        outcome: "session_has_pending_draft",
        missionId: "m-pending-draft",
      }),
    );
    renderControls();

    const renewBtn = await screen.findByRole("button", { name: "Renew mission" });
    fireEvent.click(renewBtn);
    await screen.findByText(/draft mission already exists/i);
  });

  it("no active run, no startable draft, no renew source → renders nothing", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(ok(null));
    getRenewableMock.mockResolvedValue(ok(null));
    renderControls();

    await waitFor(() => expect(getRenewableMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("button", { name: "Start mission" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Renew mission" })).toBeNull();
  });
});

describe("MissionControls - paused_error standing alert (issue #42)", () => {
  it("renders the alert with the eyebrow, provider_error copy, and the warning line", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "paused_error",
        missionRunId: "r1",
        stopReason: "provider_error",
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    renderControls();

    const alert = await screen.findByRole("alert");
    expect(alert.getAttribute("data-vex-area")).toBe("mission-error-alert");
    expect(alert.textContent).toMatch(/Mission paused - error/i);
    expect(alert.textContent).toMatch(
      /The mission paused after an inference or runtime error\./,
    );
    expect(alert.textContent).toMatch(
      /The mission is not monitoring the market or your positions until you recover it\./,
    );
  });

  it("falls back to generic copy for a non-provider_error stopReason", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "paused_error",
        missionRunId: "r1",
        stopReason: "unexpected_exception",
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    renderControls();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(
      /The mission paused after an unexpected error\./,
    );
    expect(alert.textContent).not.toMatch(/inference or runtime error/);
  });

  it("does not render the alert for running / paused_wake / paused_approval", async () => {
    const activeCases = [
      { hasActiveRun: true, status: "running", missionRunId: "r1" },
      { hasActiveRun: true, status: "paused_wake", missionRunId: "r1" },
      { hasActiveRun: true, status: "paused_approval", missionRunId: "r1" },
    ];
    for (const over of activeCases) {
      getStateMock.mockResolvedValue(runtimeState(over));
      getDraftMock.mockResolvedValue(draftReady());
      getDiffMock.mockResolvedValue(diffAccepted(true));
      const { unmount } = renderControls();
      await screen.findByRole("group", { name: "Mission controls" });
      expect(
        document.querySelector('[data-vex-area="mission-error-alert"]'),
      ).toBeNull();
      unmount();
    }
  });

  it("does not render the alert when there is no active run", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(ok(null));
    getRenewableMock.mockResolvedValue(ok(null));
    renderControls();

    await waitFor(() => expect(getRenewableMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(
      document.querySelector('[data-vex-area="mission-error-alert"]'),
    ).toBeNull();
  });

  it("shows a visible 'Recovering…' label while pending but keeps the accessible name stable, with aria-busy set", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "paused_error",
        missionRunId: "r1",
        stopReason: "provider_error",
        // Clicking Recover requires the mirror to say ready.
        recoveryReady: { kind: "ready" },
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    let resolveRetry: (value: unknown) => void = () => {};
    retryMock.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRetry = resolve;
        }),
    );
    renderControls();

    const recoverBtn = await screen.findByRole("button", {
      name: "Recover mission",
    });
    fireEvent.click(recoverBtn);

    await waitFor(() => expect(recoverBtn.textContent).toBe("Recovering…"));
    expect(recoverBtn.getAttribute("aria-label")).toBe("Recover mission");
    expect(recoverBtn.getAttribute("aria-busy")).toBe("true");
    // Accessible name (role+name query) stays stable while the visible label
    // changes - the same element is found by its stable name.
    expect(
      screen.getByRole("button", { name: "Recover mission" }),
    ).toBe(recoverBtn);

    resolveRetry(ok({ outcome: "resumed", runId: "r1" }));
    await waitFor(() => expect(recoverBtn.textContent).toBe("Recover"));
    expect(recoverBtn.getAttribute("aria-busy")).toBe("false");
  });

  it("persists the alert when a recover mutation settles and the refetched state is still paused_error", async () => {
    getStateMock.mockResolvedValue(
      runtimeState({
        hasActiveRun: true,
        status: "paused_error",
        missionRunId: "r1",
        stopReason: "provider_error",
        recoveryReady: { kind: "ready" },
      }),
    );
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    // The mutation itself reports success, but the mission re-parks (or the
    // recovery never actually cleared the pause) - the refetched runtime
    // state getState keeps returning is still paused_error throughout.
    retryMock.mockResolvedValue(ok({ outcome: "resumed", runId: "r1" }));
    renderControls();

    const recoverBtn = await screen.findByRole("button", {
      name: "Recover mission",
    });
    await screen.findByRole("alert");
    fireEvent.click(recoverBtn);

    await waitFor(() => expect(retryMock).toHaveBeenCalledTimes(1));
    // No failure notice (the mutation "succeeded"), yet the standing alert is
    // state-driven off runtime.status - it stays visible because the
    // refetched status is still paused_error.
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(
      document.querySelector('[data-vex-area="mission-error-alert"]'),
    ).not.toBeNull();
  });
});

/**
 * The next-step bar (docs/design/H3-DESKTOP.md section 5.10; owner decision
 * 2026-11-10). A look only: each state's key keeps its accessible name, its
 * gate and its press, and the bar adds the eyebrow, the line, the blinking
 * square and the arrow around it. The one-blue rule reads the chat's waiting
 * approvals (the read the shell's composer frame reads), and the key's blue
 * rises once, on the bar's first appearance, never under the still frame.
 */
describe("MissionControls - the next-step bar", () => {
  function waitingRow(origin: "agent" | "desk") {
    return { id: `appr-${origin}`, sessionId: SESSION, status: "pending", origin };
  }

  function readyAwaiting(): void {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(false));
  }

  function readyAccepted(): void {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
  }

  function ended(): void {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(ok(null));
    getRenewableMock.mockResolvedValue(ok({ missionId: "m-done" }));
  }

  it("awaiting acceptance: MISSION READY, its line, and the blue key still named Review & accept contract", async () => {
    readyAwaiting();
    renderControls();

    const key = await screen.findByRole("button", { name: "Review & accept contract" });
    const group = screen.getByRole("group", { name: "Mission ready" });
    expect(group.getAttribute("data-vex-area")).toBe("mission-next-step");
    expect(group.getAttribute("data-vex-next-step")).toBe("review");
    expect(within(group).getByText("Review the contract, then accept it to start the run.")).toBeTruthy();
    // Label in name (WCAG 2.5.3): the visible words are the accessible name.
    expect(key.textContent).toBe("Review & accept contract");
    expect(group.contains(key)).toBe(true);
    expect(key.getAttribute("data-vex-button")).toBe("primary");
    expect(key.querySelector('[data-glyph="arrow-right"]')).not.toBeNull();
    // The state square is the running square, which blinks.
    expect(group.querySelector('.vex-sq[data-state="ongoing"]')).not.toBeNull();
    fireEvent.click(key);
    expect(useUiStore.getState().reviewModal).toBe("mission");
  });

  it("accepted: CONTRACT ACCEPTED, its line, and Start mission dispatching mission.start as before", async () => {
    readyAccepted();
    startMock.mockResolvedValue(ok({ outcome: "dispatched", missionRunId: "r1", sessionId: SESSION }));
    renderControls();

    const key = await screen.findByRole("button", { name: "Start mission" });
    const group = screen.getByRole("group", { name: "Contract accepted" });
    expect(group.getAttribute("data-vex-next-step")).toBe("start");
    expect(within(group).getByText("Nothing runs until you start it.")).toBeTruthy();
    expect(key.textContent).toBe("Start mission");
    expect(group.querySelector('.vex-sq[data-state="ongoing"]')).not.toBeNull();
    expect(key.getAttribute("data-vex-button")).toBe("primary");
    fireEvent.click(key);
    await waitFor(() => expect(startMock).toHaveBeenCalledWith({ sessionId: SESSION, missionId: MISSION }));
  });

  it("ended: MISSION ENDED, its line, Renew mission dispatching mission.renew, and the restart link quiet inside the bar", async () => {
    ended();
    renewMock.mockResolvedValue(ok({ outcome: "renewed", newMissionId: "m-new", sourceMissionId: "m-done" }));
    renderControls();

    const key = await screen.findByRole("button", { name: "Renew mission" });
    const group = screen.getByRole("group", { name: "Mission ended" });
    expect(group.getAttribute("data-vex-next-step")).toBe("renew");
    expect(
      within(group).getByText("Renew drafts a new contract; it runs only after you accept it."),
    ).toBeTruthy();
    expect(key.textContent).toBe("Renew mission");
    // Nothing runs: the square is the still target, never the running blink.
    expect(group.querySelector('.vex-sq[data-state="warning"]')).not.toBeNull();
    expect(group.querySelector('.vex-sq[data-state="ongoing"]')).toBeNull();
    expect(key.getAttribute("data-vex-button")).toBe("primary");
    const restart = within(group).getByRole("button", { name: "Tell Vex what to do differently" });
    // The secondary action is never a blue key.
    expect(restart.getAttribute("data-vex-button")).toBeNull();
    fireEvent.click(key);
    await waitFor(() =>
      expect(renewMock).toHaveBeenCalledWith({ sessionId: SESSION, previousMissionId: "m-done" }),
    );
  });

  it("holds the key exactly when it was held before (a control already pending)", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false, pendingControlKind: "start" }));
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    renderControls();

    const key = await screen.findByRole("button", { name: "Start mission" });
    expect((key as HTMLButtonElement).disabled).toBe(true);
    // A held key never rises.
    expect(key.hasAttribute("data-vex-rise")).toBe(false);
  });

  it("keeps a refusal notice under the bar", async () => {
    readyAccepted();
    startMock.mockResolvedValue(ok({ outcome: "not_accepted", missionId: MISSION }));
    renderControls();

    fireEvent.click(await screen.findByRole("button", { name: "Start mission" }));
    const notice = await screen.findByText(/Accept the contract before starting/i);
    const group = screen.getByRole("group", { name: "Contract accepted" });
    expect(group.contains(notice)).toBe(false);
    expect(group.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("gives the blue to a money card waiting in this chat: the key stands as the ink key, with no rise", async () => {
    readyAwaiting();
    listPendingMock.mockResolvedValue(ok([waitingRow("agent")]));
    renderControls();

    const key = await screen.findByRole("button", { name: "Review & accept contract" });
    await waitFor(() => expect(key.getAttribute("data-vex-button")).toBe("ink"));
    expect(key.hasAttribute("data-vex-rise")).toBe(false);
    expect(document.querySelector("[data-vex-next-step-rise]")).toBeNull();
    expect(listPendingMock).toHaveBeenCalledWith({ sessionId: SESSION });
    // The press is unchanged.
    fireEvent.click(key);
    expect(useUiStore.getState().reviewModal).toBe("mission");
  });

  it("keeps the blue while only a desk row waits (decided in the desk's own dialog)", async () => {
    readyAccepted();
    listPendingMock.mockResolvedValue(ok([waitingRow("desk")]));
    renderControls();

    const key = await screen.findByRole("button", { name: "Start mission" });
    await waitFor(() => expect(listPendingMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(key.getAttribute("data-vex-button")).toBe("primary");
  });

  it("raises the key's blue once on the bar's first appearance, and never again on a re-render or a remount", async () => {
    readyAccepted();
    const view = renderControls();

    const key = await screen.findByRole("button", { name: "Start mission" });
    expect(key.hasAttribute("data-vex-rise")).toBe(true);
    const layer = key.querySelector("[data-vex-next-step-rise]");
    expect(layer).not.toBeNull();
    expect(layer?.getAttribute("aria-hidden")).toBe("true");
    // The layer leaves on its own animationend, and the key rests blue.
    fireEvent.animationEnd(layer as Element);
    expect(key.hasAttribute("data-vex-rise")).toBe(false);
    expect(key.querySelector("[data-vex-next-step-rise]")).toBeNull();
    expect(key.getAttribute("data-vex-button")).toBe("primary");

    // A re-render does not play it again.
    view.rerender(createElement(MissionControls, { sessionId: SESSION }));
    expect(
      screen.getByRole("button", { name: "Start mission" }).hasAttribute("data-vex-rise"),
    ).toBe(false);

    // Nor does a remount for the same state of the same mission.
    view.unmount();
    renderControls();
    const again = await screen.findByRole("button", { name: "Start mission" });
    expect(again.hasAttribute("data-vex-rise")).toBe(false);
  });

  it("rises again for a new state of the mission (review, then start)", async () => {
    readyAwaiting();
    const view = renderControls();
    const review = await screen.findByRole("button", { name: "Review & accept contract" });
    expect(review.hasAttribute("data-vex-rise")).toBe(true);
    view.unmount();

    readyAccepted();
    renderControls();
    const start = await screen.findByRole("button", { name: "Start mission" });
    expect(start.hasAttribute("data-vex-rise")).toBe(true);
  });

  describe("under the still frame", () => {
    let reduced = false;
    const query = {
      get matches() {
        return reduced;
      },
      media: "(prefers-reduced-motion: reduce)",
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    beforeEach(() => {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: vi.fn(() => query),
      });
    });

    afterEach(() => {
      reduced = false;
      Reflect.deleteProperty(navigator, "connection");
    });

    it("never rises under reduced motion: the key simply stands blue", async () => {
      reduced = true;
      readyAccepted();
      renderControls();

      const key = await screen.findByRole("button", { name: "Start mission" });
      expect(key.getAttribute("data-vex-button")).toBe("primary");
      expect(key.hasAttribute("data-vex-rise")).toBe(false);
      expect(key.querySelector("[data-vex-next-step-rise]")).toBeNull();
    });

    it("never rises under Save-Data", async () => {
      Object.defineProperty(navigator, "connection", {
        configurable: true,
        value: { saveData: true },
      });
      readyAwaiting();
      renderControls();

      const key = await screen.findByRole("button", { name: "Review & accept contract" });
      expect(key.getAttribute("data-vex-button")).toBe("primary");
      expect(key.hasAttribute("data-vex-rise")).toBe(false);
    });
  });
});

describe("MissionControls - a mission in VEX Cloud", () => {
  it.each(["sending", "offered", "started"] as const)("offers no start while it is %s", async (state) => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    handoverMock.mockResolvedValue(ok({ state }));
    renderControls();
    const key = await screen.findByRole("button", { name: MISSION_IN_CLOUD[state].key });
    expect(handoverMock).toHaveBeenCalledWith({ sessionId: SESSION, missionId: MISSION });
    expect(screen.queryByRole("button", { name: "Start mission" })).toBeNull();
    fireEvent.click(key);
    expect(await screen.findByRole("heading", { name: HANDED.offered.title })).toBeTruthy();
    expect(startMock).not.toHaveBeenCalled();
  });

  it("offers no renewal and no restart of one that ended here", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(ok(null));
    getRenewableMock.mockResolvedValue(ok({ missionId: MISSION }));
    handoverMock.mockResolvedValue(ok({ state: "offered" }));
    renderControls();
    await screen.findByRole("button", { name: MISSION_IN_CLOUD.offered.key });
    expect(screen.queryByRole("button", { name: "Renew mission" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Tell Vex what to do differently" })).toBeNull();
  });

  it("says so when main refuses a start this screen did not expect", async () => {
    getStateMock.mockResolvedValue(runtimeState({ hasActiveRun: false }));
    getDraftMock.mockResolvedValue(draftReady());
    getDiffMock.mockResolvedValue(diffAccepted(true));
    startMock.mockResolvedValue(ok({ outcome: "continued_in_cloud" }));
    renderControls();
    fireEvent.click(await screen.findByRole("button", { name: "Start mission" }));
    expect(await screen.findByText(CONTINUED_IN_CLOUD_NOTICE)).toBeTruthy();
  });
});
