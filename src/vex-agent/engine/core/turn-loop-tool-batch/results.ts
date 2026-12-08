/**
 * Result aggregation helpers — deferred-save transcript persistence and the
 * final outcome mapping for a processed tool batch.
 *
 * Extracted verbatim from `turn-loop-tool-batch.ts`. The orchestrator owns
 * the per-batch mutable state and the loop; this module owns the
 * post-loop persistence block (assistant save precedes tool-result saves)
 * and the discriminated-outcome mapping. Ordering is preserved bit-for-bit.
 */

import type { StopReason } from "../../types.js";
import type { Message, MessageMetadata } from "@vex-agent/db/repos/messages.js";
import type { ParsedToolCall } from "@vex-agent/inference/types.js";
import type { PendingUserForm } from "@vex-agent/tools/types.js";
import {
  appendMessage,
  appendMessagesUnderLease,
  type FencedAppendEntry,
} from "@vex-agent/engine/events/index.js";
import type { RunnerLeaseGuard } from "../../runtime/lease-guard.js";
import type { ExplorerRef } from "../explorer-refs.js";
import type { ToolDisplayStatus } from "../tool-display-status.js";
import { buildAssistantRow, saveAssistantMessage } from "../turn.js";
import { timePersist } from "../turn-loop/persist-timing.js";
import type { StopPayload, ToolBatchOutcome } from "./outcome.js";

/** Synthetic tool-result emitted for batch tool calls skipped after a `compact_committed` signal. */
export const BATCH_ABORTED_BY_COMPACT_OUTPUT =
  "batch_aborted_by_compact: the conversation was compacted while this batch was running, "
  + "so this tool call was not dispatched. Re-emit it on the next turn if it is still relevant.";

/**
 * Synthetic tool-result emitted for batch tool calls that were never
 * dispatched because the operator stopped the run mid-batch. Same pairing
 * contract as the compact drain: the persisted assistant message keeps the
 * FULL emitted batch in its `tool_calls` JSONB, so every call still has
 * exactly one result and the transcript stays balanced on reload.
 */
export const BATCH_ABORTED_BY_USER_STOP_OUTPUT =
  "batch_aborted_by_user_stop: the operator stopped the run before this tool call was dispatched. "
  + "It did NOT execute and had no effect.";

/**
 * Synthetic tool-result emitted for batch tool calls that were never dispatched
 * because the TURN's wall-clock slice expired mid-batch. Same pairing contract
 * as the other drains. Distinct from the deadline drain below because the
 * consequences differ: a slice is continued, a contract deadline is not.
 */
export const BATCH_ABORTED_BY_TIMEOUT_OUTPUT =
  "batch_aborted_by_timeout: the turn's wall-clock limit expired before this tool call was dispatched. "
  + "It did NOT execute and had no effect.";

/**
 * Synthetic tool-result emitted for batch tool calls that were never dispatched
 * because the mission's contract deadline passed mid-batch. The mission is over;
 * these calls must not be re-emitted.
 */
export const BATCH_ABORTED_BY_DEADLINE_OUTPUT =
  "batch_aborted_by_deadline: the mission's deadline passed before this tool call was dispatched. "
  + "It did NOT execute and had no effect.";

/**
 * Synthetic tool-result emitted for batch tool calls that were never dispatched
 * because the loop detector's FIRST strike landed earlier in the same batch.
 *
 * Same pairing contract as every other drain. It says "not dispatched" rather
 * than "cancelled" because the turn is not ending: the very next thing the
 * model reads is the correction cue, and a drain message implying the turn died
 * would contradict it.
 */
export const BATCH_ABORTED_BY_LOOP_CORRECTION_OUTPUT =
  "batch_aborted_by_loop_correction: a repeated tool call was detected earlier in this batch, "
  + "so this tool call was not dispatched. It did NOT execute and had no effect. Read the engine "
  + "correction that follows before deciding what to call next.";

/**
 * Synthetic tool-result for batch tool calls never dispatched because the loop
 * detector's SECOND strike ended the turn. Distinct from the correction drain
 * above because the consequence differs: nothing follows this one.
 */
export const BATCH_ABORTED_BY_TOOL_CALL_LOOP_OUTPUT =
  "batch_aborted_by_tool_call_loop: the turn was ended because the same tool call kept repeating, "
  + "so this tool call was not dispatched. It did NOT execute and had no effect.";

/**
 * Synthetic tool-result for a call that returned "approval required" onto a
 * run that had already gone terminal. The approval is auto-rejected in the
 * enqueue transaction; this keeps the call/result pairing intact.
 */
export const APPROVAL_AUTO_REJECTED_RUN_TERMINAL_OUTPUT =
  "approval_auto_rejected: this action required approval, but the mission run had already ended. "
  + "The approval was rejected automatically and the action did NOT execute.";

/**
 * Synthetic tool-result for a launch form that was drafted while the operator's
 * Stop was already in flight. The form is never shown and the turn is never
 * parked, so this call is answered here instead of by the resume — and it says
 * plainly that nothing was created, because the drafted intent still exists and
 * a model that assumed otherwise would tell the user they own a token.
 */
export const USER_FORM_ABANDONED_RUN_TERMINAL_OUTPUT =
  "user_form_abandoned: the launch form was drafted, but the run had already ended, so it was never "
  + "shown to the user. NOTHING was created and no funds moved. Do not retry it on this run.";

/**
 * The same arm for a question: the operator's Stop landed while AskUser was
 * drafting it, so it was never shown and its row was removed with the park.
 * The user gave no answer, and the result says so.
 */
export const ASK_USER_ABANDONED_STOPPED_OUTPUT =
  "ask_user_abandoned: the question was never shown to the user, because the session was stopped. "
  + "The user gave no answer. This is not approval of any action. Do not ask again on this turn.";

/**
 * Synthetic tool-result for a call that returned "approval required" while the
 * operator's Stop was already in flight. No approval row is created at all —
 * enqueueing one would park a live, approvable action on a run that is about
 * to go terminal. Keeps the call/result pairing intact.
 */
export const APPROVAL_SKIPPED_BY_USER_STOP_OUTPUT =
  "approval_skipped_by_user_stop: this action required approval, but the operator stopped the run "
  + "while the call was in flight. No approval was created and the action did NOT execute.";

/**
 * Synthetic tool-result for batch tool calls never dispatched because this
 * runner's session lease was lost mid-batch (another runner took the session
 * over). Distinct from the Stop drain: nobody asked the run to end. These rows
 * land only when the lease was released rather than taken over - after a
 * takeover the fence refuses the whole batch write.
 */
export const BATCH_ABORTED_BY_LEASE_LOST_OUTPUT =
  "batch_aborted_by_lease_lost: this runner lost the session lease before this tool call was "
  + "dispatched. It did NOT execute and had no effect.";

/**
 * Synthetic tool-result for a call that returned "approval required" after the
 * lease was lost. No approval row is created: parking an approvable action on
 * a session another runner now owns is exactly what the fence prevents.
 */
export const APPROVAL_SKIPPED_BY_LEASE_LOST_OUTPUT =
  "approval_skipped_by_lease_lost: this action required approval, but this runner lost the "
  + "session lease while the call was in flight. No approval was created and the action did NOT execute.";

/**
 * Result for a call that WAS dispatched and then cancelled mid-flight by the
 * operator's Stop. Distinct from every drain above, which describe calls that
 * never started: this one really ran, so `dispatchTool` stamps its `durationMs`.
 *
 * The closing sentence is a truth claim about money and it is provable, not
 * hopeful: the sign→broadcast→persist modules take no abort signal at all, so a
 * signal-driven cancellation cannot originate inside one
 * (`src/__tests__/vex-agent/tools/never-interrupt-no-abort-signal.test.ts`).
 *
 * Emitted ONLY for an `AbortError` on a context whose signal is aborted — a
 * deadline breach is a `TimeoutError` and must keep saying "timed out".
 */
export const TOOL_ABORTED_BY_USER_STOP_OUTPUT =
  "tool_aborted_by_user_stop: the operator stopped the run while this tool call was "
  + "running. It was cancelled mid-flight and did NOT complete. Nothing was signed or "
  + "broadcast by this call.";

export interface ExecutedResult {
  toolCallId: string;
  toolName: string;
  output: string;
  success: boolean;
  /** Coherent explorer refs derived from the tool's `result.data` at dispatch. */
  explorerRefs: readonly ExplorerRef[];
  /**
   * Wall-clock dispatch duration, present ONLY for entries that actually ran
   * (`ToolResult.durationMs`). Synthetic entries — compact-drained calls,
   * never-dispatched calls — leave it undefined; never `0`.
   */
  durationMs?: number;
  /**
   * DISPLAY-only status derived from the tool result's structured `data`
   * (`deriveToolDisplayStatus`). Present ONLY for an ambiguous broadcast
   * (`data.status === "pending"`); absent otherwise. It never changes what the
   * model sees — `success` above stays authoritative for the model — it only
   * lets the desktop app render "Pending" instead of a red "Failed" on the row
   * whose own prose says the tx is pending.
   */
  displayStatus?: ToolDisplayStatus;
}

/**
 * DEFERRED SAVE: assistant message (canonical calls only) precedes the
 * tool-result saves. Mutates `liveMessages` directly — matches the
 * pre-extraction site where the mutation lived inline.
 */
export async function persistBatchTranscript(args: {
  readonly sessionId: string;
  readonly content: string | null;
  readonly executedCalls: ParsedToolCall[];
  readonly executedResults: ExecutedResult[];
  /** MUTATED: pushed with assistant message + tool result messages. */
  readonly liveMessages: Message[];
  /**
   * True ONLY for the synthetic prepared-action follow-up call the engine
   * dispatches itself (never model output — see
   * `dispatchPreparedActionFollowUp`). Stamps transcript provenance so the
   * assistant-role row is never mistaken for real model output.
   */
  readonly systemOriginated?: boolean;
  /** Provider reasoning trace for the turn that emitted these calls. */
  readonly reasoning?: string | null;
  /**
   * The lease this runner holds. When present the assistant row and every
   * tool result are written in ONE fenced transaction - all or nothing, so a
   * takeover can never leave a tool_call without its result, and a stale
   * runner's batch affects zero rows. Absent ⇒ written exactly as before.
   */
  readonly leaseGuard?: RunnerLeaseGuard;
}): Promise<void> {
  const { sessionId, content, executedCalls, executedResults, liveMessages } = args;

  if (args.leaseGuard !== undefined) {
    await persistBatchTranscriptUnderLease(args, args.leaseGuard);
    return;
  }

  // ── DEFERRED SAVE: assistant message with canonical calls only ──
  await saveAssistantMessage(sessionId, content, executedCalls, {
    systemOriginated: args.systemOriginated,
    reasoning: args.reasoning ?? null,
  });

  liveMessages.push({
    role: "assistant",
    content: content ?? "",
    toolCalls: executedCalls.map((tc) => ({
      id: tc.id,
      command: tc.name,
      args: tc.arguments,
    })),
    timestamp: new Date().toISOString(),
  });

  // Save tool results (only for fully-executed, non-approval calls). Every
  // tool output is persisted VERBATIM and inline: the externalisation
  // mechanism (tool output blobs + a stub in the transcript) was removed —
  // the model could not tell what to look for inside a blob, so full output
  // in context beats blobbing.
  //
  // `metadata.payload` is the ONLY part of MessageMetadata that reaches the
  // `messages.metadata` JSONB column (see db/repos/messages/write.ts), so
  // `explorerRefs` lives under payload — the desktop app reads it as the
  // column's top-level `metadata -> 'explorerRefs'`. Omitted entirely when
  // empty so ref-less rows carry no extra JSONB.
  // `durationMs` rides the same payload and surfaces as `metadata ->
  // 'durationMs'`. Omitted when the entry never executed — an absent key
  // reads as "unknown", a `0` would read as "instant", which would be false.
  // `displayStatus` rides it too and surfaces as `metadata -> 'displayStatus'`.
  // Omitted unless the result was an ambiguous broadcast; it is a DISPLAY axis
  // only and never contradicts `success`, which stays the model's truth.
  for (const {
    toolCallId,
    output,
    success,
    explorerRefs,
    durationMs,
    displayStatus,
  } of executedResults) {
    const metadata: MessageMetadata = {
      source: "tool",
      messageType: "tool_result",
      visibility: "internal",
      payload: {
        success,
        ...(explorerRefs.length > 0 ? { explorerRefs } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(displayStatus !== undefined ? { displayStatus } : {}),
      },
    };

    // Timed toward the enclosing turn's `persist_ms`; same await, same failure.
    await timePersist(() => appendMessage(
      sessionId,
      { role: "tool", content: output, toolCallId, timestamp: new Date().toISOString() },
      metadata,
    ));

    liveMessages.push({
      role: "tool",
      content: output,
      toolCallId,
      timestamp: new Date().toISOString(),
      metadata,
    });
  }
}

function toolResultMetadata(result: ExecutedResult): MessageMetadata {
  return {
    source: "tool",
    messageType: "tool_result",
    visibility: "internal",
    payload: {
      success: result.success,
      ...(result.explorerRefs.length > 0 ? { explorerRefs: result.explorerRefs } : {}),
      ...(result.durationMs !== undefined ? { durationMs: result.durationMs } : {}),
      ...(result.displayStatus !== undefined ? { displayStatus: result.displayStatus } : {}),
    },
  };
}

/**
 * Fenced twin of the loop in `persistBatchTranscript`: same rows, same order,
 * same `liveMessages` pushes, but ONE transaction conditional on the claim.
 * A refusal writes nothing and does not throw; the live tape is still pushed
 * so the in-memory state matches what the model saw, and the loop ends on
 * `lease_lost` before it is used again.
 */
async function persistBatchTranscriptUnderLease(
  args: Parameters<typeof persistBatchTranscript>[0],
  guard: RunnerLeaseGuard,
): Promise<void> {
  const entries: FencedAppendEntry[] = [];
  const assistant = buildAssistantRow(args.content, args.executedCalls, {
    systemOriginated: args.systemOriginated,
    reasoning: args.reasoning ?? null,
  });
  if (assistant !== null) entries.push(assistant);
  const toolRows = args.executedResults.map((result) => ({
    msg: {
      role: "tool" as const,
      content: result.output,
      toolCallId: result.toolCallId,
      timestamp: new Date().toISOString(),
    },
    metadata: toolResultMetadata(result),
  }));
  entries.push(...toolRows);

  await timePersist(() =>
    appendMessagesUnderLease(args.sessionId, entries, guard, "tool_batch_transcript"));

  args.liveMessages.push({
    role: "assistant",
    content: args.content ?? "",
    toolCalls: args.executedCalls.map((tc) => ({
      id: tc.id,
      command: tc.name,
      args: tc.arguments,
    })),
    timestamp: new Date().toISOString(),
  });
  for (const row of toolRows) {
    args.liveMessages.push({ ...row.msg, metadata: row.metadata });
  }
}

/** Map the resolved per-batch state onto the discriminated `ToolBatchOutcome`. */
export function mapBatchOutcome(args: {
  readonly batchStopReason: StopReason | null;
  readonly batchStopOutput: string | null;
  readonly batchStopPayload: StopPayload | undefined;
  readonly compactCommittedThisBatch: boolean;
  readonly approvalId: string | null;
  /** Set iff the batch stopped on a parked human form (§C3b). */
  readonly userForm?: PendingUserForm | null;
  readonly toolCallsExecuted: number;
  readonly lastText: string | null;
}): ToolBatchOutcome {
  const {
    batchStopReason,
    batchStopOutput,
    batchStopPayload,
    compactCommittedThisBatch,
    approvalId,
    userForm,
    toolCallsExecuted,
    lastText,
  } = args;

  if (batchStopReason === "approval_required") {
    // Helper invariant: approval_required path always set approvalId before break.
    if (approvalId === null) {
      throw new Error("turn-loop-tool-batch: approval_required without approvalId");
    }
    return {
      kind: "approval_break",
      pendingApprovalId: approvalId,
      toolCallsExecuted,
      lastText,
    };
  }
  if (batchStopReason === "user_form_required") {
    // Same helper invariant as the approval arm: the path that sets this reason
    // always names the form the resume must answer.
    if (!userForm) {
      throw new Error("turn-loop-tool-batch: user_form_required without a form");
    }
    return {
      kind: "user_form_pause",
      form: userForm,
      toolCallsExecuted,
      lastText,
    };
  }
  if (batchStopReason === "waiting_for_wake") {
    return {
      kind: "waiting_for_wake",
      text: batchStopOutput ?? lastText,
      stopPayload: batchStopPayload ?? {},
      toolCallsExecuted,
      lastText,
    };
  }
  if (batchStopReason === "plan_acceptance_required") {
    return {
      kind: "plan_acceptance_pause",
      text: batchStopOutput ?? lastText,
      stopPayload: batchStopPayload ?? {},
      toolCallsExecuted,
      lastText,
    };
  }
  if (batchStopReason) {
    return {
      kind: "engine_stop",
      stopReason: batchStopReason,
      text: batchStopOutput ?? lastText,
      stopPayload: batchStopPayload,
      toolCallsExecuted,
      lastText,
    };
  }

  if (compactCommittedThisBatch) {
    return { kind: "compact_committed", toolCallsExecuted, lastText };
  }

  return { kind: "normal_complete", toolCallsExecuted, lastText };
}
