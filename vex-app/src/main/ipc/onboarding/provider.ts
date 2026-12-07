/**
 * vex.onboarding.providerPersist — Wizard Step 6 IPC handler (M10).
 *
 * Verify-then-persist atomically (codex turn 2 RED #1):
 *   0. Resolve the key to verify with. `apiKey` is OPTIONAL on the input:
 *      absent ⇒ the operator is changing only the model/endpoint from the
 *      configured screen, so main loads the stored key from the encrypted
 *      vault (`readUnlockedSecret`) and verifies with THAT. The stored key
 *      never crosses IPC in either direction — the renderer sends nothing
 *      and receives nothing. No stored key and none supplied ⇒
 *      `provider.api_key_required`, nothing written.
 *   1. Call `verifyOpenRouterConnection({apiKey, model})` — 16-token
 *      chat completion with hard 15s timeout + SDK retries disabled.
 *      If verify fails → return the mapped `provider.*` VexError
 *      immediately. NO .env write.
 *   2. If verify ok → wrap `writeProvider(input)` in `withEnvWriteLock`
 *      so it cannot interleave with keystoreSet / apiKeysSet /
 *      embeddingConfigure / agentCoreConfigure on the same `.env`.
 *      The writer stores the API key in the encrypted vault and writes
 *      only non-secret provider selection to `.env`.
 *   3. Persist failure → `onboarding.env_persist_failed` with
 *      `details: {verified: true}` so the renderer can render the
 *      verify-but-save-failed UX.
 *
 * Logging contract (codex turn 1 RED #6 inherited from M9):
 *   - log `provider=openrouter modelSet=true latencyMs=N correlationId=X`
 *   - NEVER apiKey value, length, prefix, model value
 *   - on failure log `errCode=X correlationId=Y`
 */

import { CH } from "@shared/ipc/channels.js";
import { err, type Result } from "@shared/ipc/result.js";
import {
  OPENAI_COMPATIBLE_KEY_NAMES,
  providerPersistInputSchema,
  providerPersistResultSchema,
  type OpenAICompatiblePersistInput,
  type ProviderPersistResult,
  type VexCloudPersistInput,
} from "@shared/schemas/provider.js";
import { checkBaseUrl } from "@vex-agent/inference/openai-compatible/base-url.js";
import {
  getOpenAICompatiblePreset,
  type OpenAICompatiblePreset,
} from "@vex-agent/inference/openai-compatible/presets.js";
import { lookupModel } from "@vex-agent/inference/model-data/lookup.js";
import { verifyOpenAICompatibleConnection } from "../../onboarding/openai-compatible-test-client.js";
import { readEnvValue } from "../../onboarding/env-state.js";
import { ENV_FILE } from "../../paths/config-dir.js";
import { loadProviderModelCatalog } from "../../onboarding/provider-model-catalog.js";
import { readVexCloudAccount } from "../../vex-cloud/account.js";
import { vexCloudRefusalError } from "../../vex-cloud/outcome.js";
import { productionVexCloudDeps } from "../../vex-cloud/production.js";
import type { HandlerContext } from "../register-handler.js";
import { writeProvider } from "../../onboarding/provider-writer.js";
import { isKnownToolCapableEndpoint } from "../../onboarding/provider-endpoint-catalog.js";
import { verifyOpenRouterConnection } from "../../onboarding/openrouter-test-client.js";
import { withEnvWriteLock } from "../../onboarding/env-write-mutex.js";
import { readUnlockedSecret } from "../../secrets/session.js";
import { loadProviderDotenv } from "@vex-lib/runtime-env.js";
import { applyNativeEmbeddingEnv } from "../../runtime/native/embedding-env.js";
import { getRuntimeMode } from "../../runtime/runtime-mode.js";
import { log } from "../../logger/index.js";
import { registerHandler } from "../register-handler.js";

/**
 * Which OpenRouter key should this persist be verified against?
 *
 * Supplied ⇒ that one (a rotation). Absent ⇒ the one already in the encrypted
 * vault. Never returns a key to the caller's caller: the value is consumed
 * main-side by `verifyOpenRouterConnection` only, and the failure paths carry
 * codes/messages that contain no key material.
 */
async function resolveApiKeyToVerify(
  suppliedApiKey: string | undefined,
  correlationId: string,
): Promise<Result<string>> {
  if (suppliedApiKey !== undefined) return { ok: true, data: suppliedApiKey };

  const stored = await readUnlockedSecret("OPENROUTER_API_KEY");
  if (!stored.ok) return stored;
  if (stored.data !== null) return { ok: true, data: stored.data };

  return err({
    code: "provider.api_key_required",
    domain: "onboarding",
    message:
      "No OpenRouter API key is stored yet, so there is nothing to keep. Enter your key to save this configuration.",
    retryable: true,
    userActionable: true,
    redacted: true,
    correlationId,
  });
}

/**
 * Verify-then-persist for Vex Cloud. The credential is the session
 * `vexCloud.signIn` stored, so verification is: that session is live on the
 * backend (`/v1/account`; a 401 removes it), and the model is in the Vex
 * Cloud catalogue. No completion is sent: a probe would spend VEX.
 */
async function persistVexCloud(
  input: VexCloudPersistInput,
  ctx: HandlerContext,
): Promise<Result<ProviderPersistResult>> {
  const started = Date.now();
  const deps = productionVexCloudDeps();
  const account = await readVexCloudAccount({ ...deps.account, api: deps.api }, ctx.signal);
  if (!account.ok) {
    return err(vexCloudRefusalError(account.refusal, ctx.requestId, "onboarding"));
  }
  if (account.value.state === "signed_out") {
    return err({
      code: "provider.api_key_required",
      domain: "onboarding",
      message:
        account.value.reason === "session_expired"
          ? "Your Vex Inference session has expired. Sign in to Vex Inference again, then save."
          : "Sign in to Vex Inference first, then save.",
      retryable: true,
      userActionable: true,
      redacted: true,
      correlationId: ctx.requestId,
    });
  }

  let modelListed: boolean;
  try {
    const catalogue = await loadProviderModelCatalog({ source: "vexcloud", signal: ctx.signal });
    modelListed = catalogue.models.some((option) => option.modelId === input.model.trim());
  } catch (cause) {
    if (cause instanceof Error && cause.name === "AbortError") throw cause;
    return err({
      code: "provider.unavailable",
      domain: "onboarding",
      message: "The Vex Inference model list could not be read, so nothing was saved. Try again in a moment.",
      retryable: true,
      userActionable: true,
      redacted: true,
      correlationId: ctx.requestId,
    });
  }
  if (!modelListed) {
    return err({
      code: "provider.model_unsupported",
      domain: "onboarding",
      message: "That model is not offered by Vex Inference. Pick one from the Vex Inference list.",
      retryable: false,
      userActionable: true,
      redacted: true,
      correlationId: ctx.requestId,
    });
  }

  const persistResult = await withEnvWriteLock(async () => {
    const result = await writeProvider(input);
    if (result.ok) {
      loadProviderDotenv({ overwrite: true });
      if (getRuntimeMode() === "native") applyNativeEmbeddingEnv();
      const { resetProvider } = await import("@vex-agent/inference/registry.js");
      resetProvider();
    }
    return result;
  });
  if (!persistResult.ok) return persistResult;
  const latencyMs = Date.now() - started;
  log.info(
    `[ipc:vex:onboarding:providerPersist] provider=vexcloud modelSet=true latencyMs=${latencyMs} correlationId=${ctx.requestId}`,
  );
  return {
    ok: true,
    data: { fieldsWritten: persistResult.data.fieldsWritten, verifiedLatencyMs: latencyMs },
  };
}

export function onboardingError(
  code: "provider.api_key_required" | "provider.context_window_required" | "validation.invalid_input",
  message: string,
  correlationId: string,
): Result<never> {
  return err({
    code,
    domain: "onboarding",
    message,
    retryable: true,
    userActionable: true,
    redacted: true,
    correlationId,
  });
}

/**
 * The key to call an OpenAI-compatible endpoint with: the one the form
 * supplied, else the one stored for THIS preset, else `null` (keyless).
 *
 *   - A stored Custom key is used only at the address it was saved with, so
 *     a key never follows a changed address to another host.
 *   - A preset that needs a key and has none is refused by name.
 *
 * The value is a SECRET: it is handed only to a main-side call, never logged
 * and never returned across IPC.
 */
export async function resolveOpenAICompatibleKey(
  preset: OpenAICompatiblePreset,
  baseUrl: string,
  suppliedKey: string | undefined,
  correlationId: string,
): Promise<Result<string | null>> {
  if (suppliedKey !== undefined) return { ok: true, data: suppliedKey };
  const stored = await readUnlockedSecret(OPENAI_COMPATIBLE_KEY_NAMES[preset.id]);
  if (!stored.ok) return stored;
  const apiKey = stored.data;
  if (apiKey !== null && preset.id === "custom") {
    const savedUrl = await readEnvValue(ENV_FILE, "AGENT_BASE_URL");
    const saved = savedUrl === null ? null : checkBaseUrl(savedUrl);
    if (saved === null || !saved.ok || saved.url !== baseUrl) {
      return onboardingError(
        "provider.api_key_required",
        "The stored key was saved for a different address. Enter the key for this address, then save.",
        correlationId,
      );
    }
  }
  if (apiKey === null && preset.keyRequirement === "required") {
    return onboardingError(
      "provider.api_key_required",
      `No ${preset.displayName} API key is stored yet. Enter your key to save this configuration.`,
      correlationId,
    );
  }
  return { ok: true, data: apiKey };
}

/**
 * Verify-then-persist for an OpenAI-compatible provider.
 *
 *   0. The address: the preset's own, or the Custom address re-checked here
 *      with the engine's rule (https anywhere, http only on localhost).
 *   1. The context window: a model the bundled price table does not know
 *      MUST come with the user's window, or the engine would size every turn
 *      to `AGENT_CONTEXT_LIMIT`. Refused by name before any call is made.
 *   2. The key: supplied, or the one stored for THIS preset. A Custom key is
 *      kept only for the address it was saved with, so a stored key never
 *      follows a changed address. A preset that needs a key and has none is
 *      refused by name.
 *   3. ONE real tool-carrying call. Nothing is written unless it succeeds.
 *   4. Write under the env lock, reload `.env`, reset the engine's provider.
 *
 * The key never crosses IPC back to the renderer and is never logged.
 */
async function persistOpenAICompatible(
  input: OpenAICompatiblePersistInput,
  ctx: HandlerContext,
): Promise<Result<ProviderPersistResult>> {
  const preset = getOpenAICompatiblePreset(input.preset);
  const model = input.model.trim();

  let baseUrl = preset.baseUrl;
  if (baseUrl === null) {
    const checked = checkBaseUrl(input.baseUrl ?? "");
    if (!checked.ok) {
      return onboardingError(
        "validation.invalid_input",
        `The endpoint address is not allowed (${checked.reason}). Use https, or http only for localhost or 127.0.0.1.`,
        ctx.requestId,
      );
    }
    baseUrl = checked.url;
  }

  const known = lookupModel(preset.id, model);
  const windowKnown = known !== null && known.contextWindow !== null;
  if (!windowKnown && input.contextWindow === undefined) {
    log.info(
      `[ipc:vex:onboarding:providerPersist] errCode=provider.context_window_required correlationId=${ctx.requestId}`,
    );
    return onboardingError(
      "provider.context_window_required",
      `Vex does not know this model's context window. Enter it (in tokens) from the ${preset.displayName} model page, then save.`,
      ctx.requestId,
    );
  }

  const keyResolution = await resolveOpenAICompatibleKey(preset, baseUrl, input.apiKey, ctx.requestId);
  if (!keyResolution.ok) return keyResolution;
  const apiKey = keyResolution.data;

  const verify = await verifyOpenAICompatibleConnection(
    { preset, baseUrl, apiKey, model },
    { correlationId: ctx.requestId, signal: ctx.signal },
  );
  if (!verify.ok) {
    log.info(
      `[ipc:vex:onboarding:providerPersist] errCode=${verify.error.code} correlationId=${ctx.requestId}`,
    );
    return verify;
  }

  const toSave: OpenAICompatiblePersistInput = {
    provider: "openai-compatible",
    preset: preset.id,
    model,
    ...(preset.id === "custom" && { baseUrl }),
    ...(input.apiKey !== undefined && { apiKey: input.apiKey }),
    // A known window comes from the table; only an unknown model's is saved.
    ...(!windowKnown && input.contextWindow !== undefined && { contextWindow: input.contextWindow }),
  };
  const persistResult = await withEnvWriteLock(async () => {
    const result = await writeProvider(toSave);
    if (result.ok) {
      loadProviderDotenv({ overwrite: true });
      if (getRuntimeMode() === "native") applyNativeEmbeddingEnv();
      const { resetProvider } = await import("@vex-agent/inference/registry.js");
      resetProvider();
    }
    return result;
  });
  if (!persistResult.ok) {
    log.info(
      `[ipc:vex:onboarding:providerPersist] errCode=${persistResult.error.code} correlationId=${ctx.requestId}`,
    );
    return persistResult;
  }
  log.info(
    `[ipc:vex:onboarding:providerPersist] provider=openai-compatible preset=${preset.id} modelSet=true ` +
      `toolCallSeen=${verify.data.toolCallSeen} latencyMs=${verify.data.latencyMs} correlationId=${ctx.requestId}`,
  );
  return {
    ok: true,
    data: { fieldsWritten: persistResult.data.fieldsWritten, verifiedLatencyMs: verify.data.latencyMs },
  };
}

export function registerProviderHandler(): () => void {
  return registerHandler({
    channel: CH.onboarding.providerPersist,
    domain: "onboarding",
    inputSchema: providerPersistInputSchema,
    outputSchema: providerPersistResultSchema,
    handle: async (input, ctx): Promise<Result<ProviderPersistResult>> => {
      if (input.provider === "vexcloud") return persistVexCloud(input, ctx);
      if (input.provider === "openai-compatible") return persistOpenAICompatible(input, ctx);
      // Step 0: resolve the key to verify with. The renderer may OMIT
      // `apiKey` to mean "keep the stored one" (delta save from the
      // configured screen), because the stored key never travels to the
      // renderer and so cannot be echoed back. Main loads it from the
      // encrypted vault instead. If nothing is stored either, refuse BY NAME
      // — a silent skip would persist a selection nothing ever verified.
      const keyResolution = await resolveApiKeyToVerify(input.apiKey, ctx.requestId);
      if (!keyResolution.ok) {
        log.info(
          `[ipc:vex:onboarding:providerPersist] ` +
            `errCode=${keyResolution.error.code} correlationId=${ctx.requestId}`,
        );
        return keyResolution;
      }

      // Step 1: verify connection BEFORE any disk write. Same 16-token
      // completion on BOTH paths — a keep-key save is verified exactly as
      // strictly as a first-run save.
      const verifyResult = await verifyOpenRouterConnection(
        { apiKey: keyResolution.data, model: input.model },
        { correlationId: ctx.requestId },
      );
      if (!verifyResult.ok) {
        log.info(
          `[ipc:vex:onboarding:providerPersist] ` +
            `errCode=${verifyResult.error.code} correlationId=${ctx.requestId}`,
        );
        return verifyResult;
      }

      const latencyMs = verifyResult.data.latencyMs;

      // Step 1b: authorise the optional endpoint pin. The renderer is
      // untrusted, so a tag is written only after it is proven to be one of
      // the tool-capable endpoints main itself projected for THIS model. An
      // unknown (or unverifiable) tag is rejected BY NAME rather than
      // silently dropped — a silent drop would tell the operator their
      // provider choice was saved while requests kept routing elsewhere.
      const endpointTag = input.endpointTag?.trim();
      if (endpointTag !== undefined && endpointTag.length > 0) {
        const known = await isKnownToolCapableEndpoint(
          input.model.trim(),
          endpointTag,
          { signal: ctx.signal },
        );
        if (!known) {
          log.info(
            `[ipc:vex:onboarding:providerPersist] ` +
              `errCode=provider.endpoint_unavailable correlationId=${ctx.requestId}`,
          );
          return err({
            code: "provider.endpoint_unavailable",
            domain: "onboarding",
            message: `"${endpointTag}" is not an available tool-capable provider for this model. Pick another provider or choose Auto.`,
            retryable: true,
            userActionable: true,
            redacted: true,
            correlationId: ctx.requestId,
          });
        }
      }

      // Step 2: persist vault secret + non-secret env values inside the env-write mutex.
      // On success, reload the non-secret .env into process.env (overwrite — the
      // user just rewrote it) and reset the engine's cached inference provider so
      // the next resolveProvider() rebuilds with the new model. Both run inside
      // the lock so the handler cannot report success before env + provider cache
      // are coherent.
      const persistResult = await withEnvWriteLock(async () => {
        const result = await writeProvider(input);
        if (result.ok) {
          loadProviderDotenv({ overwrite: true });
          // The file holds the bundled embeddings tuple; the native server's
          // live port and key exist only in memory and must win again.
          if (getRuntimeMode() === "native") applyNativeEmbeddingEnv();
          const { resetProvider } = await import(
            "@vex-agent/inference/registry.js"
          );
          resetProvider();
        }
        return result;
      });
      if (!persistResult.ok) {
        log.info(
          `[ipc:vex:onboarding:providerPersist] ` +
            `errCode=${persistResult.error.code} correlationId=${ctx.requestId}`,
        );
        return persistResult;
      }

      log.info(
        `[ipc:vex:onboarding:providerPersist] ` +
          `provider=openrouter modelSet=true latencyMs=${latencyMs} ` +
          `correlationId=${ctx.requestId}`,
      );

      return {
        ok: true,
        data: {
          fieldsWritten: persistResult.data.fieldsWritten,
          verifiedLatencyMs: latencyMs,
        },
      };
    },
  });
}
