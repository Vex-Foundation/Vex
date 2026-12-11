/**
 * Who serves a model row, in the words the composer's key and its tooltip
 * use: "Vex Inference", "OpenRouter", "Anthropic", "Google Gemini", or on the
 * user's own OpenAI-compatible provider the preset's name ("Groq", "OpenAI"). A Custom endpoint has no name of its
 * own, so it reads "your custom endpoint". `null` when the row names a
 * backend this build does not know: the key then claims no provider.
 */

import type { ModelOptionDto } from "@shared/schemas/models.js";
import { ownKeyProviderIdSchema, ownKeyProviderInfo } from "@shared/schemas/own-model-keys.js";
import { providerNameSchema } from "@shared/schemas/provider.js";
import { PROVIDER_DISPLAY_NAME } from "../../../components/common/ProviderMark.js";

export function servedByName(
  option: Pick<ModelOptionDto, "providerId" | "brand"> | null | undefined,
): string | null {
  const provider = providerNameSchema.safeParse(option?.providerId);
  if (!provider.success) return null;
  if (provider.data !== "openai-compatible") return PROVIDER_DISPLAY_NAME[provider.data];
  const preset = ownKeyProviderIdSchema.safeParse(option?.brand);
  if (!preset.success || preset.data === "openrouter") return "your own provider";
  return preset.data === "custom" ? "your custom endpoint" : ownKeyProviderInfo(preset.data).name;
}
