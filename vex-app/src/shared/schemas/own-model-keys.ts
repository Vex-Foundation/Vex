/**
 * Settings > Models, the Own key side: the user's own API keys, which one is
 * the default, and whether chats may continue on Vex Inference when every key
 * fails.
 *
 * The keys live in the vault as one entry (`OWN_MODEL_KEYS`, parsed by the
 * engine's `inference/own-keys.ts`); main is the only reader and writer. What
 * crosses IPC is a VIEW: per key the provider, the model, the last four
 * characters of the key and its checked state. A key never travels back to
 * the renderer, and the renderer sends one only to Add key.
 *
 * A PROVIDER IS AN ENTRY. `OWN_KEY_PROVIDERS` lists every provider Add key
 * offers, in order. The direct adapters (Anthropic, Google Gemini) are two
 * such entries, whose models come from the provider's own model list. The
 * engine's id list must equal `OWN_KEY_PROVIDER_IDS`; a main-side test fails
 * if they drift.
 */

import { z } from "zod";
import {
  OPENAI_COMPATIBLE_PRESETS,
  OPENAI_COMPATIBLE_PRESET_IDS,
  modelContextWindowSchema,
  openAICompatibleBaseUrlSchema,
  type OpenAICompatiblePresetId,
} from "./provider.js";

/** The providers Vex talks to directly, each through its own official SDK. */
export const NATIVE_KEY_PROVIDER_IDS = ["anthropic", "gemini"] as const;
export const nativeKeyProviderIdSchema = z.enum(NATIVE_KEY_PROVIDER_IDS);
export type NativeKeyProviderId = z.infer<typeof nativeKeyProviderIdSchema>;

export function isNativeKeyProviderId(value: string): value is NativeKeyProviderId {
  return (NATIVE_KEY_PROVIDER_IDS as readonly string[]).includes(value);
}

export const OWN_KEY_PROVIDER_IDS = ["openrouter", ...NATIVE_KEY_PROVIDER_IDS, ...OPENAI_COMPATIBLE_PRESET_IDS] as const;
export const ownKeyProviderIdSchema = z.enum(OWN_KEY_PROVIDER_IDS);
export type OwnKeyProviderId = z.infer<typeof ownKeyProviderIdSchema>;

export interface OwnKeyProviderInfo {
  readonly id: OwnKeyProviderId;
  /** The name the user reads. */
  readonly name: string;
  /** `required`: no key, no save. `optional`: only if the endpoint asks. */
  readonly keyRequirement: "required" | "optional";
  /** Custom only: the user types the address. */
  readonly needsAddress: boolean;
  /** Runs on this machine: nothing is billed there. */
  readonly local: boolean;
  /**
   * Which model list Add key reads: OpenRouter's catalogue, the endpoint's
   * own, or (a direct adapter) the provider's own model list.
   */
  readonly modelSource: "openrouter" | "endpoint" | "native";
  /** One line under the key field: where the key comes from. `null`: the generic line. */
  readonly keyHint: string | null;
}

function presetInfo(id: OpenAICompatiblePresetId): OwnKeyProviderInfo {
  const preset = OPENAI_COMPATIBLE_PRESETS[id];
  return {
    id,
    name: id === "custom" ? "Custom" : preset.displayName,
    keyRequirement: preset.keyRequirement,
    needsAddress: preset.baseUrl === null,
    local: preset.local,
    modelSource: "endpoint",
    keyHint: null,
  };
}

/** Every provider a key may name, in the order Add key offers them. */
export const OWN_KEY_PROVIDERS: readonly OwnKeyProviderInfo[] = [
  {
    id: "openrouter",
    name: "OpenRouter",
    keyRequirement: "required",
    needsAddress: false,
    local: false,
    modelSource: "openrouter",
    keyHint: null,
  },
  {
    id: "anthropic",
    name: "Anthropic",
    keyRequirement: "required",
    needsAddress: false,
    local: false,
    modelSource: "native",
    keyHint: "A Claude API key from console.anthropic.com, under API keys. It starts with sk-ant-.",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    keyRequirement: "required",
    needsAddress: false,
    local: false,
    modelSource: "native",
    keyHint: "A Gemini API key from Google AI Studio (aistudio.google.com), under Get API key. It starts with AIza.",
  },
  ...OPENAI_COMPATIBLE_PRESET_IDS.map(presetInfo),
];

/**
 * The providers Add key offers that run in the cloud at a fixed address
 * (OpenRouter, Anthropic, Google Gemini, OpenAI, DeepSeek, Groq, Mistral,
 * xAI), in its order: the picker's ADD A DIRECT KEY lines name these.
 */
export const HOSTED_KEY_PROVIDERS: readonly OwnKeyProviderId[] = OWN_KEY_PROVIDERS.filter(
  (provider) => !provider.local && !provider.needsAddress,
).map((provider) => provider.id);

export function ownKeyProviderInfo(id: OwnKeyProviderId): OwnKeyProviderInfo {
  const found = OWN_KEY_PROVIDERS.find((provider) => provider.id === id);
  if (found === undefined) throw new Error(`unknown own-key provider ${id}`);
  return found;
}

/** The shortest key Add key accepts (VEX Cloud's rule); a keyless local endpoint sends none. */
export const MIN_API_KEY_LENGTH = 16;

export const ownKeyStatusSchema = z.enum(["verified", "failed", "unchecked"]);
export type OwnKeyStatus = z.infer<typeof ownKeyStatusSchema>;

const keyIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const modelIdSchema = z.string().trim().min(1).max(200);

/** One key as the page shows it. Never the key: its last four characters only. */
export const ownKeyViewSchema = z
  .object({
    id: keyIdSchema,
    provider: ownKeyProviderIdSchema,
    model: modelIdSchema,
    /** The key's last four characters, or `null` for a keyless endpoint. */
    keyTail: z.string().regex(/^[\x21-\x7e]{1,4}$/).nullable(),
    /** Custom only: the address's host, so two Custom keys can be told apart. */
    host: z.string().min(1).max(253).nullable(),
    status: ownKeyStatusSchema,
    /** A bounded error code from the last failed check, never provider text. */
    failureCode: z.string().regex(/^[a-z_.]{1,64}$/).nullable(),
    checkedAt: z.string().datetime({ offset: true }).nullable(),
    isDefault: z.boolean(),
  })
  .strict();
export type OwnKeyView = z.infer<typeof ownKeyViewSchema>;

/** Why Fallback cannot be turned on right now. */
export const fallbackBlockSchema = z.enum(["vex_signed_out"]);
export type FallbackBlock = z.infer<typeof fallbackBlockSchema>;

export const ownKeysStateSchema = z
  .object({
    keys: z.array(ownKeyViewSchema).max(16),
    defaultId: keyIdSchema.nullable(),
    /** Which side chats run on now: own keys, Vex Inference, or nothing set up. */
    active: z.enum(["own", "vex", "none"]),
    fallback: z
      .object({
        on: z.boolean(),
        /** The Vex Inference model fallback runs, when it is on. */
        model: modelIdSchema.nullable(),
        /** `null` when the switch can be turned on. */
        blocked: fallbackBlockSchema.nullable(),
      })
      .strict(),
  })
  .strict();
export type OwnKeysState = z.infer<typeof ownKeysStateSchema>;

const apiKeyInputSchema = z.string().trim().min(MIN_API_KEY_LENGTH).max(200);

/**
 * Add key. Main checks the key with ONE real call before it saves anything.
 * `baseUrl` is required for Custom and refused for every other provider;
 * `contextWindow` is the user's answer for a model the price table does not
 * know (main asks for it by name when needed).
 */
export const ownKeysAddInputSchema = z
  .object({
    provider: ownKeyProviderIdSchema,
    apiKey: apiKeyInputSchema.optional(),
    baseUrl: openAICompatibleBaseUrlSchema.optional(),
    model: modelIdSchema,
    contextWindow: modelContextWindowSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.provider === "custom" && value.baseUrl === undefined) {
      ctx.addIssue({ code: "custom", path: ["baseUrl"], message: "base_url_required" });
    }
    if (value.provider !== "custom" && value.baseUrl !== undefined) {
      ctx.addIssue({ code: "custom", path: ["baseUrl"], message: "base_url_fixed_by_preset" });
    }
    if (value.apiKey === undefined && ownKeyProviderInfo(value.provider).keyRequirement === "required") {
      ctx.addIssue({ code: "custom", path: ["apiKey"], message: "api_key_required" });
    }
  });
export type OwnKeysAddInput = z.infer<typeof ownKeysAddInputSchema>;

export const ownKeyIdInputSchema = z.object({ id: keyIdSchema }).strict();
export type OwnKeyIdInput = z.infer<typeof ownKeyIdInputSchema>;

export const ownKeysFallbackInputSchema = z.object({ on: z.boolean() }).strict();
export type OwnKeysFallbackInput = z.infer<typeof ownKeysFallbackInputSchema>;

export const ownKeysListInputSchema = z.object({}).strict();

/**
 * Add key's Load models for a direct provider: its own model list, read with
 * the key typed in the form (not yet saved) or, absent, the one stored for
 * this provider. Answered in the endpoint list's shape.
 */
export const ownKeysListModelsInputSchema = z
  .object({
    provider: nativeKeyProviderIdSchema,
    apiKey: apiKeyInputSchema.optional(),
  })
  .strict();
export type OwnKeysListModelsInput = z.infer<typeof ownKeysListModelsInputSchema>;
export const ownKeysUseInputSchema = z.object({}).strict();
