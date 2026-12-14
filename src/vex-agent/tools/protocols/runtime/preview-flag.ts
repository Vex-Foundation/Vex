/**
 * A preview flag on a tool that has no preview is REFUSED, never ignored.
 *
 * `dryRun` is a runtime-reserved key accepted on every tool
 * (`./params.ts`), but only a tool whose mutation contract declares
 * `previewSupport` (`../mutation-matrix.ts`) has a `dryRun` branch that signs
 * nothing. Every other handler that can lead to a mutation ignores the key,
 * so a caller asking for a preview there would move funds while believing it
 * had only looked. The call is refused before any gate or handler runs; the
 * caller can drop the flag or use the tool's own preview or quote.
 *
 * WHICH TOOLS "LEAD TO A MUTATION" ({@link leadsToMutation}):
 *   - a mutating tool: its own handler signs;
 *   - a prepared-action source (`registry/prepared-action-sources.ts`): its
 *     result carries a follow-up the ENGINE dispatches itself, with no card in
 *     Full access and as a card for the real action in Restricted
 *     (`engine/core/turn-loop-tool-batch/prepared-follow-up.ts`). A
 *     `lighter.order.create.prepare` with `dryRun` would place a real order;
 *   - an `approval_prepare` tool: it prepares an action that is executed next.
 *     Today every protocol one is also a prepared-action source; the kind is
 *     read too so a new prepare tool is covered before its handoff is wired.
 * A read with no handoff ignores `dryRun` harmlessly and is left alone.
 *
 * `simulateOnly` needs no rule here: it is not reserved, so on a tool that
 * does not declare it the strict param boundary already refuses it by name.
 *
 * SCOPE: every permission mode and every dispatch (owner decision,
 * 2026-12-14).
 *   - Full access: the call would run, or its follow-up would, with no card.
 *   - Restricted: the call would raise a card showing the real action, and a
 *     person told "a practice run" could approve it as practice. The refusal
 *     lands before the approval gate, so no card is raised at all.
 *   - An approved resume (`approved: true`): a card raised before this rule,
 *     still pending with `dryRun` in its params, fails with this sentence
 *     instead of running for real. It is an ordinary failed tool result, so
 *     the approval settles as failed and a mission is not left waiting.
 * A tool with `previewSupport` keeps its real preview, unchanged.
 *
 * The internal tools (`WalletSendPrepare`, the wallet confirms, wrap and
 * transaction tools) follow the same rule in the dispatcher
 * (`dispatcher/protocol-route.ts`), with the same sentence.
 */

import type { ActionKind } from "../../taxonomy.js";
import { isPreparedActionFollowUpSource } from "../../registry/prepared-action-sources.js";
import { supportsPreview } from "../capture-validator.js";
import type { ProtocolToolManifest } from "../types.js";

/** Whether a successful call to this tool signs, or hands the engine something that will. */
export function leadsToMutation(tool: {
  readonly name: string;
  readonly mutating: boolean;
  readonly actionKind: ActionKind | undefined;
}): boolean {
  return tool.mutating
    || isPreparedActionFollowUpSource(tool.name)
    || tool.actionKind === "approval_prepare";
}

/** Whether the call asked for a preview: `dryRun` present with any value but `false`. */
export function requestsPreview(params: Record<string, unknown>): boolean {
  return params.dryRun !== undefined && params.dryRun !== false;
}

/** The refusal sentence, shared by protocol and internal tools. */
export function unsupportedPreviewFlagSentence(toolName: string, offersSimulateOnly: boolean): string {
  const simulation = offersSimulateOnly ? " Pass simulateOnly: true instead for a no-signing plan." : "";
  return `${toolName} does not support dryRun: on this tool dryRun would not stop anything, so Vex `
    + "refused the call and nothing was signed. Remove dryRun to run it for real, or use this tool's own "
    + `quote or preview first.${simulation}`;
}

/** The refusal sentence, or null when the call may proceed. */
export function unsupportedPreviewFlagRefusal(
  manifest: ProtocolToolManifest,
  params: Record<string, unknown>,
): string | null {
  if (!leadsToMutation({ name: manifest.toolId, mutating: manifest.mutating, actionKind: manifest.actionKind })) {
    return null;
  }
  if (!requestsPreview(params)) return null;
  if (supportsPreview(manifest.toolId)) return null;
  return unsupportedPreviewFlagSentence(
    manifest.toolId,
    manifest.params.some((param) => param.key === "simulateOnly"),
  );
}
