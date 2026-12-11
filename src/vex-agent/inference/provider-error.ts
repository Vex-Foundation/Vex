/**
 * The provider-neutral error signal every inference provider attaches to the
 * errors it throws, and the bounded vocabularies used to read it.
 *
 * A provider normalizes its own transport errors (OpenRouter does it in
 * `openrouter/errors.ts`) into a plain `Error` carrying lean, non-enumerable
 * own-properties: `status`/`statusCode`, `errorClass`, `errorType`,
 * `retryAfterSeconds`, `causeCode`, and `providerName`. Callers outside the
 * inference layer (the mission classifier, the error channel) read those
 * properties through this module, so they never import a provider's
 * internals to understand an error.
 *
 * `providerName` is the display name of the backend that raised the error
 * ("OpenRouter", "Vex Inference"), so a rejected key, exhausted credit or rate
 * limit can say which account to check.
 *
 * Own-properties only: nothing here reads or attaches `.cause`, because a
 * serializer walking `.cause` could re-leak the raw provider body, headers or
 * PII the normalizer exists to drop.
 */

/**
 * Closed set of error class names a provider may report as `errorClass`.
 *
 * Today this is the complete set of concrete classes exported by
 * `@openrouter/sdk/esm/models/errors/index.d.ts` (v1.1.13), minus the abstract
 * `HTTPClientError` base: 15 status-mapped response errors, the base +
 * default fallback, 2 validation errors, and 5 status-less transports.
 *
 * CLOSED, unlike `errorType`. Class names are our compile-time dependency, not
 * a provider-controlled response field, so an unknown name is rejected rather
 * than carried verbatim. That keeps the value safe to put on the IPC boundary
 * as a bounded code the renderer can map to copy.
 */
export const INFERENCE_ERROR_CLASSES: ReadonlySet<string> = new Set([
  // 15 status-mapped response errors
  "BadRequestResponseError",
  "UnauthorizedResponseError",
  "PaymentRequiredResponseError",
  "ForbiddenResponseError",
  "NotFoundResponseError",
  "RequestTimeoutResponseError",
  "ConflictResponseError",
  "PayloadTooLargeResponseError",
  "UnprocessableEntityResponseError",
  "TooManyRequestsResponseError",
  "InternalServerResponseError",
  "BadGatewayResponseError",
  "ServiceUnavailableResponseError",
  "EdgeNetworkTimeoutResponseError",
  "ProviderOverloadedResponseError",
  // base + the real catch-all for any other 4XX/5XX
  "OpenRouterError",
  "OpenRouterDefaultError",
  // validation: "the provider answered, we could not read it"
  "ResponseValidationError",
  "SDKValidationError",
  // transport: status-less, distinguished ONLY by name
  "UnexpectedClientError",
  "InvalidRequestError",
  "RequestAbortedError",
  "RequestTimeoutError",
  "ConnectionError",
]);

/**
 * Cap for the enum-shaped labels. The longest member shipped in the installed
 * OpenRouter SDK is `unsupported_image_format` (24); 64 admits a plausible new
 * member and nothing resembling a message body.
 */
const MAX_LABEL_LENGTH = 64;

function boundedLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_LABEL_LENGTH) return null;
  return trimmed;
}

/**
 * A provider's canonical error type (OpenRouter's `ApiErrorType` off a
 * mid-stream error chunk). An OPEN enum, carried verbatim within the label
 * cap; `null` when absent or unusable. Any consumer that switches on it needs
 * a total default branch.
 */
export function boundedErrorType(value: unknown): string | null {
  return boundedLabel(value);
}

/** A member of {@link INFERENCE_ERROR_CLASSES}, or `null`. */
export function boundedErrorClassName(value: unknown): string | null {
  return typeof value === "string" && INFERENCE_ERROR_CLASSES.has(value) ? value : null;
}

/** The provider display name, bounded like every other label; `null` when unusable. */
export function boundedProviderDisplayName(value: unknown): string | null {
  return boundedLabel(value);
}

/**
 * Attach the name of the provider that raised `target` as a LEAN,
 * NON-ENUMERABLE own-property (`providerName`), the same idiom as the status
 * and class attachers. No-op for an unusable name. Returns the same Error.
 */
export function attachProviderName(target: Error, providerName: string): Error {
  const bounded = boundedProviderDisplayName(providerName);
  if (bounded === null) return target;
  Object.defineProperty(target, "providerName", {
    value: bounded,
    enumerable: false,
    writable: false,
    configurable: true,
  });
  return target;
}

function ownField(err: Error, key: string): unknown {
  if (!Object.prototype.hasOwnProperty.call(err, key)) return undefined;
  return Reflect.get(err, key);
}

/** The provider-neutral signals read off a thrown inference error. */
export interface ProviderErrorSignal {
  /** Display name of the provider that raised the error, when it said. */
  readonly providerName: string | null;
  /** HTTP status, when the failure had one. */
  readonly status: number | null;
  /** Member of {@link INFERENCE_ERROR_CLASSES}, or `null`. */
  readonly errorClass: string | null;
  /** Open-enum provider error type, bounded. */
  readonly errorType: string | null;
  /** Provider retry hint in whole seconds. */
  readonly retryAfterSeconds: number | null;
}

const EMPTY_SIGNAL: ProviderErrorSignal = {
  providerName: null,
  status: null,
  errorClass: null,
  errorType: null,
  retryAfterSeconds: null,
};

/**
 * Read the provider-neutral signal off an unknown thrown value. Own-properties
 * only, each re-validated through the same bounds the provider applied, so an
 * arbitrary thrown value cannot widen what reaches a log or the IPC boundary.
 */
export function readProviderErrorSignal(err: unknown): ProviderErrorSignal {
  if (!(err instanceof Error)) return EMPTY_SIGNAL;
  const status = ownField(err, "status") ?? ownField(err, "statusCode");
  const retryAfter = ownField(err, "retryAfterSeconds");
  return {
    providerName: boundedProviderDisplayName(ownField(err, "providerName")),
    status: typeof status === "number" && Number.isFinite(status) ? status : null,
    errorClass: boundedErrorClassName(ownField(err, "errorClass")),
    errorType: boundedErrorType(ownField(err, "errorType")),
    retryAfterSeconds:
      typeof retryAfter === "number" && Number.isInteger(retryAfter) && retryAfter > 0
        ? retryAfter
        : null,
  };
}

/**
 * Mark an error raised AFTER the request may have reached the vendor (it was
 * sent, or a connection dropped without saying how far it got). Such a call
 * may already be billed, so no layer may answer it by sending the same request
 * again: the stream consumer's buffered fallback reads this mark and lets the
 * error propagate instead. Lean, non-enumerable, like the other signals.
 */
export function attachRequestMayHaveRun(target: Error): Error {
  Object.defineProperty(target, "requestMayHaveRun", {
    value: true,
    enumerable: false,
    writable: false,
    configurable: true,
  });
  return target;
}

/** True when `err` carries the {@link attachRequestMayHaveRun} mark. */
export function requestMayHaveRun(err: unknown): boolean {
  return err instanceof Error && ownField(err, "requestMayHaveRun") === true;
}

/**
 * Why a failed call provably charged nothing, as the key failover names it
 * (`OwnKeyFallbackReason` in `inference-notice-bus.ts`; repeated here as a
 * closed set so this module stays free of the notice bus).
 */
export const NO_CHARGE_REASONS = ["key_refused", "no_credit", "rate_limited", "unavailable", "unreachable"] as const;
export type NoChargeReason = (typeof NO_CHARGE_REASONS)[number];

/**
 * Mark `target` as a failure the provider answered with an error status
 * BEFORE any output streamed, for a vendor whose API does not bill such a
 * call. Set only by a direct adapter that knows its vendor's billing (the
 * Anthropic adapter on a 5xx before the stream opened); the key failover
 * (`key-failover.ts` `noChargeFailure`) reads it before its own status table.
 * Lean and non-enumerable, like the other signals.
 */
export function attachNoChargeReason(target: Error, reason: NoChargeReason): Error {
  Object.defineProperty(target, "noChargeReason", {
    value: reason,
    enumerable: false,
    writable: false,
    configurable: true,
  });
  return target;
}

/** The {@link attachNoChargeReason} mark on `err`, or `null`. */
export function noChargeReasonOf(err: unknown): NoChargeReason | null {
  if (!(err instanceof Error)) return null;
  const value = ownField(err, "noChargeReason");
  return (NO_CHARGE_REASONS as readonly unknown[]).includes(value) ? (value as NoChargeReason) : null;
}
