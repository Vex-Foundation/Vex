/**
 * Read-only model catalogues for provider setup: the OpenRouter public
 * catalogue, or the Vex Cloud allowlist when `provider: "vexcloud"`, on one
 * channel; the user's own (OpenAI-compatible) endpoint's tool-capable models
 * on another.
 */

import { CH } from "@shared/ipc/channels.js";
import { err, ok, type Result } from "@shared/ipc/result.js";
import {
  providerListModelsInputSchema,
  providerListModelsResultSchema,
  providerListOpenAICompatibleModelsInputSchema,
  providerListOpenAICompatibleModelsResultSchema,
  type ProviderListModelsResult,
  type ProviderListOpenAICompatibleModelsResult,
} from "@shared/schemas/provider.js";
import { checkBaseUrl } from "@vex-agent/inference/openai-compatible/base-url.js";
import { getOpenAICompatiblePreset } from "@vex-agent/inference/openai-compatible/presets.js";
import { loadProviderModelCatalog } from "../../onboarding/provider-model-catalog.js";
import { loadOpenAICompatibleModelCatalog } from "../../onboarding/openai-compatible-model-catalog.js";
import { mapVerifyFailure } from "../../onboarding/openai-compatible-test-client.js";
import { onboardingError, resolveOpenAICompatibleKey } from "./provider.js";
import { log } from "../../logger/index.js";
import { registerHandler } from "../register-handler.js";

export function registerProviderModelsHandler(): () => void {
  return registerHandler({
    channel: CH.onboarding.providerListModels,
    domain: "onboarding",
    inputSchema: providerListModelsInputSchema,
    outputSchema: providerListModelsResultSchema,
    handle: async (input, ctx): Promise<Result<ProviderListModelsResult>> => {
      const source = input.provider ?? "openrouter";
      try {
        const result = await loadProviderModelCatalog({ source, signal: ctx.signal });
        log.info(
          `[ipc:vex:onboarding:providerListModels] ok source=${source} count=${result.models.length} correlationId=${ctx.requestId}`,
        );
        return ok(result);
      } catch (cause: unknown) {
        const className =
          cause instanceof Error ? cause.constructor.name : typeof cause;
        log.warn(
          `[ipc:vex:onboarding:providerListModels] failed source=${source} class=${className} correlationId=${ctx.requestId}`,
        );
        return err({
          code: "provider.unavailable",
          domain: "onboarding",
          message:
            source === "vexcloud"
              ? "The Vex Inference model list is temporarily unavailable. Try again in a moment."
              : "The OpenRouter model catalogue is temporarily unavailable.",
          retryable: true,
          userActionable: true,
          redacted: true,
          correlationId: ctx.requestId,
        });
      }
    },
  });
}

/**
 * The user's own endpoint's models. The address is the preset's own, or the
 * Custom address re-checked with the engine's rule; the key is the one typed
 * in the form or the one stored for this preset. A failure names the preset
 * and never carries the key, the address or the vendor's text.
 */
export function registerOpenAICompatibleModelsHandler(): () => void {
  return registerHandler({
    channel: CH.onboarding.providerListOpenAICompatibleModels,
    domain: "onboarding",
    inputSchema: providerListOpenAICompatibleModelsInputSchema,
    outputSchema: providerListOpenAICompatibleModelsResultSchema,
    handle: async (input, ctx): Promise<Result<ProviderListOpenAICompatibleModelsResult>> => {
      const preset = getOpenAICompatiblePreset(input.preset);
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
      const key = await resolveOpenAICompatibleKey(preset, baseUrl, input.apiKey, ctx.requestId);
      if (!key.ok) return key;
      try {
        const result = await loadOpenAICompatibleModelCatalog({
          preset,
          baseUrl,
          apiKey: key.data,
          signal: ctx.signal,
        });
        log.info(
          `[ipc:vex:onboarding:providerListOpenAICompatibleModels] ok preset=${preset.id} ` +
            `source=${result.source} count=${result.models.length} correlationId=${ctx.requestId}`,
        );
        return ok(result);
      } catch (cause: unknown) {
        return err(mapVerifyFailure(cause, preset, ctx.requestId));
      }
    },
  });
}
