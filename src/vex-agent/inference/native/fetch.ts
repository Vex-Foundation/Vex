/**
 * The `fetch` a direct adapter's SDK client is built with: every request
 * refuses a redirect instead of following it, so a 30x can never move a keyed
 * request to another host. The key travels only in the SDK's own header.
 */

export function noRedirectFetch(base: typeof fetch = fetch): typeof fetch {
  const wrapped = (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) =>
    base(input, { ...init, redirect: "error" });
  return wrapped;
}

/** Default per-request deadline: the same 5 minutes the other transports allow. */
export const NATIVE_REQUEST_DEADLINE_MS = 300_000;

/** The caller's signal composed with a per-request deadline. */
export function withDeadline(
  callerSignal: AbortSignal | undefined,
  deadlineMs: number = NATIVE_REQUEST_DEADLINE_MS,
): { readonly signal: AbortSignal; readonly deadline: AbortSignal } {
  const deadline = AbortSignal.timeout(deadlineMs);
  return { signal: callerSignal === undefined ? deadline : AbortSignal.any([callerSignal, deadline]), deadline };
}
