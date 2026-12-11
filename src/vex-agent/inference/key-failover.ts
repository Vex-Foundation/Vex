/**
 * Key failover: a chat turn that the default key cannot serve moves to the
 * user's next verified key, then (only when the user turned Fallback on) to
 * Vex Inference, and says so. Mirrors VEX Cloud's `withFallback`
 * (`packages/llm/src/fallback.ts`), narrowed by Desktop's money rules.
 *
 * WHEN A TURN MOVES. Only on a failure that GUARANTEES nothing was charged,
 * and only before the member produced its first chunk:
 *
 *   - the provider refused the call: 401 or 403 (the key), 402 (no credit),
 *     429 (rate or quota exhausted), 503 or 529 (unavailable, overloaded).
 *     A status is the provider's answer to a call it did not run;
 *   - the provider could not be reached at all: a connection error whose
 *     errno says no connection was made (refused, no such host, no route)
 *     and that the transport did not mark as possibly sent.
 *
 * One more case, set by a direct adapter that knows its vendor's billing:
 *   - the Anthropic API answered 500, 502 or 504 before any output streamed.
 *     The adapter marks such a failure (`attachNoChargeReason`), because the
 *     Messages API does not bill a request that returns an error status.
 *
 * Everything else goes to the caller exactly as thrown: a 400, any other 500
 * or 502 (the vendor may have started the work), a timeout, a dropped
 * connection, a user Stop, and ANY failure after the first chunk (the user
 * saw part of an answer, or a tool call may have been asked for). The same
 * request is never sent twice to the same key: each member is tried at most
 * once per call, and the transports' own never-resend guarantee is untouched.
 *
 * MISSIONS NEVER MOVE. A mission runs on the model its contract froze
 * (`engine/mission/model.ts`: "a run NEVER runs on another model"), so a call
 * that belongs to a mission run goes to the default key alone.
 *
 * Background one-shots (`chatCompletionSimple`) also stay on the default:
 * they are built fresh by `createProviderFromEnv` and never wrapped.
 *
 * SAYING SO. A turn a backup served raises an `own_key_fallback` notice on its
 * session, and the turn's usage row is priced and labelled with the backup
 * that answered (`sessionRouting.resolve` hands the served config back to the
 * turn, the same seam the endpoint failover uses).
 *
 * A CHAT'S CHOSEN KEY is a primary too (`chosen-source.ts`): the same chain,
 * built with the default key first behind it, and its notice says the chat's
 * key refused (`fromChosenKey`), not the default.
 */

import logger from "@utils/logger.js";
import { isAbortError } from "@utils/cancellation.js";
import { isInferenceTimeout } from "./attempt-timing.js";
import { emitOwnKeyFallbackNotice, type OwnKeyFallbackReason } from "./inference-notice-bus.js";
import { noChargeReasonOf, readProviderErrorSignal, requestMayHaveRun } from "./provider-error.js";
import { sessionRoutingOf } from "./session-routing.js";
import type {
  InferenceConfig,
  InferenceProvider,
  InferenceRequestContext,
  InferenceResponse,
  InferenceUsage,
  ModelInfo,
  ProviderBalance,
  ProviderMessage,
  RequestBodyMeasureArgs,
  RequestCost,
  SessionRoutingHook,
  StreamChunk,
  ToolDefinition,
} from "./types.js";

/** Statuses that mean the provider refused the call before running it. */
const NO_CHARGE_STATUS: ReadonlyMap<number, OwnKeyFallbackReason> = new Map([
  [401, "key_refused"],
  [403, "key_refused"],
  [402, "no_credit"],
  [429, "rate_limited"],
  [503, "unavailable"],
  [529, "unavailable"],
]);

/** Errno codes that mean no connection was ever made, so nothing was sent. */
const NOT_SENT_CAUSE_CODES: ReadonlySet<string> = new Set([
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
]);

function causeCodeOf(err: Error): string | null {
  if (!Object.prototype.hasOwnProperty.call(err, "causeCode")) return null;
  const value: unknown = Reflect.get(err, "causeCode");
  return typeof value === "string" ? value : null;
}

/**
 * Why `err` guarantees the call was not charged, or `null` when it does not
 * (and the turn must not move).
 */
export function noChargeFailure(err: unknown): OwnKeyFallbackReason | null {
  if (!(err instanceof Error)) return null;
  if (isAbortError(err) || isInferenceTimeout(err)) return null;
  const marked = noChargeReasonOf(err);
  if (marked !== null) return marked;
  const signal = readProviderErrorSignal(err);
  if (signal.status !== null) return NO_CHARGE_STATUS.get(signal.status) ?? null;
  if (requestMayHaveRun(err)) return null;
  const cause = causeCodeOf(err);
  return cause !== null && NOT_SENT_CAUSE_CODES.has(cause) ? "unreachable" : null;
}

/** Read each time: a Stop can land while a member is being prepared. */
function aborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

/** One provider the chain may move a turn to. */
export interface FailoverMember {
  readonly provider: InferenceProvider;
  /** "Your OpenAI key", "Vex Inference": how the notice names it. */
  readonly label: string;
}

/** What one served request leaves behind for pricing and the usage row. */
interface ServedBy {
  readonly requested: InferenceConfig;
  readonly served: InferenceConfig;
}

/** The turn-scoped fields of `requested` carried onto a member's own config. */
function memberConfig(own: InferenceConfig, requested: InferenceConfig): InferenceConfig {
  const effort = requested.reasoningEffort;
  const supported =
    effort !== undefined &&
    own.supportsReasoningEffort &&
    (own.reasoningSupport == null || own.reasoningSupport.efforts.includes(effort));
  return {
    ...own,
    ...(supported ? { reasoningEffort: effort } : {}),
  };
}

/** A message list without reasoning replay: a payload belongs to the provider that made it. */
function withoutReplay(messages: ProviderMessage[]): ProviderMessage[] {
  return messages.map((message) => {
    if (message.reasoningReplay === undefined) return message;
    const { reasoningReplay: _dropped, ...rest } = message;
    return rest;
  });
}

function chunkWithoutReplay(chunk: StreamChunk): StreamChunk {
  if (chunk.reasoningReplay === undefined) return chunk;
  const { reasoningReplay: _dropped, ...rest } = chunk;
  return rest;
}

/**
 * The default provider with the user's backup keys (and Vex Inference, when
 * Fallback is on) behind it. Every read (config, catalogue, cost, balance) is
 * the default's; only a turn's conversational call may move.
 */
export class KeyFailoverProvider implements InferenceProvider {
  readonly id: string;
  readonly displayName: string;
  readonly sessionRouting: SessionRoutingHook;

  /** The last request each session sent, when a backup served it. */
  private readonly served = new Map<string, ServedBy>();
  /** Which member owns a served config, so its cost is priced by that member. */
  private readonly owners = new WeakMap<InferenceConfig, InferenceProvider>();

  constructor(
    private readonly primary: InferenceProvider,
    private readonly backups: readonly FailoverMember[],
    /** The primary is a chat's chosen key, not the account's default. */
    private readonly primaryIsChosenKey = false,
  ) {
    this.id = primary.id;
    this.displayName = primary.displayName;
    const primaryRouting = sessionRoutingOf(primary);
    this.sessionRouting = {
      resolve: async (config, sessionId) => {
        const last = this.served.get(sessionId);
        if (last !== undefined && last.requested.model === config.model && last.requested.provider === config.provider) {
          return last.served;
        }
        return primaryRouting === null ? config : primaryRouting.resolve(config, sessionId);
      },
      switchedEndpointTag: (sessionId, model) => primaryRouting?.switchedEndpointTag(sessionId, model) ?? null,
      clear: (sessionId, model) => {
        this.served.delete(sessionId);
        primaryRouting?.clear(sessionId, model);
      },
    };
  }

  /** How many providers stand behind the default (for logs and tests). */
  get backupCount(): number {
    return this.backups.length;
  }

  loadConfig(options?: { readonly model?: string }): Promise<InferenceConfig | null> {
    return this.primary.loadConfig(options);
  }

  describeModel(model: string): Promise<ModelInfo | null> {
    return this.primary.describeModel(model);
  }

  measureRequestBodyBytes(args: RequestBodyMeasureArgs): number | null {
    return this.primary.measureRequestBodyBytes?.(args) ?? null;
  }

  replaysReasoningFor(model: string): boolean {
    return this.primary.replaysReasoningFor?.(model) ?? false;
  }

  getBalance(): Promise<ProviderBalance | null> {
    return this.primary.getBalance();
  }

  calculateCost(usage: InferenceUsage, config: InferenceConfig): RequestCost {
    return (this.owners.get(config) ?? this.primary).calculateCost(usage, config);
  }

  chatCompletionSimple(
    messages: ProviderMessage[],
    config: InferenceConfig,
    responseFormat?: unknown,
    signal?: AbortSignal,
  ): Promise<{ content: string; usage: InferenceUsage }> {
    return this.primary.chatCompletionSimple(messages, config, responseFormat, signal);
  }

  /** Whether this call may move at all: a session turn, never a mission's. */
  private mayMove(context: InferenceRequestContext | undefined): context is InferenceRequestContext {
    return context !== undefined && context.missionRunId === null && this.backups.length > 0;
  }

  private notePrimary(context: InferenceRequestContext | undefined): void {
    if (context !== undefined) this.served.delete(context.sessionId);
  }

  private async backupConfig(member: FailoverMember, requested: InferenceConfig): Promise<InferenceConfig | null> {
    try {
      const own = await member.provider.loadConfig();
      return own === null ? null : memberConfig(own, requested);
    } catch (cause) {
      logger.warn("inference.key_failover.member_config_failed", {
        member: member.provider.displayName,
        error: cause instanceof Error ? cause.name : typeof cause,
      });
      return null;
    }
  }

  private noteBackup(
    context: InferenceRequestContext,
    member: FailoverMember,
    requested: InferenceConfig,
    served: InferenceConfig,
    reason: OwnKeyFallbackReason,
  ): void {
    this.served.set(context.sessionId, { requested, served });
    this.owners.set(served, member.provider);
    logger.info("inference.key_failover.served_by_backup", {
      sessionId: context.sessionId,
      provider: this.primary.id,
      model: requested.model,
      servedProvider: served.provider,
      servedModel: served.model,
      reason,
    });
    emitOwnKeyFallbackNotice({
      sessionId: context.sessionId,
      provider: this.primary.id,
      model: requested.model,
      servedProvider: served.provider,
      servedProviderName: member.label,
      servedModel: served.model,
      reason,
      fromChosenKey: this.primaryIsChosenKey,
    });
  }

  async *chatCompletionStream(
    messages: ProviderMessage[],
    tools: ToolDefinition[],
    config: InferenceConfig,
    signal?: AbortSignal,
    context?: InferenceRequestContext,
  ): AsyncGenerator<StreamChunk> {
    if (!this.mayMove(context)) {
      this.notePrimary(context);
      yield* this.primary.chatCompletionStream(messages, tools, config, signal, context);
      return;
    }

    // The default first. Only a failure before its first chunk can move on.
    let reason: OwnKeyFallbackReason | null;
    let lastError: unknown;
    let committed = false;
    try {
      for await (const chunk of this.primary.chatCompletionStream(messages, tools, config, signal, context)) {
        if (!committed) {
          committed = true;
          this.notePrimary(context);
        }
        yield chunk;
      }
      return;
    } catch (err) {
      if (committed) throw err;
      reason = noChargeFailure(err);
      if (reason === null || aborted(signal)) throw err;
      lastError = err;
    }
    // The notice names why the DEFAULT failed; a backup's own failure is logged.
    const defaultReason = reason;

    const stripped = withoutReplay(messages);
    for (const member of this.backups) {
      if (aborted(signal)) break;
      const served = await this.backupConfig(member, config);
      if (served === null) continue;
      logger.info("inference.key_failover.moving", {
        sessionId: context.sessionId,
        from: this.primary.id,
        to: member.provider.id,
        reason,
      });
      let memberCommitted = false;
      try {
        for await (const chunk of member.provider.chatCompletionStream(stripped, tools, served, signal, context)) {
          if (!memberCommitted) {
            memberCommitted = true;
            this.noteBackup(context, member, config, served, defaultReason);
          }
          yield chunkWithoutReplay(chunk);
        }
        return;
      } catch (err) {
        if (memberCommitted) throw err;
        const next = noChargeFailure(err);
        if (next === null) throw err;
        logger.info("inference.key_failover.backup_refused", { member: member.provider.displayName, reason: next });
        lastError = err;
      }
    }
    throw lastError;
  }

  async chatCompletion(
    messages: ProviderMessage[],
    tools: ToolDefinition[],
    config: InferenceConfig,
    context?: InferenceRequestContext,
    signal?: AbortSignal,
  ): Promise<InferenceResponse> {
    if (!this.mayMove(context)) {
      const response = await this.primary.chatCompletion(messages, tools, config, context, signal);
      this.notePrimary(context);
      return response;
    }
    let reason: OwnKeyFallbackReason | null;
    let lastError: unknown;
    try {
      const response = await this.primary.chatCompletion(messages, tools, config, context, signal);
      this.notePrimary(context);
      return response;
    } catch (err) {
      reason = noChargeFailure(err);
      if (reason === null || aborted(signal)) throw err;
      lastError = err;
    }
    const defaultReason = reason;
    const stripped = withoutReplay(messages);
    for (const member of this.backups) {
      if (aborted(signal)) break;
      const served = await this.backupConfig(member, config);
      if (served === null) continue;
      try {
        const response = await member.provider.chatCompletion(stripped, tools, served, context, signal);
        this.noteBackup(context, member, config, served, defaultReason);
        const { reasoningReplay: _dropped, ...rest } = response;
        return rest;
      } catch (err) {
        const next = noChargeFailure(err);
        if (next === null) throw err;
        logger.info("inference.key_failover.backup_refused", { member: member.provider.displayName, reason: next });
        lastError = err;
      }
    }
    throw lastError;
  }
}
