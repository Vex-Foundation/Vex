/**
 * A preview flag on a tool that has no preview is REFUSED, never ignored.
 *
 * `dryRun` is a runtime-reserved key accepted on every tool
 * (`./params.ts`), but only a tool whose mutation contract declares
 * `previewSupport` (`../mutation-matrix.ts`) has a `dryRun` branch that signs
 * nothing. Every other mutating handler ignores the key and executes for real,
 * so a caller asking for a preview there would move funds while believing it
 * had only looked. The call is refused before any gate or handler runs; the
 * caller can drop the flag or use the tool's own preview or quote.
 *
 * `simulateOnly` needs no rule here: it is not reserved, so on a tool that
 * does not declare it the strict param boundary already refuses it by name.
 *
 * SCOPE: every permission mode and every dispatch (owner decision,
 * 2026-12-14).
 *   - Full access: the call would run with no card.
 *   - Restricted: the call would raise a card showing the real action, and a
 *     person told "a practice run" could approve it as practice. The refusal
 *     lands before the approval gate, so no card is raised at all.
 *   - An approved resume (`approved: true`): a card raised before this rule,
 *     still pending with `dryRun` in its params, fails with this sentence
 *     instead of running for real. It is an ordinary failed tool result, so
 *     the approval settles as failed and a mission is not left waiting.
 * A tool with `previewSupport` keeps its real preview, unchanged.
 */

import { supportsPreview } from "../capture-validator.js";
import type { ProtocolToolManifest } from "../types.js";

/** The refusal sentence, or null when the call may proceed. */
export function unsupportedPreviewFlagRefusal(
  manifest: ProtocolToolManifest,
  params: Record<string, unknown>,
): string | null {
  if (!manifest.mutating) return null;
  if (params.dryRun === undefined || params.dryRun === false) return null;
  if (supportsPreview(manifest.toolId)) return null;
  const simulation = manifest.params.some((param) => param.key === "simulateOnly")
    ? " Pass simulateOnly: true instead for a no-signing plan."
    : "";
  return `${manifest.toolId} does not support dryRun: on this tool dryRun would not stop anything, so Vex `
    + "refused the call and nothing was signed. Remove dryRun to run it for real, or use this tool's own "
    + `quote or preview first.${simulation}`;
}
