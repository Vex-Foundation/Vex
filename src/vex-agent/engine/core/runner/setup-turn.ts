/**
 * Mission setup turn — runs while the operator is still describing the
 * mission. Distinct from `startMission` / `resumeMissionRun` because:
 *   - `missionRunId` is null (no run row yet — turn-loop uses this to mean
 *     "stop on text" instead of "continue autonomously").
 *   - Throws are intentionally surfaced as plain chat errors; there is no
 *     `paused_error` route here because there is no run row to flip.
 *     `editMissionDraft` / `/mission edit` already provide the recovery.
 */

import {
  type ResumedTurnClaim,
  type TurnResult,
  type MissionStatus,
} from "../../types.js";
import type { InferenceConfig, InferenceProvider } from "@vex-agent/inference/types.js";
import type { RunnerLeaseGuard } from "../../runtime/lease-guard.js";
import { hydrateEngineSession } from "../hydrate.js";
import type { TurnLoopConfig } from "../turn-loop.js";
import { runTurnLoop } from "../turn-loop.js";
import {
  applyMissionPatch,
  createMissionDraft,
  formatMissionDraftNotReadyNotice,
  getMissionSetupState,
  textSuggestsMissionStart,
} from "../../mission/setup.js";
import { parseModelMissionOutput } from "../../mission/patch-parser.js";
import type { PromptStackOptions } from "../../prompts/index.js";
import { getOpenAITools, type ToolVisibilityBase } from "@vex-agent/tools/registry.js";
import { computeBand } from "../context-band.js";
import { resolveProvider } from "@vex-agent/inference/registry.js";
import { loadSessionInference } from "./session-model.js";
import { appendEngineMessage, appendMessage } from "@vex-agent/engine/events/index.js";
import logger from "@utils/logger.js";
import { releaseLeaseAndEmitControlState } from "../../runtime/release-and-emit.js";
import { emitMissionUpdate } from "../../runtime/mission-bus.js";
import { toToolDefinitions, DEFAULT_LOOP_CONFIG, runtimeBoundExhaustedReply, isRuntimeBoundStop } from "./shared.js";
import {
  effectiveMissionReasoningEffort,
  withMissionReasoningEffort,
} from "../../mission/reasoning-effort.js";

export async function processMissionSetupTurn(
  sessionId: string,
  userInput: string,
  signal?: AbortSignal,
): Promise<TurnResult> {
  logger.info("engine.mission.setup_turn", { sessionId });
  // Runtime measurement: the loop records entry → loop start as pre-loop setup.
  const entryStartedAtMs = performance.now();

  const defaultProvider = await resolveProvider();
  if (!defaultProvider) throw new Error("No inference provider available");

  // The session's own model (F06). The host strips a pick for mission
  // sessions, so this is the default unless the session picked before it
  // became a mission; the RUN's model is the accepted contract's, and the
  // run never switches keys (`mission/model.ts`).
  const { provider, config } = await loadSessionInference(defaultProvider, sessionId);

  // Puzzle 03 — claim the session lease BEFORE the first state
  // mutation (codex blocker #2). A concurrent setup turn / chat
  // submit on the same session must not interleave.
  const ownerId = `setup-turn-${Math.random().toString(36).slice(2, 12)}`;
  const { claimSessionLease } = await import("../../runtime/lease-and-status.js");
  const claim = await claimSessionLease({
    sessionId,
    ownerId,
    processKind: "electron_main",
    ttlMs: 5 * 60_000,
  });
  if (claim.outcome === "lease_busy") {
    throw new Error(
      `Session ${sessionId} runner lease busy — another runner is active.`,
    );
  }
  const { createLeaseHandle } = await import("../../runtime/lease-handle.js");
  const sessionLease = createLeaseHandle({
    lease: claim.lease,
    ownerId,
    ttlMs: 5 * 60_000,
  });

  try {
    // Save user message (FIRST state mutation, under lease)
    await appendMessage(
      sessionId,
      { role: "user", content: userInput, timestamp: new Date().toISOString() },
      { source: "user", messageType: "mission_setup", visibility: "user" },
    );

    return await runMissionSetupTurnUnderLease({
      sessionId,
      provider,
      config,
      runnerLease: sessionLease,
      signal,
      entryStartedAtMs,
    });
  } finally {
    await releaseLeaseAndEmitControlState(sessionLease, sessionId);
  }
}

export interface MissionSetupTurnUnderLeaseInput {
  readonly sessionId: string;
  readonly provider: InferenceProvider;
  readonly config: InferenceConfig;
  /** The session lease the CALLER holds. This function never releases it. */
  readonly runnerLease: RunnerLeaseGuard;
  /** Stop signal, threaded into both turn-loop positions. */
  readonly signal?: AbortSignal;
  /** The resumed-turn guard: checked once the transcript is loaded. */
  readonly claimTurn?: ResumedTurnClaim;
  readonly entryStartedAtMs?: number;
}

/**
 * One mission-setup turn under a lease the caller already holds, with no new
 * user message. `processMissionSetupTurn` appends the typed message and calls
 * this; a form continuation (the tool result is already in the transcript)
 * calls it directly, so a question asked during setup resumes as a setup turn
 * and never as an agent turn.
 */
export async function runMissionSetupTurnUnderLease(
  input: MissionSetupTurnUnderLeaseInput,
): Promise<TurnResult> {
  const { sessionId, provider, config, signal, entryStartedAtMs } = input;
  const sessionLease = input.runnerLease;
  const ownerId = sessionLease.ownerId;

  // Hydrate
  const hydrated = await hydrateEngineSession(sessionId);
  if (!hydrated) throw new Error(`Session ${sessionId} not found`);

  // Ensure mission draft exists — auto-create if not
  let missionId = hydrated.context.missionId;
  if (!missionId) {
    const setupResult = await createMissionDraft(sessionId);
    missionId = setupResult.missionId;
    logger.info("engine.mission.draft_created", { sessionId, missionId });
  }

  // Get current setup state for prompt context
  const setupState = await getMissionSetupState(missionId);

  // Setup uses sessionKind: "mission" so mission-setup prompt is included,
  // but missionRunId stays null — turn-loop uses missionRunId to distinguish
  // setup (ends on text) from run (continues autonomously). Permission is
  // immutable per session and read from the hydrated context.
  const setupContext = {
    ...hydrated.context,
    // Fences the loop's writes on this claim; its lost signal ends the turn on
    // `lease_lost` (never the Stop).
    leaseGuard: sessionLease,
    sessionKind: "mission" as const,
    missionId,
    missionRunId: null,
    // Mission setup co-authors the WHAT (MissionDraftUpdate) and, when
    // plan-mode is on, the HOW (PlanWrite); the single host Accept step
    // accepts both. Carry the LIVE plan-mode (= `session_plans.enabled`) so
    // the dispatch-path plan-acceptance gate is active in setup once the agent
    // writes an unaccepted plan. `MissionDraftUpdate` is safe-listed in
    // `PLAN_GATE_SAFE_CONTROL`, so the gate never deadlocks contract editing.
    planMode: hydrated.context.planMode ?? false,
  };

  const baseVisibility: ToolVisibilityBase = {
    sessionId,
    permission: setupContext.sessionPermission,
    sessionKind: "mission",
    missionRunActive: false, // setup — no run yet
    // PlanWrite is visible in setup when plan-mode is on (`requiresPlanMode`;
    // `hiddenInMissionSetup` is now false). Carry the live plan-mode so the
    // seed tool set matches the dispatch-path snapshot above.
    planMode: hydrated.context.planMode ?? false,
  };
  // Seed tools — overridden per turn by buildTurnPromptStack with the live band
  // + `hasSessionMemory`.
  const tools = toToolDefinitions(getOpenAITools({
    ...baseVisibility,
    contextUsageBand: computeBand(hydrated.tokenCount, config.contextLimit),
    hasSessionMemory: false,
    // Compaction axes are FALSE here by design: this is the runner's
    // pre-loop bootstrap tools array, built before any per-turn preparation
    // read exists. The loop rebuilds the surface every iteration from the
    // real state (`buildTurnPromptStack`), so the conservative answer costs
    // at most one turn without the bypass, while guessing could open it.
    preparationBypassesBarrier: false,
    hasCompactionSummaryReady: false,
  }));

  const loopConfig: TurnLoopConfig = {
    ...DEFAULT_LOOP_CONFIG,
    // Setup runs research tool-calls before applying a mission patch; 25 fits
    // a few tool-call paths plus clarifying Q&A with headroom. Mission-run's
    // DEFAULT_LOOP_CONFIG.maxIterations=50 still dominates actual execution.
    maxIterations: 25,
    contextLimit: config.contextLimit,
    baseVisibility,
    // The lease this runner actually holds. Threaded so the compaction-apply
    // boundary action can PROVE ownership (equality against the live lease)
    // rather than adopting whatever owner the row currently names.
    runnerOwnerId: ownerId,
    ...(entryStartedAtMs === undefined ? {} : { entryStartedAtMs }),
  };

  const promptOptions: PromptStackOptions = {
    missionSetupContext: setupState ? {
      currentDraft: setupState.currentDraft,
      missingFields: setupState.missingFields,
      warnings: setupState.warnings,
    } : undefined,
  };

  // A resumed turn checks its guard once the transcript is loaded, before the
  // model call, exactly as the agent runner does.
  if (input.claimTurn !== undefined && !(await input.claimTurn())) {
    return {
      text: null,
      toolCallsMade: 0,
      pendingApprovals: [],
      stopReason: null,
      missionStatus: null,
    };
  }

  const startedAt = Date.now();
  const result = await runTurnLoop(
    setupContext,
    hydrated.messages,
    hydrated.summary,
    hydrated.tokenCount,
    provider,
    // E-1: a mission session never runs at the provider default or a composer
    // pick. Setup runs at the draft's effort (default medium), clamped.
    withMissionReasoningEffort(
      config,
      effectiveMissionReasoningEffort(setupState?.currentDraft.reasoningEffort),
    ),
    tools,
    loopConfig,
    promptOptions,
    // Setup threads the Stop signal into BOTH the tool-call iteration
    // boundary (pos 10 `abortSignal`) AND the in-flight inference stream
    // (pos 11 `inferenceAbortSignal`): pos 11 cancels a long setup
    // inference, pos 10 stops the next tool-call iteration. This is
    // intentionally broader than agent.ts (which threads only pos 11).
    signal, // abortSignal
    signal, // inferenceAbortSignal
  );

  // Graceful runtime-bound reply (setup): when the loop exhausted EITHER
  // runtime bound WITHOUT the model emitting text, synthesise a deterministic
  // assistant message so the turn is never silent. `timeout` used to fall
  // through this check and hand the operator an empty turn mid-draft — the
  // same hole `agent.ts` had. Setup is never continued: mission setup is a
  // conversation with the operator, not autonomous work.
  //
  // The synthesised text is NOT model output, so it must NOT be parsed as a
  // mission patch nor trigger the not-ready notice below. The turn-loop
  // persists real model text itself; nothing was saved on this path, so we
  // persist the synthesised reply here.
  // `isRuntimeBoundStop`, NOT `isContinuableRuntimeStop`: a stalled turn
  // (`no_progress`) is never auto-continued but still owes the user a reply.
  // Asking the continuation question here is what returned `text: null` and
  // produced a silent setup turn.
  // Lease lost: another runner owns the session. No synthesised reply, no
  // mission patch, no notice - every one of those is a write, and the draft
  // belongs to the new owner now. Reported as `lease_lost`, never as a Stop.
  if (result.stopReason === "lease_lost") {
    return {
      text: null,
      toolCallsMade: result.toolCallsMade,
      pendingApprovals: [],
      stopReason: "lease_lost",
      missionStatus: null,
    };
  }

  const boundHit = isRuntimeBoundStop(result.stopReason) && !result.text;
  const boundHitReply = isRuntimeBoundStop(result.stopReason)
    ? runtimeBoundExhaustedReply(result.stopReason, result.lastUnproductiveKind ?? null)
    : null;
  logger.info("engine.mission.setup_turn.timing", {
    sessionId,
    elapsedMs: Date.now() - startedAt,
    toolCallsMade: result.toolCallsMade,
    stopReason: result.stopReason,
    boundHit,
  });
  if (boundHit && boundHitReply !== null) {
    await appendMessage(
      sessionId,
      { role: "assistant", content: boundHitReply, timestamp: new Date().toISOString() },
      { source: "assistant", messageType: "mission_setup", visibility: "user" },
    );
  }

  // Apply mission patch from model response to draft (never from synthesised
  // text, never from text truncated by a user Stop — a partial patch could
  // corrupt the draft).
  let draftWasWritten = false;
  if (!boundHit && result.stopReason !== "user_stopped" && result.text && missionId) {
    const parsed = parseModelMissionOutput(result.text);
    if (parsed) {
      draftWasWritten = (await applyMissionPatch(missionId, parsed)).draftWasWritten;
    }
  }

  // Re-read mission status after potential patch. The DB state is the source
  // of truth; prose in the assistant response is not allowed to imply that a
  // mission can start unless the structured draft update made it ready.
  const latestSetupState = await getMissionSetupState(missionId);
  const missionStatus = (latestSetupState?.status ?? "draft") as MissionStatus;

  // `drafting → drafting-stalled` (see the state machine in `mission/setup.ts`).
  // The turn ran to completion, the draft is still incomplete, and NOTHING was
  // written - so `applyMissionPatch`'s emit-on-change stayed silent and the host
  // would otherwise see an unchanged row it cannot distinguish from progress.
  // Emit the absence explicitly so the mission surface can name the state and
  // offer an escape instead of spinning forever on MISSION PREPARING.
  //
  // Deliberately NOT emitted for `boundHit` or `user_stopped`: those already have
  // their own user-visible surfaces (the synthesised cap reply, the Stop the
  // user pressed), and calling them "stalled" on top would be a second,
  // contradictory explanation of the same event.
  if (
    !boundHit
    && result.stopReason !== "user_stopped"
    && !draftWasWritten
    && latestSetupState
    && latestSetupState.status !== "ready"
  ) {
    emitMissionUpdate({ sessionId, missionId, kind: "setup_no_progress" });
  }

  let text = boundHit ? boundHitReply : result.text;
  if (
    !boundHit
    && result.stopReason !== "user_stopped"
    && latestSetupState
    && latestSetupState.status !== "ready"
    && textSuggestsMissionStart(text)
  ) {
    const notice = formatMissionDraftNotReadyNotice(latestSetupState);
    text = text ? `${text}\n\n${notice}` : notice;
    await appendEngineMessage(
      sessionId,
      notice,
      {
        source: "engine",
        messageType: "mission_setup",
        visibility: "internal",
        payload: {
          missionId,
          status: latestSetupState.status,
          missingFields: latestSetupState.missingFields,
          correction: "db_not_ready_start_suggestion",
        },
      },
    );
  }

  return {
    text,
    toolCallsMade: result.toolCallsMade,
    pendingApprovals: [],
    stopReason: result.stopReason,
    missionStatus,
  };
}
