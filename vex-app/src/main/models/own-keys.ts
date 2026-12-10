/**
 * The own-keys store (Settings > Models, the Own key side): main's only
 * reader and writer of the `OWN_MODEL_KEYS` vault entry.
 *
 * WHAT IT KEEPS IN STEP. The default key is also the engine's one-provider
 * selection (`AGENT_PROVIDER`, `AGENT_MODEL`, the preset in `.env`, the key in
 * its own vault slot), written by the same `writeProvider` the setup step
 * uses. While chats run on own keys, every change of the default rewrites
 * that selection, so the registry, the composer's model menu and every
 * background worker follow it. While chats run on Vex Inference the list
 * changes alone and nothing about the running provider moves.
 *
 * MIGRATION. Before the first save there is no list; the view is built from
 * the configured OpenRouter, OpenAI-compatible or direct (Anthropic, Gemini)
 * selection (one verified key, the default), so an existing setup loses
 * nothing. It is written to the vault by the first change the user makes.
 *
 * CHECKS. A key is added only after ONE real call accepted it and its model
 * (the setup step's own verifiers; for Anthropic and Gemini, the engine
 * adapter's own key check). Check again repeats that call and records the
 * outcome. A call never runs under the env lock.
 *
 * SECRETS. Keys are read from and written to the vault here only. The view
 * carries the key's last four characters; logs carry ids, provider ids and
 * codes, never a key, a model or an address.
 */

import { randomUUID } from "node:crypto";
import { loadProviderDotenv } from "@vex-lib/runtime-env.js";
import type { VaultSecretKey } from "@vex-lib/secret-keys.js";
import {
  EMPTY_OWN_MODEL_KEYS,
  OWN_MODEL_KEYS_ENV,
  backendOfOwnKey,
  nativeOfOwnKey,
  parseOwnModelKeys,
  presetOfOwnKey,
  serializeOwnModelKeys,
  type OwnModelKey,
  type OwnModelKeys,
} from "@vex-agent/inference/own-keys.js";
import { checkBaseUrl } from "@vex-agent/inference/openai-compatible/base-url.js";
import { getOpenAICompatiblePreset } from "@vex-agent/inference/openai-compatible/presets.js";
import { lookupModel } from "@vex-agent/inference/model-data/lookup.js";
import { err, ok, type Result } from "@shared/ipc/result.js";
import { NATIVE_PROVIDER_KEY_NAMES, OPENAI_COMPATIBLE_KEY_NAMES } from "@shared/schemas/provider.js";
import {
  ownKeyProviderInfo,
  type OwnKeyProviderId,
  type OwnKeyView,
  type OwnKeysAddInput,
  type OwnKeysListModelsInput,
  type OwnKeysState,
} from "@shared/schemas/own-model-keys.js";
import type { ProviderListOpenAICompatibleModelsResult } from "@shared/schemas/provider.js";
import { ENV_FILE } from "../paths/config-dir.js";
import { log } from "../logger/index.js";
import { withEnvWriteLock } from "../onboarding/env-write-mutex.js";
import { probeProvider } from "../onboarding/provider-state.js";
import { writeProvider } from "../onboarding/provider-writer.js";
import { verifyOpenRouterConnection } from "../onboarding/openrouter-test-client.js";
import { verifyOpenAICompatibleConnection } from "../onboarding/openai-compatible-test-client.js";
import { mapNativeFailure, verifyNativeConnection } from "../onboarding/native-test-client.js";
import { loadNativeModelRows, nativeCatalogResult, type NativeCatalogDeps } from "./native-catalog.js";
import { loadProviderModelCatalog } from "../onboarding/provider-model-catalog.js";
import { getUnlockedSecretPresence, readUnlockedSecret, writeUnlockedSecrets } from "../secrets/session.js";
import { applyNativeEmbeddingEnv } from "../runtime/native/embedding-env.js";
import { getRuntimeMode } from "../runtime/runtime-mode.js";

const MAX_KEYS = 16;
const LOG = "[models:own-keys]";

/** What a key is checked with: everything but its recorded state. */
interface KeyDraft {
  readonly provider: OwnKeyProviderId;
  readonly apiKey: string | null;
  readonly baseUrl: string | null;
  readonly model: string;
}

/** The own-provider selection the engine runs today, as `.env` and the vault describe it. */
export interface Selection {
  readonly provider: OwnKeyProviderId;
  readonly model: string;
  readonly baseUrl: string | null;
  readonly contextWindow: number | null;
}

/** The seams tests replace; production uses the real vault, `.env` and verifiers. */
export interface OwnKeysDeps {
  readonly readSecret: (key: VaultSecretKey) => Promise<Result<string | null>>;
  readonly writeSecrets: (updates: Partial<Record<VaultSecretKey, string | null>>) => Promise<Result<void>>;
  readonly vexSignedIn: () => Promise<boolean>;
  readonly probeActive: () => Promise<{ readonly active: OwnKeysState["active"]; readonly model: string | null }>;
  /** The configured own-provider selection, for the migration; `null` when none. */
  readonly readSelection: () => Promise<Selection | null>;
  readonly applySelection: (key: OwnModelKey, correlationId: string) => Promise<Result<void>>;
  readonly verify: (draft: KeyDraft, correlationId: string, signal: AbortSignal | undefined) => Promise<Result<unknown>>;
  readonly vexModels: (signal: AbortSignal | undefined) => Promise<readonly string[]>;
  readonly reloadEngine: () => Promise<void>;
  readonly lock: <T>(fn: () => Promise<T>) => Promise<T>;
  readonly now: () => Date;
  readonly newId: () => string;
}

function failure(
  code: "validation.invalid_input" | "provider.api_key_required" | "provider.context_window_required" | "provider.unavailable",
  message: string,
  correlationId: string,
): Result<never> {
  return err({
    code,
    domain: "models",
    message,
    retryable: code !== "validation.invalid_input",
    userActionable: true,
    redacted: true,
    correlationId,
  });
}

function slotOf(provider: OwnKeyProviderId): VaultSecretKey {
  const native = nativeOfOwnKey(provider);
  if (native !== null) return NATIVE_PROVIDER_KEY_NAMES[native];
  const preset = presetOfOwnKey(provider);
  return preset === null ? "OPENROUTER_API_KEY" : OPENAI_COMPATIBLE_KEY_NAMES[preset];
}

function sameKey(a: KeyDraft, b: KeyDraft): boolean {
  return a.provider === b.provider && a.apiKey === b.apiKey && a.baseUrl === b.baseUrl && a.model === b.model;
}

/** The address of a Custom key's host, for telling two Custom keys apart. */
function hostOf(baseUrl: string | null): string | null {
  if (baseUrl === null) return null;
  try {
    return new URL(baseUrl).host || null;
  } catch {
    return null;
  }
}

function tailOf(apiKey: string | null): string | null {
  if (apiKey === null) return null;
  const tail = apiKey.slice(-4);
  return /^[\x21-\x7e]{1,4}$/.test(tail) ? tail : null;
}

function failureCodeOf(code: string): string {
  return /^[a-z_.]{1,64}$/.test(code) ? code : "provider.test_failed";
}

export function viewOf(list: OwnModelKeys, key: OwnModelKey): OwnKeyView {
  return {
    id: key.id,
    provider: key.provider,
    model: key.model,
    keyTail: tailOf(key.apiKey),
    host: key.provider === "custom" ? hostOf(key.baseUrl) : null,
    status: key.status,
    failureCode: key.status === "failed" ? failureCodeOf(key.failureCode ?? "provider.test_failed") : null,
    checkedAt: key.checkedAt,
    isDefault: key.id === list.defaultId,
  };
}

export function createOwnKeysStore(deps: OwnKeysDeps) {
  /**
   * The list as stored, or (before the first save) the one key the configured
   * selection describes. `stored` says which.
   */
  async function readList(): Promise<Result<{ readonly list: OwnModelKeys; readonly stored: boolean }>> {
    const raw = await deps.readSecret(OWN_MODEL_KEYS_ENV);
    if (!raw.ok) return raw;
    if (raw.data !== null) {
      const reconciled = await reconcileWithSelection(parseOwnModelKeys(raw.data));
      if (!reconciled.ok) return reconciled;
      return ok({ list: reconciled.data, stored: true });
    }
    const migrated = await migrateFromSelection();
    if (!migrated.ok) return migrated;
    return ok({ list: migrated.data, stored: false });
  }

  /** One verified key from the configured own-provider selection, or none. */
  async function migrateFromSelection(): Promise<Result<OwnModelKeys>> {
    const state = await deps.readSelection();
    if (state === null) return ok(EMPTY_OWN_MODEL_KEYS);
    const stored = await deps.readSecret(slotOf(state.provider));
    if (!stored.ok) return stored;
    if (stored.data === null && ownKeyProviderInfo(state.provider).keyRequirement === "required") {
      return ok(EMPTY_OWN_MODEL_KEYS);
    }
    const key: OwnModelKey = {
      id: `legacy-${state.provider}`,
      provider: state.provider,
      baseUrl: state.provider === "custom" ? state.baseUrl : null,
      apiKey: stored.data,
      model: state.model,
      contextWindow: state.contextWindow,
      status: "verified",
      failureCode: null,
      checkedAt: null,
    };
    return ok({ ...EMPTY_OWN_MODEL_KEYS, keys: [key], defaultId: key.id });
  }

  /**
   * The setup step (or a hand edit) may have changed the running own-provider
   * selection since the list was saved. The selection is what chats run on,
   * so the list follows it: the matching key becomes the default (its model
   * updated), or the selection joins the list as a verified default. Nothing
   * is written here; the next change saves it.
   */
  async function reconcileWithSelection(list: OwnModelKeys): Promise<Result<OwnModelKeys>> {
    const selection = await deps.readSelection();
    if (selection === null) return ok(list);
    const stored = await deps.readSecret(slotOf(selection.provider));
    if (!stored.ok) return stored;
    if (stored.data === null && ownKeyProviderInfo(selection.provider).keyRequirement === "required") return ok(list);
    const running: KeyDraft = {
      provider: selection.provider,
      apiKey: stored.data,
      baseUrl: selection.provider === "custom" ? selection.baseUrl : null,
      model: selection.model,
    };
    const current = list.keys.find((key) => key.id === list.defaultId);
    if (current !== undefined && sameKey(current, running)) return ok(list);
    const sameAccount = list.keys.find(
      (key) => key.provider === running.provider && key.apiKey === running.apiKey && key.baseUrl === running.baseUrl,
    );
    if (sameAccount !== undefined) {
      const updated: OwnModelKey = {
        ...sameAccount,
        model: running.model,
        contextWindow: selection.contextWindow,
        ...(sameAccount.model === running.model ? {} : { status: "verified" as const, failureCode: null }),
      };
      return ok({
        ...list,
        keys: list.keys.map((key) => (key.id === updated.id ? updated : key)),
        defaultId: updated.id,
      });
    }
    const added: OwnModelKey = {
      id: `setup-${selection.provider}`,
      ...running,
      contextWindow: selection.contextWindow,
      status: "verified",
      failureCode: null,
      checkedAt: null,
    };
    const keys = [...list.keys.filter((key) => key.id !== added.id), added].slice(-MAX_KEYS);
    return ok({ ...list, keys, defaultId: added.id });
  }

  async function buildState(list: OwnModelKeys): Promise<OwnKeysState> {
    const [{ active }, signedIn] = await Promise.all([deps.probeActive(), deps.vexSignedIn()]);
    return {
      keys: list.keys.map((key) => viewOf(list, key)),
      defaultId: list.defaultId,
      active,
      fallback: {
        on: list.fallbackToVexInference && signedIn,
        model: list.fallbackToVexInference ? list.fallbackModel : null,
        blocked: signedIn ? null : "vex_signed_out",
      },
    };
  }

  async function save(list: OwnModelKeys): Promise<Result<void>> {
    const written = await deps.writeSecrets({ [OWN_MODEL_KEYS_ENV]: serializeOwnModelKeys(list) });
    if (!written.ok) return written;
    await deps.reloadEngine();
    return ok(undefined);
  }

  async function list(): Promise<Result<OwnKeysState>> {
    const read = await readList();
    if (!read.ok) return read;
    return ok(await buildState(read.data.list));
  }

  /** The key to check and save, with the address fixed or checked. */
  function draftOf(input: OwnKeysAddInput, correlationId: string): Result<KeyDraft> {
    const preset = presetOfOwnKey(input.provider);
    let baseUrl: string | null = null;
    if (preset === "custom") {
      const checked = checkBaseUrl(input.baseUrl ?? "");
      if (!checked.ok) {
        return failure(
          "validation.invalid_input",
          `The endpoint address is not allowed (${checked.reason}). Use https, or http only for localhost or 127.0.0.1.`,
          correlationId,
        );
      }
      baseUrl = checked.url;
    }
    const apiKey = input.apiKey?.trim() ?? null;
    if (apiKey === null && ownKeyProviderInfo(input.provider).keyRequirement === "required") {
      return failure(
        "provider.api_key_required",
        `${ownKeyProviderInfo(input.provider).name} needs an API key.`,
        correlationId,
      );
    }
    return ok({ provider: input.provider, apiKey, baseUrl, model: input.model.trim() });
  }

  /** The window to save: none for a model the table knows; the user's answer otherwise. */
  function windowOf(input: OwnKeysAddInput, correlationId: string): Result<number | null> {
    const native = nativeOfOwnKey(input.provider);
    if (native !== null) {
      // A direct provider's own model list reports the window, and Add key
      // sends it; Anthropic's adapter also reads it from its Models API. A
      // model the table knows needs none.
      const known = lookupModel(native, input.model.trim());
      return ok(known !== null && known.contextWindow !== null ? null : (input.contextWindow ?? null));
    }
    const preset = presetOfOwnKey(input.provider);
    if (preset === null) return ok(null);
    const known = lookupModel(preset, input.model.trim());
    if (known !== null && known.contextWindow !== null) return ok(null);
    if (input.contextWindow === undefined) {
      return failure(
        "provider.context_window_required",
        `Vex does not know this model's context window. Enter it (in tokens) from the ${ownKeyProviderInfo(input.provider).name} model page, then check the key.`,
        correlationId,
      );
    }
    return ok(input.contextWindow);
  }

  async function add(
    input: OwnKeysAddInput,
    correlationId: string,
    signal: AbortSignal | undefined,
  ): Promise<Result<OwnKeysState>> {
    const draft = draftOf(input, correlationId);
    if (!draft.ok) return draft;
    const window = windowOf(input, correlationId);
    if (!window.ok) return window;

    const before = await readList();
    if (!before.ok) return before;
    if (before.data.list.keys.some((key) => sameKey(key, draft.data))) {
      return failure("validation.invalid_input", "This key and model are already in your list.", correlationId);
    }
    if (before.data.list.keys.length >= MAX_KEYS) {
      return failure("validation.invalid_input", `You can keep up to ${MAX_KEYS} keys. Remove one first.`, correlationId);
    }

    // ONE real call, outside the lock. Nothing is saved unless it succeeds.
    const verified = await deps.verify(draft.data, correlationId, signal);
    if (!verified.ok) {
      log.info(`${LOG} add refused provider=${draft.data.provider} errCode=${verified.error.code} correlationId=${correlationId}`);
      return verified;
    }

    return deps.lock(async () => {
      const read = await readList();
      if (!read.ok) return read;
      const current = read.data.list;
      if (current.keys.some((key) => sameKey(key, draft.data))) return ok(await buildState(current));
      const key: OwnModelKey = {
        id: deps.newId(),
        ...draft.data,
        contextWindow: window.data,
        status: "verified",
        failureCode: null,
        checkedAt: deps.now().toISOString(),
      };
      const becomesDefault = current.defaultId === null;
      const next: OwnModelKeys = {
        ...current,
        keys: [...current.keys, key],
        defaultId: becomesDefault ? key.id : current.defaultId,
      };
      const saved = await save(next);
      if (!saved.ok) return saved;
      // The first key runs chats at once unless Vex Inference is in use.
      if (becomesDefault) {
        const { active } = await deps.probeActive();
        if (active !== "vex") {
          const applied = await deps.applySelection(key, correlationId);
          if (!applied.ok) return applied;
        }
      }
      log.info(`${LOG} added id=${key.id} provider=${key.provider} default=${String(becomesDefault)} correlationId=${correlationId}`);
      return ok(await buildState(next));
    });
  }

  function notFound(correlationId: string): Result<never> {
    return failure("validation.invalid_input", "That key is no longer in your list.", correlationId);
  }

  async function check(
    id: string,
    correlationId: string,
    signal: AbortSignal | undefined,
  ): Promise<Result<OwnKeysState>> {
    const before = await readList();
    if (!before.ok) return before;
    const target = before.data.list.keys.find((key) => key.id === id);
    if (target === undefined) return notFound(correlationId);

    const outcome = await deps.verify(target, correlationId, signal);
    // A check the user walked away from records nothing.
    if (signal?.aborted === true) return list();

    return deps.lock(async () => {
      const read = await readList();
      if (!read.ok) return read;
      const current = read.data.list;
      if (!current.keys.some((key) => key.id === id)) return notFound(correlationId);
      const next: OwnModelKeys = {
        ...current,
        keys: current.keys.map((key) =>
          key.id === id
            ? {
                ...key,
                status: outcome.ok ? "verified" : "failed",
                failureCode: outcome.ok ? null : failureCodeOf(outcome.error.code),
                checkedAt: deps.now().toISOString(),
              }
            : key,
        ),
      };
      const saved = await save(next);
      if (!saved.ok) return saved;
      log.info(`${LOG} checked id=${id} ok=${String(outcome.ok)} correlationId=${correlationId}`);
      return ok(await buildState(next));
    });
  }

  async function makeDefault(id: string, correlationId: string): Promise<Result<OwnKeysState>> {
    return deps.lock(async () => {
      const read = await readList();
      if (!read.ok) return read;
      const current = read.data.list;
      const target = current.keys.find((key) => key.id === id);
      if (target === undefined) return notFound(correlationId);
      if (target.status !== "verified") {
        return failure("validation.invalid_input", "Check this key first. Only a verified key can be the default.", correlationId);
      }
      const next: OwnModelKeys = { ...current, defaultId: id };
      const saved = await save(next);
      if (!saved.ok) return saved;
      const { active } = await deps.probeActive();
      if (active === "own") {
        const applied = await deps.applySelection(target, correlationId);
        if (!applied.ok) return applied;
      }
      log.info(`${LOG} default id=${id} applied=${String(active === "own")} correlationId=${correlationId}`);
      return ok(await buildState(next));
    });
  }

  async function remove(id: string, correlationId: string): Promise<Result<OwnKeysState>> {
    return deps.lock(async () => {
      const read = await readList();
      if (!read.ok) return read;
      const current = read.data.list;
      const target = current.keys.find((key) => key.id === id);
      if (target === undefined) return notFound(correlationId);
      const remaining = current.keys.filter((key) => key.id !== id);
      const wasDefault = current.defaultId === id;
      const replacement = wasDefault ? (remaining.find((key) => key.status === "verified") ?? null) : null;
      const { active } = await deps.probeActive();

      // Chats run on this key and nothing verified can take over: removing it
      // would leave Vex with no model at all. Refused by name.
      if (wasDefault && active === "own" && replacement === null) {
        return failure(
          "validation.invalid_input",
          "Your chats run on this key. Add and check another key, or switch to Vex Inference, before you remove it.",
          correlationId,
        );
      }

      const next: OwnModelKeys = {
        ...current,
        keys: remaining,
        defaultId: wasDefault ? (replacement?.id ?? remaining[0]?.id ?? null) : current.defaultId,
      };
      const saved = await save(next);
      if (!saved.ok) return saved;

      if (wasDefault && active === "own" && replacement !== null) {
        const applied = await deps.applySelection(replacement, correlationId);
        if (!applied.ok) return applied;
      }

      // The key is erased from Vex: its legacy slot is cleared when it still
      // holds exactly this key and the running default does not use it.
      if (target.apiKey !== null) {
        const slot = slotOf(target.provider);
        const runningDefault = next.keys.find((key) => key.id === next.defaultId) ?? null;
        const slotInUse =
          runningDefault !== null && slotOf(runningDefault.provider) === slot && runningDefault.apiKey === target.apiKey;
        const stillListed = next.keys.some((key) => key.apiKey === target.apiKey && slotOf(key.provider) === slot);
        if (!slotInUse && !stillListed) {
          const stored = await deps.readSecret(slot);
          if (stored.ok && stored.data === target.apiKey) {
            const cleared = await deps.writeSecrets({ [slot]: null });
            if (!cleared.ok) return cleared;
            await deps.reloadEngine();
          }
        }
      }
      log.info(`${LOG} removed id=${id} wasDefault=${String(wasDefault)} correlationId=${correlationId}`);
      return ok(await buildState(next));
    });
  }

  async function setFallback(
    on: boolean,
    correlationId: string,
    signal: AbortSignal | undefined,
  ): Promise<Result<OwnKeysState>> {
    if (on && !(await deps.vexSignedIn())) {
      return failure(
        "validation.invalid_input",
        "Sign in to Vex Inference first. Fallback runs on Vex Inference.",
        correlationId,
      );
    }
    let vexModels: readonly string[] = [];
    if (on) {
      try {
        vexModels = await deps.vexModels(signal);
      } catch (cause) {
        if (cause instanceof Error && cause.name === "AbortError") throw cause;
        vexModels = [];
      }
      if (vexModels.length === 0) {
        return failure(
          "provider.unavailable",
          "The Vex Inference model list could not be read, so Fallback was not turned on. Try again in a moment.",
          correlationId,
        );
      }
    }
    return deps.lock(async () => {
      const read = await readList();
      if (!read.ok) return read;
      const current = read.data.list;
      let model: string | null = current.fallbackModel;
      if (on) {
        const probe = await deps.probeActive();
        const defaultModel = current.keys.find((key) => key.id === current.defaultId)?.model ?? null;
        // The model Vex Inference already runs for you, else your default key's
        // model when Vex Inference offers it, else the first it lists.
        const preferred = [probe.active === "vex" ? probe.model : null, model, defaultModel];
        model = preferred.find((candidate) => candidate !== null && vexModels.includes(candidate)) ?? vexModels[0] ?? null;
      }
      const next: OwnModelKeys = { ...current, fallbackToVexInference: on, fallbackModel: model };
      const saved = await save(next);
      if (!saved.ok) return saved;
      log.info(`${LOG} fallback on=${String(on)} correlationId=${correlationId}`);
      return ok(await buildState(next));
    });
  }

  /** Run chats on own keys again: the default becomes the engine's selection. */
  async function useOwnKeys(correlationId: string): Promise<Result<OwnKeysState>> {
    return deps.lock(async () => {
      const read = await readList();
      if (!read.ok) return read;
      const current = read.data.list;
      const target = current.keys.find((key) => key.id === current.defaultId);
      if (target === undefined || target.status !== "verified") {
        return failure("validation.invalid_input", "Add and check a key first.", correlationId);
      }
      if (!read.data.stored) {
        const saved = await save(current);
        if (!saved.ok) return saved;
      }
      const applied = await deps.applySelection(target, correlationId);
      if (!applied.ok) return applied;
      log.info(`${LOG} use own keys id=${target.id} correlationId=${correlationId}`);
      return ok(await buildState(current));
    });
  }

  return { list, add, check, makeDefault, remove, setFallback, useOwnKeys };
}

export type OwnKeysStore = ReturnType<typeof createOwnKeysStore>;

// ── Production wiring ─────────────────────────────────────────────────────

async function reloadEngine(): Promise<void> {
  loadProviderDotenv({ overwrite: true });
  if (getRuntimeMode() === "native") applyNativeEmbeddingEnv();
  const { resetProvider } = await import("@vex-agent/inference/registry.js");
  resetProvider();
}

/** Write `key` as the engine's selection with the setup step's own writer. */
async function applySelection(key: OwnModelKey, correlationId: string): Promise<Result<void>> {
  const native = nativeOfOwnKey(key.provider);
  const preset = presetOfOwnKey(key.provider);
  let written;
  if (native !== null) {
    if (key.apiKey === null) {
      return failure("provider.api_key_required", `${ownKeyProviderInfo(key.provider).name} needs an API key.`, correlationId);
    }
    written = await writeProvider({
      provider: native,
      model: key.model,
      apiKey: key.apiKey,
      ...(key.contextWindow !== null && { contextWindow: key.contextWindow }),
    });
  } else if (preset === null) {
    if (key.apiKey === null) return failure("provider.api_key_required", "OpenRouter needs an API key.", correlationId);
    written = await writeProvider({ provider: "openrouter", model: key.model, apiKey: key.apiKey });
  } else {
    // A keyless endpoint must not inherit a key an earlier save left in its slot.
    if (key.apiKey === null) {
      const cleared = await writeUnlockedSecrets({ [OPENAI_COMPATIBLE_KEY_NAMES[preset]]: null });
      if (!cleared.ok) return cleared;
    }
    written = await writeProvider({
      provider: "openai-compatible",
      preset,
      model: key.model,
      ...(preset === "custom" && key.baseUrl !== null && { baseUrl: key.baseUrl }),
      ...(key.apiKey !== null && { apiKey: key.apiKey }),
      ...(key.contextWindow !== null && { contextWindow: key.contextWindow }),
    });
  }
  if (!written.ok) return written;
  await reloadEngine();
  return ok(undefined);
}

async function verify(
  draft: KeyDraft,
  correlationId: string,
  signal: AbortSignal | undefined,
): Promise<Result<unknown>> {
  const native = nativeOfOwnKey(draft.provider);
  if (native !== null) {
    if (draft.apiKey === null) {
      return failure("provider.api_key_required", `${ownKeyProviderInfo(draft.provider).name} needs an API key.`, correlationId);
    }
    return verifyNativeConnection(
      { provider: native, apiKey: draft.apiKey, model: draft.model },
      { correlationId, ...(signal !== undefined && { signal }) },
    );
  }
  if (backendOfOwnKey(draft.provider) === "openrouter") {
    if (draft.apiKey === null) {
      return failure("provider.api_key_required", "OpenRouter needs an API key.", correlationId);
    }
    return verifyOpenRouterConnection({ apiKey: draft.apiKey, model: draft.model }, { correlationId });
  }
  const preset = getOpenAICompatiblePreset(presetOfOwnKey(draft.provider) ?? "custom");
  const baseUrl = preset.baseUrl ?? draft.baseUrl;
  if (baseUrl === null) return failure("validation.invalid_input", "Enter the endpoint address.", correlationId);
  return verifyOpenAICompatibleConnection(
    { preset, baseUrl, apiKey: draft.apiKey, model: draft.model },
    { correlationId, signal },
  );
}

async function readSelection(): Promise<Selection | null> {
  const state = await probeProvider(ENV_FILE);
  if (!state.configured || state.modelLabel === null) return null;
  if (state.name === "openrouter") {
    return { provider: "openrouter", model: state.modelLabel, baseUrl: null, contextWindow: null };
  }
  if (state.name === "anthropic" || state.name === "gemini") {
    return { provider: state.name, model: state.modelLabel, baseUrl: null, contextWindow: state.contextWindow ?? null };
  }
  if (state.name === "openai-compatible" && state.preset !== undefined && state.preset !== null) {
    return {
      provider: state.preset,
      model: state.modelLabel,
      baseUrl: state.baseUrl ?? null,
      contextWindow: state.contextWindow ?? null,
    };
  }
  return null;
}

async function probeActive(): Promise<{ readonly active: OwnKeysState["active"]; readonly model: string | null }> {
  const state = await probeProvider(ENV_FILE);
  if (!state.configured) return { active: "none", model: null };
  return { active: state.name === "vexcloud" ? "vex" : "own", model: state.modelLabel };
}

async function vexSignedIn(): Promise<boolean> {
  const presence = await getUnlockedSecretPresence();
  return presence.secrets.VEX_CLOUD_SESSION_TOKEN === true;
}

async function vexModels(signal: AbortSignal | undefined): Promise<readonly string[]> {
  const catalogue = await loadProviderModelCatalog({ source: "vexcloud", ...(signal !== undefined && { signal }) });
  return catalogue.models.map((option) => option.modelId);
}

/**
 * Add key's Load models for a direct provider: its own model list, read with
 * the key typed in the form or, absent, the one stored for this provider.
 * The key is used for this one call only and never logged.
 */
export async function listNativeKeyModels(
  input: OwnKeysListModelsInput,
  correlationId: string,
  signal: AbortSignal | undefined,
  deps: NativeCatalogDeps & { readonly readSecret?: OwnKeysDeps["readSecret"] } = {},
): Promise<Result<ProviderListOpenAICompatibleModelsResult>> {
  let apiKey = input.apiKey?.trim() ?? null;
  if (apiKey === null) {
    const stored = await (deps.readSecret ?? readUnlockedSecret)(NATIVE_PROVIDER_KEY_NAMES[input.provider]);
    if (!stored.ok) return stored;
    apiKey = stored.data;
  }
  if (apiKey === null || apiKey.length === 0) {
    return failure(
      "provider.api_key_required",
      `Enter your ${ownKeyProviderInfo(input.provider).name} API key first. Vex reads the model list with it.`,
      correlationId,
    );
  }
  try {
    const rows = await loadNativeModelRows(input.provider, apiKey, signal, deps);
    log.info(`${LOG} models provider=${input.provider} count=${rows.length} correlationId=${correlationId}`);
    return ok(nativeCatalogResult(rows));
  } catch (cause) {
    if (signal?.aborted === true && cause instanceof Error && cause.name === "AbortError") throw cause;
    return err(mapNativeFailure(cause, input.provider, "list", correlationId));
  }
}

let productionStore: OwnKeysStore | null = null;

export function ownKeysStore(): OwnKeysStore {
  productionStore ??= createOwnKeysStore({
    readSecret: readUnlockedSecret,
    writeSecrets: writeUnlockedSecrets,
    vexSignedIn,
    probeActive,
    readSelection,
    applySelection,
    verify,
    vexModels,
    reloadEngine,
    lock: withEnvWriteLock,
    now: () => new Date(),
    newId: () => `k_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
  });
  return productionStore;
}
