/**
 * Session routing, asked of the provider.
 *
 * OpenRouter can move a session onto a sibling endpoint of the same model when
 * the pinned one runs out of capacity, and that endpoint has its own price and
 * context window. Every caller that prices, bands or routes a session's
 * request needs the session's CURRENT endpoint, not the operator's pin. This
 * module is how they ask, without knowing which provider they hold.
 *
 * Built on the optional `sessionRouting` hook (`types.ts`). A provider without
 * the hook routes upstream itself, so the session's config passes through
 * unchanged, nothing is switched, and there is nothing to clear.
 *
 * Callers that hold a provider through a loose structural interface (the
 * memory judge, the compaction branches) pass it as-is: the hook is found by
 * shape and validated, so a test double without one behaves like a provider
 * without one.
 */

import type { InferenceConfig, SessionRoutingHook } from "./types.js";

function isSessionRoutingHook(value: unknown): value is SessionRoutingHook {
  if (typeof value !== "object" || value === null) return false;
  return (
    typeof Reflect.get(value, "resolve") === "function" &&
    typeof Reflect.get(value, "switchedEndpointTag") === "function" &&
    typeof Reflect.get(value, "clear") === "function"
  );
}

/** The provider's session routing hook, or `null` when it has none. */
export function sessionRoutingOf(provider: object): SessionRoutingHook | null {
  const hook: unknown = Reflect.get(provider, "sessionRouting");
  return isSessionRoutingHook(hook) ? hook : null;
}

/**
 * The session's current effective config. `routing` overrides the provider's
 * own hook (a test seam); absent, the provider's hook is used, and a provider
 * without one returns `config` unchanged. A call with no session is a
 * background one-shot and is never routed.
 */
export async function resolveSessionConfig(
  provider: object,
  config: InferenceConfig,
  sessionId: string | null,
  routing?: SessionRoutingHook,
): Promise<InferenceConfig> {
  if (sessionId === null) return config;
  const hook = routing ?? sessionRoutingOf(provider);
  if (hook === null) return config;
  return hook.resolve(config, sessionId);
}

/**
 * The endpoint the session switched to on `model`, read synchronously, or
 * `null` when it has not switched or the provider has no session routing.
 */
export function switchedEndpointTag(
  provider: object,
  sessionId: string,
  model: string,
): string | null {
  return sessionRoutingOf(provider)?.switchedEndpointTag(sessionId, model) ?? null;
}

/** Drop the provider's in-memory routing state for one session and model. */
export function clearSessionRouting(provider: object, sessionId: string, model: string): void {
  sessionRoutingOf(provider)?.clear(sessionId, model);
}
