/**
 * OpenAI-compatible presets: the providers Desktop offers on the one
 * Chat Completions adapter, and the quirks each one needs on the wire.
 *
 * A preset is data, not code. It carries:
 *   - the base URL (`null` only for Custom, where the user supplies it and
 *     `base-url.ts` checks it);
 *   - whether a model key is required, optional or never sent;
 *   - how the endpoint spells the output-token cap (`max_tokens` or
 *     `max_completion_tokens`);
 *   - which structured-output form it accepts (`json_schema`, or only
 *     `json_object`);
 *   - whether a streamed request asks for a final usage chunk
 *     (`stream_options.include_usage`): without it most endpoints send no
 *     token counts on a stream, but a strict server rejects the field;
 *   - any extra body fields it needs on every request;
 *   - a few suggested models, shown before the endpoint's own `/models` list
 *     loads. Suggestions only: the user's pick is what runs.
 *
 * Every preset base URL is https, except the two local servers, which are
 * plain http on `localhost` exactly as the custom address rule allows.
 */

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

export type OpenAICompatiblePresetId = (typeof OPENAI_COMPATIBLE_PRESET_IDS)[number];

/** Whether a model key is needed: always, or only if the endpoint asks for one. */
export type KeyRequirement = "required" | "optional";

/** The request field an endpoint reads the output-token cap from. */
export type MaxTokensField = "max_tokens" | "max_completion_tokens";

/** The structured-output form an endpoint accepts in `response_format`. */
export type StructuredOutputMode = "json_schema" | "json_object";

export interface OpenAICompatiblePreset {
  readonly id: OpenAICompatiblePresetId;
  /** Shown in setup, Settings and errors ("Check your Groq key"). */
  readonly displayName: string;
  /** Base URL the transport appends `/chat/completions` and `/models` to. */
  readonly baseUrl: string | null;
  readonly keyRequirement: KeyRequirement;
  readonly maxTokensField: MaxTokensField;
  readonly structuredOutput: StructuredOutputMode;
  /** Send `stream_options: { include_usage: true }` on a streamed request. */
  readonly streamIncludeUsage: boolean;
  /** Fields added to every request body; never overrides a field we set. */
  readonly extraBody: Readonly<Record<string, unknown>>;
  /** Runs on this machine: tool support is often weak, and nothing is billed. */
  readonly local: boolean;
  readonly suggestedModels: readonly string[];
}

const PRESETS: Readonly<Record<OpenAICompatiblePresetId, OpenAICompatiblePreset>> = {
  openai: {
    id: "openai",
    displayName: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    keyRequirement: "required",
    // Reasoning models reject `max_tokens`; every current model accepts this.
    maxTokensField: "max_completion_tokens",
    structuredOutput: "json_schema",
    streamIncludeUsage: true,
    extraBody: {},
    local: false,
    suggestedModels: ["gpt-5", "gpt-5-mini", "gpt-4.1"],
  },
  deepseek: {
    id: "deepseek",
    displayName: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    keyRequirement: "required",
    maxTokensField: "max_tokens",
    // DeepSeek's JSON mode is `json_object` only.
    structuredOutput: "json_object",
    streamIncludeUsage: true,
    extraBody: {},
    local: false,
    suggestedModels: ["deepseek-v4-flash", "deepseek-v4-pro"],
  },
  groq: {
    id: "groq",
    displayName: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    keyRequirement: "required",
    maxTokensField: "max_completion_tokens",
    // `json_schema` is limited to a few Groq models; `json_object` works on all.
    structuredOutput: "json_object",
    streamIncludeUsage: true,
    extraBody: {},
    local: false,
    suggestedModels: ["openai/gpt-oss-120b", "llama-3.3-70b-versatile"],
  },
  mistral: {
    id: "mistral",
    displayName: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    keyRequirement: "required",
    maxTokensField: "max_tokens",
    structuredOutput: "json_schema",
    // Mistral sends usage on its last chunk and rejects unknown fields.
    streamIncludeUsage: false,
    extraBody: {},
    local: false,
    suggestedModels: ["mistral-large-latest", "mistral-medium-latest"],
  },
  xai: {
    id: "xai",
    displayName: "xAI",
    baseUrl: "https://api.x.ai/v1",
    keyRequirement: "required",
    maxTokensField: "max_tokens",
    structuredOutput: "json_schema",
    streamIncludeUsage: true,
    extraBody: {},
    local: false,
    suggestedModels: ["grok-4.7", "grok-4.6"],
  },
  ollama: {
    id: "ollama",
    displayName: "Ollama",
    baseUrl: "http://localhost:11434/v1",
    keyRequirement: "optional",
    maxTokensField: "max_tokens",
    structuredOutput: "json_object",
    streamIncludeUsage: true,
    extraBody: {},
    local: true,
    suggestedModels: ["qwen3:8b", "llama3.1:8b"],
  },
  lmstudio: {
    id: "lmstudio",
    displayName: "LM Studio",
    baseUrl: "http://localhost:1234/v1",
    keyRequirement: "optional",
    maxTokensField: "max_tokens",
    structuredOutput: "json_schema",
    // Not every local or unknown server accepts `stream_options`.
    streamIncludeUsage: false,
    extraBody: {},
    local: true,
    suggestedModels: [],
  },
  custom: {
    id: "custom",
    displayName: "Custom endpoint",
    baseUrl: null,
    keyRequirement: "optional",
    // The widest-accepted spellings: an unknown server most likely reads these.
    maxTokensField: "max_tokens",
    structuredOutput: "json_object",
    // Not every local or unknown server accepts `stream_options`.
    streamIncludeUsage: false,
    extraBody: {},
    local: false,
    suggestedModels: [],
  },
};

export function isOpenAICompatiblePresetId(value: unknown): value is OpenAICompatiblePresetId {
  return (
    typeof value === "string" &&
    (OPENAI_COMPATIBLE_PRESET_IDS as readonly string[]).includes(value)
  );
}

export function getOpenAICompatiblePreset(id: OpenAICompatiblePresetId): OpenAICompatiblePreset {
  return PRESETS[id];
}

/** Every preset, in the order setup offers them. */
export function listOpenAICompatiblePresets(): readonly OpenAICompatiblePreset[] {
  return OPENAI_COMPATIBLE_PRESET_IDS.map((id) => PRESETS[id]);
}
