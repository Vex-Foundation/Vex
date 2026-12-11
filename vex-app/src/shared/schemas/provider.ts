/**
 * Schemas for `vex.onboarding.providerPersist` — Wizard Step 6 (M10).
 *
 * Single IPC that does verify-then-persist atomically (codex turn 2
 * RED #1): handler tests the OpenRouter key+model via a 1-shot chat
 * completion, then stores OPENROUTER_API_KEY in the encrypted vault
 * and writes non-secret AGENT_MODEL + AGENT_PROVIDER=openrouter to
 * `.env`. If verify fails, no persist happens.
 *
 * Input validation:
 *   - `.trim().min(1).max(200)` for apiKey + model (codex turn 1 RED #4
 *     — whitespace-only bypass on plain `.min(1)`).
 *   - `provider` literal "openrouter" only.
 *
 * Output:
 *   - `fieldsWritten` in canonical order (matches engine resolution
 *     precedence in `src/vex-agent/inference/registry.ts:41-108` —
 *     explicit AGENT_PROVIDER overrides fallback).
 *   - `verifiedLatencyMs` from the verify step, surfaced in the
 *     success card.
 */

import { z } from "zod";
import { AGENT_CONTEXT_LIMIT } from "@vex-lib/agent-config.js";
import { USD_DECIMAL_PATTERN } from "../usd-per-million.js";

/**
 * The inference backends (owner decision D1): `openrouter` is bring your own
 * key; `vexcloud` is the Vex Cloud gateway paid in VEX, whose credential is
 * the session `vexCloud.signIn` stores, never a key typed here;
 * `openai-compatible` is any Chat Completions endpoint the user picks by
 * preset (OpenAI, DeepSeek, Groq, Mistral, xAI, Ollama, LM Studio) or by a
 * custom address, with its own key in the vault; `anthropic` and `gemini` are
 * the direct providers, each with its own key in the vault, added from
 * Settings > Models.
 */
export const providerNameSchema = z.enum(["openrouter", "vexcloud", "openai-compatible", "anthropic", "gemini"]);
export type ProviderName = z.infer<typeof providerNameSchema>;

const trimmedSecret = z.string().trim().min(1).max(200);

// ── OpenAI-compatible presets ──────────────────────────────────────────────
//
// The renderer-safe half of the engine's preset table
// (`src/vex-agent/inference/openai-compatible/presets.ts`): ids, the names
// users read, the fixed address and whether a key is needed. The wire quirks
// stay in the engine. The engine is main-only (`@vex-agent`), so this is a
// copy, and a main-side parity test fails if the two ever drift.

export const OPENAI_COMPATIBLE_PRESET_IDS = [
  "openai",
  "deepseek",
  "groq",
  "mistral",
  "xai",
  "ollama",
  "lmstudio",
  "custom",
] as const;

export const openAICompatiblePresetIdSchema = z.enum(OPENAI_COMPATIBLE_PRESET_IDS);
export type OpenAICompatiblePresetId = z.infer<typeof openAICompatiblePresetIdSchema>;

export interface OpenAICompatiblePresetInfo {
  readonly id: OpenAICompatiblePresetId;
  readonly displayName: string;
  /** Fixed address, or `null` for Custom, where the user types one. */
  readonly baseUrl: string | null;
  /** `required`: no key, no save. `optional`: only if the endpoint asks. */
  readonly keyRequirement: "required" | "optional";
  /** Runs on this machine: nothing is billed, tool support is often weak. */
  readonly local: boolean;
  /** Shown before the endpoint's own model list loads. Suggestions only. */
  readonly suggestedModels: readonly string[];
}

export const OPENAI_COMPATIBLE_PRESETS: Readonly<
  Record<OpenAICompatiblePresetId, OpenAICompatiblePresetInfo>
> = {
  openai: {
    id: "openai",
    displayName: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    keyRequirement: "required",
    local: false,
    suggestedModels: ["gpt-5", "gpt-5-mini", "gpt-4.1"],
  },
  deepseek: {
    id: "deepseek",
    displayName: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    keyRequirement: "required",
    local: false,
    suggestedModels: ["deepseek-v4-flash", "deepseek-v4-pro"],
  },
  groq: {
    id: "groq",
    displayName: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    keyRequirement: "required",
    local: false,
    suggestedModels: ["openai/gpt-oss-120b", "llama-3.3-70b-versatile"],
  },
  mistral: {
    id: "mistral",
    displayName: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    keyRequirement: "required",
    local: false,
    suggestedModels: ["mistral-large-latest", "mistral-medium-latest"],
  },
  xai: {
    id: "xai",
    displayName: "xAI",
    baseUrl: "https://api.x.ai/v1",
    keyRequirement: "required",
    local: false,
    suggestedModels: ["grok-4.7", "grok-4.6"],
  },
  ollama: {
    id: "ollama",
    displayName: "Ollama",
    baseUrl: "http://localhost:11434/v1",
    keyRequirement: "optional",
    local: true,
    suggestedModels: ["qwen3:8b", "llama3.1:8b"],
  },
  lmstudio: {
    id: "lmstudio",
    displayName: "LM Studio",
    baseUrl: "http://localhost:1234/v1",
    keyRequirement: "optional",
    local: true,
    suggestedModels: [],
  },
  custom: {
    id: "custom",
    displayName: "Custom endpoint",
    baseUrl: null,
    keyRequirement: "optional",
    local: false,
    suggestedModels: [],
  },
};

/** Every preset, in the order setup offers them. */
export function listOpenAICompatiblePresets(): readonly OpenAICompatiblePresetInfo[] {
  return OPENAI_COMPATIBLE_PRESET_IDS.map((id) => OPENAI_COMPATIBLE_PRESETS[id]);
}

// ── The custom address rule ────────────────────────────────────────────────
//
// The same rule as the engine's `openai-compatible/base-url.ts`, which the
// transport re-applies before every request, so this copy is the form's early
// answer and never the only guard:
//   - `https` for any host;
//   - `http` ONLY for a host written exactly `localhost` or `127.0.0.1`
//     (`localhost.evil.com`, `127.1` and `localhost.` are refused);
//   - no userinfo (`http://localhost@evil.com`), no query, no fragment.
// A rejection names a reason, never the address.

const HTTP_LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);
const MAX_BASE_URL_LENGTH = 2048;

export const BASE_URL_REJECTIONS = [
  "empty",
  "too_long",
  "malformed",
  "unsupported_scheme",
  "http_not_loopback",
  "userinfo",
  "query_or_fragment",
] as const;
export type BaseUrlRejection = (typeof BASE_URL_REJECTIONS)[number];

export type BaseUrlCheck =
  | { readonly ok: true; readonly url: string; readonly loopback: boolean }
  | { readonly ok: false; readonly reason: BaseUrlRejection };

/** The host as written in `raw`'s authority, lowercased, without the port. */
function literalHost(raw: string): string | null {
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(raw);
  const authority = match?.[1];
  if (authority === undefined) return null;
  if (authority.includes("@")) return null;
  if (authority.startsWith("[")) {
    const end = authority.indexOf("]");
    return end === -1 ? null : authority.slice(0, end + 1).toLowerCase();
  }
  const colon = authority.lastIndexOf(":");
  return (colon === -1 ? authority : authority.slice(0, colon)).toLowerCase();
}

/** Check and normalise a user-typed OpenAI-compatible address. */
export function checkOpenAICompatibleBaseUrl(input: string): BaseUrlCheck {
  const raw = input.trim();
  if (raw.length === 0) return { ok: false, reason: "empty" };
  if (raw.length > MAX_BASE_URL_LENGTH) return { ok: false, reason: "too_long" };
  if (/[\s\u0000-\u001f\u007f\\]/.test(raw)) return { ok: false, reason: "malformed" };

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, reason: "unsupported_scheme" };
  }
  if (parsed.username !== "" || parsed.password !== "" || /^[a-z]+:\/\/[^/?#]*@/i.test(raw)) {
    return { ok: false, reason: "userinfo" };
  }
  if (parsed.search !== "" || parsed.hash !== "" || raw.includes("?") || raw.includes("#")) {
    return { ok: false, reason: "query_or_fragment" };
  }
  if (parsed.hostname === "") return { ok: false, reason: "malformed" };

  const host = literalHost(raw);
  if (host === null) return { ok: false, reason: "malformed" };
  const loopback = HTTP_LOOPBACK_HOSTS.has(host) && parsed.hostname === host;
  if (parsed.protocol === "http:" && !loopback) {
    return { ok: false, reason: "http_not_loopback" };
  }
  const path = parsed.pathname.replace(/\/+$/, "");
  return { ok: true, url: `${parsed.protocol}//${parsed.host}${path}`, loopback };
}

/** What the form says for each rejection. Never quotes the address. */
export const BASE_URL_REJECTION_COPY: Readonly<Record<BaseUrlRejection, string>> = {
  empty: "Enter the endpoint address.",
  too_long: "That address is too long.",
  malformed: "That is not a valid address.",
  unsupported_scheme: "The address must start with https:// (or http:// for this computer).",
  http_not_loopback: "Plain http is allowed only for localhost or 127.0.0.1. Use https for any other host.",
  userinfo: "Remove the name or password from the address. Your key goes in the key field.",
  query_or_fragment: "Remove the ? or # part. The address is the base the app adds paths to.",
};

/** A custom endpoint address that passes the rule, as typed (main normalises). */
export const openAICompatibleBaseUrlSchema = z
  .string()
  .max(MAX_BASE_URL_LENGTH)
  .superRefine((value, ctx) => {
    const checked = checkOpenAICompatibleBaseUrl(value);
    if (!checked.ok) {
      // The reason only: an address can carry a token, so it is never echoed.
      ctx.addIssue({ code: "custom", message: `base_url_${checked.reason}` });
    }
  });

/** Bounds for a model's context window the user types: `AGENT_CONTEXT_LIMIT`'s. */
export const MODEL_CONTEXT_WINDOW_MIN = AGENT_CONTEXT_LIMIT.min;
export const MODEL_CONTEXT_WINDOW_MAX = AGENT_CONTEXT_LIMIT.max;

export const modelContextWindowSchema = z
  .number()
  .int()
  .min(MODEL_CONTEXT_WINDOW_MIN)
  .max(MODEL_CONTEXT_WINDOW_MAX);

export const openRouterPersistInputSchema = z
  .object({
    provider: z.literal("openrouter"),
    /**
     * OPTIONAL (delta-save). Present ⇒ rotate: this value is verified and
     * becomes the new vault entry. ABSENT ⇒ keep the currently stored key:
     * main loads it from the encrypted vault, verifies `{storedKey, model}`
     * with it, and leaves the vault entry untouched. If no key is stored and
     * none is supplied, main rejects BY NAME (`provider.api_key_required`) —
     * there is no silent fallback to an unverified configuration.
     *
     * Still `.trim().min(1)` when present, so a whitespace-only string is a
     * validation error rather than an accidental "keep existing" — the
     * renderer must OMIT the field to mean "keep".
     */
    apiKey: trimmedSecret.optional(),
    model: trimmedSecret,
    /**
     * Optional pinned OpenRouter endpoint `tag` (wizard provider select).
     * Omitted/undefined ⇒ "Auto (recommended)" — no pin, and the writer
     * REMOVES any previously persisted pin. UNTRUSTED: the handler verifies
     * the tag belongs to the selected model's tool-capable endpoint list
     * before anything is written.
     */
    endpointTag: z
      .string()
      .trim()
      .min(1)
      .max(200)
      // Closed charset matching live tags (`anthropic`, `anthropic/2`,
      // `google-vertex/global`, `amazon-bedrock/eu-west-1`). Bounds what the
      // rejection message may echo back and what may reach `.env`.
      .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/)
      .optional(),
  })
  .strict();

/**
 * Vex Cloud selection. No credential field at all: main verifies the stored
 * Vex Cloud session against `/v1/account` and the model against the Vex Cloud
 * catalogue before anything is written. An OpenRouter-only field (`apiKey`,
 * `endpointTag`) is rejected by `.strict()`, never silently dropped.
 */
export const vexCloudPersistInputSchema = z
  .object({
    provider: z.literal("vexcloud"),
    model: trimmedSecret,
  })
  .strict();

/**
 * An OpenAI-compatible selection. Main verifies it with ONE real tool call
 * before anything is written, then stores the key in the vault under the
 * preset's own name (`OPENAI_COMPATIBLE_KEY_ENV`), never in `.env`.
 *
 *   - `baseUrl` is REQUIRED for Custom and REJECTED for every other preset,
 *     whose address is fixed: a hosted vendor's key must never be sent to an
 *     address the form changed.
 *   - `apiKey` absent means keep the key stored for THIS preset. A preset
 *     that needs a key and has none stored is refused by main, by name.
 *   - `contextWindow` is the user's answer for a model the bundled price
 *     table does not know. Main requires it in that case and saves it as
 *     `AGENT_MODEL_CONTEXT_WINDOW`; for a known model it is ignored.
 */
export const openAICompatiblePersistInputSchema = z
  .object({
    provider: z.literal("openai-compatible"),
    preset: openAICompatiblePresetIdSchema,
    baseUrl: openAICompatibleBaseUrlSchema.optional(),
    apiKey: trimmedSecret.optional(),
    model: trimmedSecret,
    contextWindow: modelContextWindowSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.preset === "custom" && value.baseUrl === undefined) {
      ctx.addIssue({ code: "custom", path: ["baseUrl"], message: "base_url_required" });
    }
    if (value.preset !== "custom" && value.baseUrl !== undefined) {
      ctx.addIssue({ code: "custom", path: ["baseUrl"], message: "base_url_fixed_by_preset" });
    }
  });

export const providerPersistInputSchema = z.discriminatedUnion("provider", [
  openRouterPersistInputSchema,
  vexCloudPersistInputSchema,
  openAICompatiblePersistInputSchema,
]);

export type OpenRouterPersistInput = z.infer<typeof openRouterPersistInputSchema>;
export type VexCloudPersistInput = z.infer<typeof vexCloudPersistInputSchema>;
export type OpenAICompatiblePersistInput = z.infer<typeof openAICompatiblePersistInputSchema>;
export type ProviderPersistInput = z.infer<typeof providerPersistInputSchema>;

/**
 * Canonical fields reported by `providerPersist` (M10). Order
 * matches the deterministic persist order in `provider-writer.ts`.
 * Engine resolution precedence (`registry.ts:41-108`):
 *   1. Explicit `AGENT_PROVIDER` value
 *   2. `OPENROUTER_API_KEY` + `AGENT_MODEL` present → openrouter
 * The API key is stored in the encrypted vault; provider/model selection
 * stays in `.env` so the GUI's wizard choice is unambiguous even when
 * stale `AGENT_PROVIDER` lines exist from manual edits.
 */
export const PROVIDER_PERSIST_CANONICAL_ORDER = [
  "OPENROUTER_API_KEY",
  "AGENT_MODEL",
  "AGENT_PROVIDER",
] as const;

/**
 * `.env` key holding the optional pinned endpoint tag. Written ONLY when the
 * operator picks an explicit provider; "Auto" removes it. Reported in
 * `fieldsWritten` only when actually written, so the success summary never
 * claims a key that is absent from disk.
 */
export const PROVIDER_ENDPOINT_TAG_ENV_KEY = "OPENROUTER_ENDPOINT_TAG";

/** The vault key each OpenAI-compatible preset's model key is stored under. */
export const OPENAI_COMPATIBLE_KEY_NAMES = {
  openai: "OPENAI_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  groq: "GROQ_API_KEY",
  mistral: "MISTRAL_API_KEY",
  xai: "XAI_API_KEY",
  ollama: "OLLAMA_API_KEY",
  lmstudio: "LMSTUDIO_API_KEY",
  custom: "CUSTOM_MODEL_API_KEY",
} as const satisfies Readonly<Record<OpenAICompatiblePresetId, string>>;

/**
 * The vault key each direct provider's model key is stored under (the
 * engine's `NATIVE_PROVIDER_KEY_ENV`; a main-side parity test pins them).
 */
export const NATIVE_PROVIDER_KEY_NAMES = {
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY",
} as const;
export type NativeProviderName = keyof typeof NATIVE_PROVIDER_KEY_NAMES;

/**
 * A direct provider selection (Anthropic, Google Gemini), written by Settings >
 * Models when such a key becomes the default. Main only: it never crosses IPC
 * in this shape (Add key's own input does), and the setup step does not offer
 * these providers. The key goes to the vault under the provider's own name;
 * `contextWindow` is saved as `AGENT_MODEL_CONTEXT_WINDOW` when the price
 * table does not know the model.
 */
export interface NativeProviderWriteInput {
  readonly provider: NativeProviderName;
  readonly model: string;
  readonly apiKey: string;
  readonly contextWindow?: number;
}

/** The non-secret `.env` names an OpenAI-compatible save writes. */
export const OPENAI_COMPATIBLE_ENV_KEYS = [
  "AGENT_PROVIDER_PRESET",
  "AGENT_BASE_URL",
  "AGENT_MODEL_CONTEXT_WINDOW",
] as const;

export const providerPersistFieldNameSchema = z.enum([
  ...PROVIDER_PERSIST_CANONICAL_ORDER,
  PROVIDER_ENDPOINT_TAG_ENV_KEY,
  ...Object.values(OPENAI_COMPATIBLE_KEY_NAMES),
  ...Object.values(NATIVE_PROVIDER_KEY_NAMES),
  ...OPENAI_COMPATIBLE_ENV_KEYS,
]);

export type ProviderPersistFieldName = z.infer<
  typeof providerPersistFieldNameSchema
>;

export const providerPersistResultSchema = z
  .object({
    fieldsWritten: z.array(providerPersistFieldNameSchema).readonly(),
    verifiedLatencyMs: z.number().int().nonnegative(),
  })
  .strict();

export type ProviderPersistResult = z.infer<typeof providerPersistResultSchema>;

export const PROVIDER_MODEL_CATALOG_MAX = 1_000;

export const providerModelOptionSchema = z
  .object({
    modelId: z.string().trim().min(1).max(200),
    displayName: z.string().trim().min(1).max(200),
    providerId: z.string().trim().min(1).max(64),
    contextLength: z.number().int().positive().nullable(),
    /**
     * USD per one million prompt tokens as exact decimal text ("0.14375"),
     * shifted from the provider's per-token string without a float; null when
     * the provider states no plain price. For Vex Inference it is the price
     * charged, margin included.
     */
    pricingInputPerMillion: z.string().regex(USD_DECIMAL_PATTERN).nullable(),
    /** USD per one million completion tokens, exact decimal text, as above. */
    pricingOutputPerMillion: z.string().regex(USD_DECIMAL_PATTERN).nullable(),
    /**
     * Unix seconds the model was published (`Model.created`). OPTIONAL and
     * additive: an older cached payload, or a future catalogue row that stops
     * reporting it, simply sorts LAST instead of breaking the schema.
     */
    created: z.number().int().positive().optional(),
  })
  .strict();

export type ProviderModelOption = z.infer<typeof providerModelOptionSchema>;

/**
 * Which catalogue to list: the OpenRouter public catalogue (the default, and
 * the only value before Vex Cloud) or the Vex Cloud allowlist from its own
 * `/v1/models`.
 */
/**
 * The hosted catalogues this channel lists. The user's own provider lists its
 * models from its own endpoint on a separate channel, so it is not a value
 * here: a request for it must never silently return OpenRouter's list.
 */
export const catalogProviderNameSchema = z.enum(["openrouter", "vexcloud"]);
export type CatalogProviderName = z.infer<typeof catalogProviderNameSchema>;

export const providerListModelsInputSchema = z
  .object({ provider: catalogProviderNameSchema.optional() })
  .strict();
export type ProviderListModelsInput = z.infer<
  typeof providerListModelsInputSchema
>;

export const providerListModelsResultSchema = z
  .object({
    models: z
      .array(providerModelOptionSchema)
      .max(PROVIDER_MODEL_CATALOG_MAX)
      .readonly(),
  })
  .strict();

export type ProviderListModelsResult = z.infer<
  typeof providerListModelsResultSchema
>;

// ── OpenAI-compatible model list ───────────────────────────────────────────

/**
 * List the models of the user's own endpoint. `baseUrl` is required for
 * Custom and refused for every fixed preset, as on save. `apiKey` is the key
 * typed in the form and not yet saved; absent, main uses the key stored for
 * THIS preset (a Custom key only at the address it was saved with). The list
 * call is free, but it is still sent at most once.
 */
export const providerListOpenAICompatibleModelsInputSchema = z
  .object({
    preset: openAICompatiblePresetIdSchema,
    baseUrl: openAICompatibleBaseUrlSchema.optional(),
    apiKey: trimmedSecret.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.preset === "custom" && value.baseUrl === undefined) {
      ctx.addIssue({ code: "custom", path: ["baseUrl"], message: "base_url_required" });
    }
    if (value.preset !== "custom" && value.baseUrl !== undefined) {
      ctx.addIssue({ code: "custom", path: ["baseUrl"], message: "base_url_fixed_by_preset" });
    }
  });
export type ProviderListOpenAICompatibleModelsInput = z.infer<
  typeof providerListOpenAICompatibleModelsInputSchema
>;

/**
 * `supported`: the bundled table says the model calls tools. `unknown`: the
 * table does not know the model (every local or Custom model, and a hosted
 * model newer than the table); the form says "tool support unknown". A model
 * the table says CANNOT call tools is never listed.
 */
export const modelToolSupportSchema = z.enum(["supported", "unknown"]);
export type ModelToolSupport = z.infer<typeof modelToolSupportSchema>;

export const openAICompatibleModelOptionSchema = z
  .object({
    modelId: z.string().trim().min(1).max(200),
    /** From the price table; `null` when unknown (the form then asks). */
    contextLength: z.number().int().positive().nullable(),
    maxOutputTokens: z.number().int().positive().nullable(),
    /** USD per one million tokens as exact decimal text; `null` = unpriced. */
    pricingInputPerMillion: z.string().regex(USD_DECIMAL_PATTERN).nullable(),
    pricingOutputPerMillion: z.string().regex(USD_DECIMAL_PATTERN).nullable(),
    toolSupport: modelToolSupportSchema,
  })
  .strict();
export type OpenAICompatibleModelOption = z.infer<typeof openAICompatibleModelOptionSchema>;

export const providerListOpenAICompatibleModelsResultSchema = z
  .object({
    models: z.array(openAICompatibleModelOptionSchema).max(PROVIDER_MODEL_CATALOG_MAX).readonly(),
    /**
     * `endpoint`: the endpoint's own `/models`. `suggested`: it has no model
     * list, so the preset's suggestions are shown and any id may be typed.
     */
    source: z.enum(["endpoint", "suggested"]),
    /** The day the bundled price table was taken (YYYY-MM-DD). */
    priceTableDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })
  .strict();
export type ProviderListOpenAICompatibleModelsResult = z.infer<
  typeof providerListOpenAICompatibleModelsResultSchema
>;
