/**
 * The user's own model keys: several API keys, one of them the default, and
 * whether chats may move to Vex Inference when every key fails (Settings >
 * Models, the Own key side).
 *
 * WHERE THEY LIVE. One encrypted vault entry, `OWN_MODEL_KEYS`, holds the
 * whole list as JSON: per key the provider, the address (Custom only), the
 * key itself, the chosen model, its window when the price table does not know
 * it, and whether one real call verified it. The vault mirrors it into
 * `process.env` while unlocked and scrubs it on lock, like every other key.
 * The main process is its only writer (`vex-app/src/main/models/own-keys/`).
 *
 * THE DEFAULT IS ALSO THE ACTIVE SELECTION. The default key is written into
 * the single-provider settings the engine has always read (`AGENT_PROVIDER`,
 * `AGENT_MODEL`, the preset and the key's own vault slot), so the registry,
 * every background worker and the composer's model menu run on it exactly as
 * before. This list only adds the keys AFTER the default, which the key
 * failover (`key-failover.ts`) may move a chat turn to.
 *
 * A PROVIDER IS AN ENTRY. `OWN_KEY_PROVIDER_IDS` is the list of providers a
 * key may name: OpenRouter, the two direct adapters (Anthropic, Google
 * Gemini), then the OpenAI-compatible presets. An entry naming a provider this
 * build does not know is dropped, so a list written by a newer build still
 * parses; an older list never names the newer ids, so it parses unchanged.
 *
 * The parsed list is a SECRET (it carries every key). Nothing here logs a
 * value; a malformed entry is dropped and only its position is logged.
 */

import logger from "@utils/logger.js";
import { AGENT_CONTEXT_LIMIT } from "../../lib/agent-config.js";
import { isNativeProviderType, type NativeProviderType } from "./config.js";
import { checkBaseUrl } from "./openai-compatible/base-url.js";
import {
  OPENAI_COMPATIBLE_PRESET_IDS,
  getOpenAICompatiblePreset,
  isOpenAICompatiblePresetId,
  type OpenAICompatiblePresetId,
} from "./openai-compatible/presets.js";

/** The vault entry (and env name while unlocked) that holds the list. */
export const OWN_MODEL_KEYS_ENV = "OWN_MODEL_KEYS" as const;

/** The blob's format version. A newer one is read as "no keys", never guessed. */
export const OWN_MODEL_KEYS_VERSION = 1;

/** Every provider a key may name, in the order Add key offers them. */
export const OWN_KEY_PROVIDER_IDS = ["openrouter", "anthropic", "gemini", ...OPENAI_COMPATIBLE_PRESET_IDS] as const;
export type OwnKeyProviderId = (typeof OWN_KEY_PROVIDER_IDS)[number];

export function isOwnKeyProviderId(value: unknown): value is OwnKeyProviderId {
  return typeof value === "string" && (OWN_KEY_PROVIDER_IDS as readonly string[]).includes(value);
}

/** The engine backend a key's provider runs on. */
export function backendOfOwnKey(
  provider: OwnKeyProviderId,
): "openrouter" | "openai-compatible" | NativeProviderType {
  if (provider === "openrouter") return "openrouter";
  if (isNativeProviderType(provider)) return provider;
  return "openai-compatible";
}

/** The direct adapters' names as the user reads them. */
const NATIVE_PROVIDER_NAMES: Readonly<Record<NativeProviderType, string>> = {
  anthropic: "Anthropic",
  gemini: "Google Gemini",
};

/** The provider's name as the user reads it. */
export function ownKeyProviderName(provider: OwnKeyProviderId): string {
  if (provider === "openrouter") return "OpenRouter";
  if (isNativeProviderType(provider)) return NATIVE_PROVIDER_NAMES[provider];
  return getOpenAICompatiblePreset(provider).displayName;
}

/** Whether a key is required to save one for this provider. */
export function ownKeyRequired(provider: OwnKeyProviderId): boolean {
  if (provider === "openrouter" || isNativeProviderType(provider)) return true;
  return getOpenAICompatiblePreset(provider).keyRequirement === "required";
}

/**
 * Whether one real call accepted the key and its model (`verified`), the last
 * check failed (`failed`), or it was never checked (`unchecked`). Only a
 * verified key is ever used.
 */
export const OWN_KEY_STATUSES = ["verified", "failed", "unchecked"] as const;
export type OwnKeyStatus = (typeof OWN_KEY_STATUSES)[number];

export interface OwnModelKey {
  /** Opaque, stable, unique in the list. */
  readonly id: string;
  readonly provider: OwnKeyProviderId;
  /** The checked address, Custom only; `null` for every fixed preset. */
  readonly baseUrl: string | null;
  /** The key itself, a SECRET; `null` for a keyless local endpoint. */
  readonly apiKey: string | null;
  readonly model: string;
  /** The user's window for a model the price table does not know. */
  readonly contextWindow: number | null;
  readonly status: OwnKeyStatus;
  /** Why the last check failed: a bounded code, never provider text. */
  readonly failureCode: string | null;
  /** When the key was last checked (ISO), or `null`. */
  readonly checkedAt: string | null;
}

export interface OwnModelKeys {
  readonly keys: readonly OwnModelKey[];
  /** The key used first; `null` when there are none. */
  readonly defaultId: string | null;
  /** Use Vex Inference when every key fails (off unless the user turned it on). */
  readonly fallbackToVexInference: boolean;
  /** The Vex Inference model that fallback runs, chosen when it was turned on. */
  readonly fallbackModel: string | null;
}

export const EMPTY_OWN_MODEL_KEYS: OwnModelKeys = {
  keys: [],
  defaultId: null,
  fallbackToVexInference: false,
  fallbackModel: null,
};

const MAX_KEYS = 16;
const MAX_ID = 64;
const MAX_SECRET = 512;
const MAX_MODEL = 200;
const MAX_CODE = 64;
const MAX_TIME = 40;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boundedString(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length === 0 || trimmed.length > max ? null : trimmed;
}

function parseWindow(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return null;
  return value >= AGENT_CONTEXT_LIMIT.min && value <= AGENT_CONTEXT_LIMIT.max ? value : null;
}

/** One entry, or `null` when anything in it is unusable. */
function parseKey(raw: unknown): OwnModelKey | null {
  if (!isRecord(raw)) return null;
  const id = boundedString(raw.id, MAX_ID);
  const model = boundedString(raw.model, MAX_MODEL);
  if (id === null || model === null || !isOwnKeyProviderId(raw.provider)) return null;
  const provider = raw.provider;
  const apiKey = raw.apiKey === null || raw.apiKey === undefined ? null : boundedString(raw.apiKey, MAX_SECRET);
  if (apiKey === null && ownKeyRequired(provider)) return null;
  let baseUrl: string | null = null;
  if (provider === "custom") {
    const checked = checkBaseUrl(typeof raw.baseUrl === "string" ? raw.baseUrl : "");
    if (!checked.ok) return null;
    baseUrl = checked.url;
  }
  const status: OwnKeyStatus = (OWN_KEY_STATUSES as readonly unknown[]).includes(raw.status)
    ? (raw.status as OwnKeyStatus)
    : "unchecked";
  return {
    id,
    provider,
    baseUrl,
    apiKey,
    model,
    contextWindow: parseWindow(raw.contextWindow),
    status,
    failureCode: status === "failed" ? boundedString(raw.failureCode, MAX_CODE) : null,
    checkedAt: boundedString(raw.checkedAt, MAX_TIME),
  };
}

/**
 * Read the list from its JSON text. Never throws: unreadable text, a newer
 * version or a non-object is "no keys"; a bad entry is dropped; duplicate ids
 * keep the first. A default that names no entry falls to the first verified
 * key, then the first key.
 */
export function parseOwnModelKeys(text: string | null | undefined): OwnModelKeys {
  if (text === null || text === undefined || text.trim().length === 0) return EMPTY_OWN_MODEL_KEYS;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    logger.warn("inference.own_keys.unreadable", { reason: "json" });
    return EMPTY_OWN_MODEL_KEYS;
  }
  if (!isRecord(raw) || raw.v !== OWN_MODEL_KEYS_VERSION || !Array.isArray(raw.keys)) {
    logger.warn("inference.own_keys.unreadable", { reason: "shape" });
    return EMPTY_OWN_MODEL_KEYS;
  }
  const keys: OwnModelKey[] = [];
  const seen = new Set<string>();
  raw.keys.slice(0, MAX_KEYS).forEach((entry: unknown, index: number) => {
    const parsed = parseKey(entry);
    if (parsed === null) {
      logger.warn("inference.own_keys.entry_dropped", { index });
      return;
    }
    if (seen.has(parsed.id)) return;
    seen.add(parsed.id);
    keys.push(parsed);
  });
  const named = typeof raw.defaultId === "string" ? keys.find((key) => key.id === raw.defaultId) : undefined;
  const fallbackDefault = keys.find((key) => key.status === "verified") ?? keys[0];
  return {
    keys,
    defaultId: (named ?? fallbackDefault)?.id ?? null,
    fallbackToVexInference: raw.fallbackToVexInference === true,
    fallbackModel: boundedString(raw.fallbackModel, MAX_MODEL),
  };
}

/** The list as stored. The inverse of {@link parseOwnModelKeys}. */
export function serializeOwnModelKeys(list: OwnModelKeys): string {
  return JSON.stringify({
    v: OWN_MODEL_KEYS_VERSION,
    defaultId: list.defaultId,
    fallbackToVexInference: list.fallbackToVexInference,
    fallbackModel: list.fallbackModel,
    keys: list.keys.map((key) => ({
      id: key.id,
      provider: key.provider,
      baseUrl: key.baseUrl,
      apiKey: key.apiKey,
      model: key.model,
      contextWindow: key.contextWindow,
      status: key.status,
      failureCode: key.failureCode,
      checkedAt: key.checkedAt,
    })),
  });
}

/** The list the vault mirrored into the environment, or none. */
export function ownModelKeysFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): OwnModelKeys {
  return parseOwnModelKeys(env[OWN_MODEL_KEYS_ENV]);
}

/**
 * The keys a turn may move to after the default fails, in list order: every
 * VERIFIED key other than the default. An unchecked or failed key is never
 * used.
 */
export function backupKeys(list: OwnModelKeys): readonly OwnModelKey[] {
  return list.keys.filter((key) => key.status === "verified" && key.id !== list.defaultId);
}

/** Narrow a direct adapter for a key whose provider is Anthropic or Gemini. */
export function nativeOfOwnKey(provider: OwnKeyProviderId): NativeProviderType | null {
  return isNativeProviderType(provider) ? provider : null;
}

/** Narrow a preset id for a key whose provider is not OpenRouter. */
export function presetOfOwnKey(provider: OwnKeyProviderId): OpenAICompatiblePresetId | null {
  return isOpenAICompatiblePresetId(provider) ? provider : null;
}
