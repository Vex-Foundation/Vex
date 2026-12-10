/**
 * Provider configuration writer (M10 Step 6).
 *
 * Stores the OpenRouter API key in the encrypted local secret vault and
 * writes only non-secret provider selection to `.env`.
 *
 * Returns fields in canonical UI order:
 *   1. OPENROUTER_API_KEY      (stored in the encrypted vault)
 *   2. AGENT_MODEL            (stored in `.env`)
 *   3. AGENT_PROVIDER=openrouter
 *
 * Caller (IPC handler) wraps this in `withEnvWriteLock`.
 *
 * Logging: only canonical key NAMES + correlationId via the caller.
 * The writer itself logs only the file path on success. NEVER logs
 * apiKey value, length, model value, or any prefix/suffix preview.
 */

import { appendMultipleToDotenvFile } from "@vex-lib/dotenv.js";
import { err, ok, type Result } from "@shared/ipc/result.js";
import {
  MODEL_CONTEXT_WINDOW_MAX,
  MODEL_CONTEXT_WINDOW_MIN,
  NATIVE_PROVIDER_KEY_NAMES,
  OPENAI_COMPATIBLE_KEY_NAMES,
  PROVIDER_ENDPOINT_TAG_ENV_KEY,
  PROVIDER_PERSIST_CANONICAL_ORDER,
  checkOpenAICompatibleBaseUrl,
  type NativeProviderWriteInput,
  type OpenAICompatiblePersistInput,
  type ProviderPersistFieldName,
  type ProviderPersistInput,
  type VexCloudPersistInput,
} from "@shared/schemas/provider.js";
import { ENV_FILE } from "../paths/config-dir.js";
import { log } from "../logger/index.js";
import { writeUnlockedSecrets } from "../secrets/session.js";
import { stripManagedSecretsFromDotenvFile } from "@vex-lib/local-secret-vault.js";
import type { VaultSecretKey } from "@vex-lib/secret-keys.js";

export interface ProviderWriterOptions {
  /** Override `ENV_FILE` for tests; production callers omit. */
  readonly envFile?: string;
}

type CanonicalKey = (typeof PROVIDER_PERSIST_CANONICAL_ORDER)[number];

const PROVIDER_AGENT_VALUE = "openrouter";
const VEX_CLOUD_AGENT_VALUE = "vexcloud";

function persistFailed(): Result<never> {
  return err({
    code: "onboarding.env_persist_failed",
    domain: "onboarding",
    message:
      "Couldn't save provider configuration to disk. Check disk space and permissions, then retry.",
    retryable: true,
    userActionable: true,
    redacted: true,
    details: { verified: true, partialFieldsWritten: [] },
  });
}

/**
 * Vex Cloud selection: only non-secret `.env` values. The credential is the
 * Vex Cloud session already in the vault (`vexCloud.signIn`); the stored
 * OpenRouter key and endpoint pin are left untouched, so switching back to
 * OpenRouter restores them (the pin is ignored while Vex Cloud is active).
 */
async function writeVexCloudProvider(
  input: VexCloudPersistInput,
  targetFile: string,
): Promise<Result<ProviderWriteResult>> {
  try {
    stripManagedSecretsFromDotenvFile(targetFile);
    appendMultipleToDotenvFile(
      { AGENT_MODEL: input.model, AGENT_PROVIDER: VEX_CLOUD_AGENT_VALUE },
      targetFile,
    );
  } catch (cause) {
    log.error(`[provider-writer] failed to persist Vex Cloud provider keys to ${targetFile}`, cause);
    return persistFailed();
  }
  log.info(`[provider-writer] persisted Vex Cloud provider keys to ${targetFile}`);
  return ok({ fieldsWritten: ["AGENT_MODEL", "AGENT_PROVIDER"] });
}

const OPENAI_COMPATIBLE_AGENT_VALUE = "openai-compatible";

/**
 * OpenAI-compatible selection. The caller has already verified it with one
 * real call and decided whether the context window is needed: `contextWindow`
 * present means "the price table does not know this model, save the user's
 * answer"; absent means "known model", and any stale value is removed.
 *
 *   - The key, when supplied, goes to the vault under THIS preset's own name
 *     (`OPENAI_COMPATIBLE_KEY_NAMES`), never to `.env`. Absent: the stored key
 *     is left untouched, as on the OpenRouter keep-key path.
 *   - `AGENT_BASE_URL` is written only for Custom, normalised by the address
 *     rule; every other preset removes it, since its address is fixed.
 *   - The OpenRouter key and pin are left alone, so switching back restores
 *     them (the pin is ignored while this provider is active).
 */
async function writeOpenAICompatibleProvider(
  input: OpenAICompatiblePersistInput,
  targetFile: string,
): Promise<Result<ProviderWriteResult>> {
  const keyName = OPENAI_COMPATIBLE_KEY_NAMES[input.preset];
  let baseUrl: string | null = null;
  if (input.preset === "custom") {
    const checked = checkOpenAICompatibleBaseUrl(input.baseUrl ?? "");
    // The caller checked it already; refuse rather than write a bad address.
    if (!checked.ok) return persistFailed();
    baseUrl = checked.url;
  }
  const contextWindow = input.contextWindow ?? null;

  try {
    if (input.apiKey !== undefined) {
      const update: Partial<Record<VaultSecretKey, string>> = {};
      update[keyName] = input.apiKey;
      const secretWrite = await writeUnlockedSecrets(update);
      if (!secretWrite.ok) return secretWrite;
    }
    stripManagedSecretsFromDotenvFile(targetFile);
    appendMultipleToDotenvFile(
      {
        AGENT_MODEL: input.model,
        AGENT_PROVIDER: OPENAI_COMPATIBLE_AGENT_VALUE,
        AGENT_PROVIDER_PRESET: input.preset,
        AGENT_BASE_URL: baseUrl,
        AGENT_MODEL_CONTEXT_WINDOW: contextWindow === null ? null : String(contextWindow),
      },
      targetFile,
    );
    // `loadProviderDotenv` only SETS keys the file has, so a removed value
    // would otherwise survive in this process and keep steering the engine.
    if (baseUrl === null) delete process.env.AGENT_BASE_URL;
    if (contextWindow === null) delete process.env.AGENT_MODEL_CONTEXT_WINDOW;
  } catch (cause) {
    log.error(`[provider-writer] failed to persist OpenAI-compatible provider keys to ${targetFile}`, cause);
    return persistFailed();
  }
  log.info(`[provider-writer] persisted OpenAI-compatible provider keys to ${targetFile}`);
  const fieldsWritten: ProviderPersistFieldName[] = [
    ...(input.apiKey !== undefined ? [keyName] : []),
    "AGENT_MODEL",
    "AGENT_PROVIDER",
    "AGENT_PROVIDER_PRESET",
    ...(baseUrl !== null ? (["AGENT_BASE_URL"] as const) : []),
    ...(contextWindow !== null ? (["AGENT_MODEL_CONTEXT_WINDOW"] as const) : []),
  ];
  return ok({ fieldsWritten });
}

/**
 * A direct provider selection (Anthropic, Google Gemini). The caller has
 * verified it with one real call. The key goes to the vault under the
 * provider's own name, never to `.env`; the OpenAI-compatible preset and
 * address are removed (they belong to another backend), and the window is
 * written only when the caller supplies one inside the engine's bounds.
 */
async function writeNativeProvider(
  input: NativeProviderWriteInput,
  targetFile: string,
): Promise<Result<ProviderWriteResult>> {
  const keyName = NATIVE_PROVIDER_KEY_NAMES[input.provider];
  const window = input.contextWindow;
  const contextWindow =
    window !== undefined && Number.isSafeInteger(window) && window >= MODEL_CONTEXT_WINDOW_MIN && window <= MODEL_CONTEXT_WINDOW_MAX
      ? window
      : null;
  try {
    const update: Partial<Record<VaultSecretKey, string>> = {};
    update[keyName] = input.apiKey;
    const secretWrite = await writeUnlockedSecrets(update);
    if (!secretWrite.ok) return secretWrite;
    stripManagedSecretsFromDotenvFile(targetFile);
    appendMultipleToDotenvFile(
      {
        AGENT_MODEL: input.model,
        AGENT_PROVIDER: input.provider,
        AGENT_PROVIDER_PRESET: null,
        AGENT_BASE_URL: null,
        AGENT_MODEL_CONTEXT_WINDOW: contextWindow === null ? null : String(contextWindow),
      },
      targetFile,
    );
    delete process.env.AGENT_PROVIDER_PRESET;
    delete process.env.AGENT_BASE_URL;
    if (contextWindow === null) delete process.env.AGENT_MODEL_CONTEXT_WINDOW;
  } catch (cause) {
    log.error(`[provider-writer] failed to persist ${input.provider} provider keys to ${targetFile}`, cause);
    return persistFailed();
  }
  log.info(`[provider-writer] persisted ${input.provider} provider keys to ${targetFile}`);
  const fieldsWritten: ProviderPersistFieldName[] = [
    keyName,
    "AGENT_MODEL",
    "AGENT_PROVIDER",
    ...(contextWindow !== null ? (["AGENT_MODEL_CONTEXT_WINDOW"] as const) : []),
  ];
  return ok({ fieldsWritten });
}

function isNativeWrite(input: ProviderPersistInput | NativeProviderWriteInput): input is NativeProviderWriteInput {
  return input.provider === "anthropic" || input.provider === "gemini";
}

export interface ProviderWriteResult {
  readonly fieldsWritten: ReadonlyArray<ProviderPersistFieldName>;
}

/**
 * Persists the provider secret plus non-secret provider selection. Returns
 * the full canonical fieldsWritten array on success so the renderer can
 * keep the existing completion summary.
 */
export async function writeProvider(
  input: ProviderPersistInput | NativeProviderWriteInput,
  options: ProviderWriterOptions = {},
): Promise<Result<ProviderWriteResult>> {
  const targetFile = options.envFile ?? ENV_FILE;
  if (isNativeWrite(input)) return writeNativeProvider(input, targetFile);
  if (input.provider === "vexcloud") return writeVexCloudProvider(input, targetFile);
  if (input.provider === "openai-compatible") return writeOpenAICompatibleProvider(input, targetFile);

  // Delta-save: an ABSENT `apiKey` means "keep the stored key". The vault
  // entry is then left completely untouched — we do not read-then-rewrite it,
  // so a keep-key model change cannot corrupt or re-encrypt a working secret.
  // The caller has already verified the selection against the stored key.
  const rotatedApiKey = input.apiKey;

  const updates: Record<Exclude<CanonicalKey, "OPENROUTER_API_KEY">, string> = {
    AGENT_MODEL: input.model,
    AGENT_PROVIDER: PROVIDER_AGENT_VALUE,
  };

  // "Auto (recommended)" is the ABSENCE of a pin, so it must actively erase a
  // previous one: `null` deletes the key from `.env` in the same atomic
  // read-replace-rename as the model/provider write. A file-only delete is
  // not enough — `loadProviderDotenv` (which the caller runs next) only SETS
  // keys the file contains, so a pin already resident in `process.env` from a
  // prior configuration would survive reconfiguration and keep routing to the
  // old endpoint. Deleting it here, inside the env-write lock, closes that.
  const endpointTag = input.endpointTag?.trim();
  const pinnedTag =
    endpointTag !== undefined && endpointTag.length > 0 ? endpointTag : null;

  try {
    if (rotatedApiKey !== undefined) {
      const secretWrite = await writeUnlockedSecrets({
        OPENROUTER_API_KEY: rotatedApiKey,
      });
      if (!secretWrite.ok) return secretWrite;
    }
    // Runs on BOTH paths: any plaintext managed secret left in `.env` by a
    // manual edit is scrubbed even when this save rotates nothing.
    stripManagedSecretsFromDotenvFile(targetFile);
    appendMultipleToDotenvFile(
      {
        OPENROUTER_API_KEY: null,
        AGENT_MODEL: updates.AGENT_MODEL,
        AGENT_PROVIDER: updates.AGENT_PROVIDER,
        [PROVIDER_ENDPOINT_TAG_ENV_KEY]: pinnedTag,
      },
      targetFile,
    );
    if (pinnedTag === null) {
      delete process.env[PROVIDER_ENDPOINT_TAG_ENV_KEY];
    }
  } catch (cause) {
    log.error(
      `[provider-writer] failed to persist provider keys to ${targetFile}`,
      cause,
    );
    return persistFailed();
  }

  log.info(`[provider-writer] persisted provider keys to ${targetFile}`);
  // Report only what this save actually wrote, in canonical order. The vault
  // key is omitted on a keep-key delta save and the pin key on "Auto" — both
  // are absent from THIS write, and claiming them would be a lie.
  const fieldsWritten: ReadonlyArray<ProviderPersistFieldName> = [
    ...PROVIDER_PERSIST_CANONICAL_ORDER.filter(
      (field) => field !== "OPENROUTER_API_KEY" || rotatedApiKey !== undefined,
    ),
    ...(pinnedTag !== null ? ([PROVIDER_ENDPOINT_TAG_ENV_KEY] as const) : []),
  ];
  return ok({ fieldsWritten });
}
