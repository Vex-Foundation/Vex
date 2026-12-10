/**
 * Gemini thought signatures, handed back within the live tool loop.
 *
 * A Gemini 3 model returns an opaque `thoughtSignature` on the function-call
 * parts of a response, and requires it back on those parts while the same
 * turn's tool loop continues; without it the request is refused. The turn
 * loop's replay store (`engine/core/turn-loop/reasoning-replay-store.ts`)
 * keeps this payload for one run and puts it back on the matching assistant
 * tool-call message; `params.ts` reads it here and nowhere else.
 *
 * The payload is opaque and memory-only, like OpenRouter's: its JSON form and
 * its `util.inspect` form print a count, never a signature, so an accidental
 * log line cannot carry one. It is never persisted.
 */

import { inspect } from "node:util";

import type { ReasoningReplayPayload } from "../types.js";

/** Per-round cap (UTF-8 bytes); a round above it goes without replay. */
export const MAX_GEMINI_REPLAY_BYTES = 256 * 1024;

/**
 * The documented stand-in for a signature that is not available (a call
 * written by another model or provider, or a run the replay could not cover).
 * Google documents it for exactly that case; it skips the signature check for
 * that call only.
 */
export const SKIP_THOUGHT_SIGNATURE = "skip_thought_signature_validator";

export class GeminiReasoningReplay implements ReasoningReplayPayload {
  readonly #signatures: ReadonlyMap<string, string>;
  readonly detailCount: number;
  readonly byteLength: number;

  constructor(signatures: ReadonlyMap<string, string>, byteLength: number) {
    this.#signatures = new Map(signatures);
    this.detailCount = signatures.size;
    this.byteLength = byteLength;
  }

  /** The signature the model gave the call `callId`, or `undefined`. */
  signatureFor(callId: string): string | undefined {
    return this.#signatures.get(callId);
  }

  toJSON(): string {
    return `[reasoning replay: ${this.detailCount} details]`;
  }

  [inspect.custom](): string {
    return this.toJSON();
  }
}

/** The signatures of one response, sealed, or `undefined` when there are none or too many bytes. */
export function sealGeminiReplay(signatures: ReadonlyMap<string, string>): GeminiReasoningReplay | undefined {
  if (signatures.size === 0) return undefined;
  let bytes = 0;
  for (const [id, signature] of signatures) bytes += Buffer.byteLength(id, "utf8") + Buffer.byteLength(signature, "utf8");
  if (bytes > MAX_GEMINI_REPLAY_BYTES) return undefined;
  return new GeminiReasoningReplay(signatures, bytes);
}

export function geminiReplayOf(payload: ReasoningReplayPayload | undefined): GeminiReasoningReplay | null {
  return payload instanceof GeminiReasoningReplay ? payload : null;
}
