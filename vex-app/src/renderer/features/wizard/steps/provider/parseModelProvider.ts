/**
 * A direct key's ids carry no vendor prefix (`claude-sonnet-5-5` on an
 * Anthropic key, `gemini-3-pro` on a Gemini key). Their family names the
 * maker, so the mark still shows. Only these well-known families; anything
 * else stays unknown and draws the generic glyph.
 */
const BARE_ID_FAMILIES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^claude-/, "anthropic"],
  [/^(gemini|gemma)-/, "google"],
  [/^(gpt-|chatgpt-|o\d(-|$))/, "openai"],
  [/^grok-/, "x-ai"],
  [/^deepseek-/, "deepseek"],
  [/^(mistral|mixtral|codestral|magistral|ministral|devstral)-/, "mistralai"],
  [/^llama-/, "meta-llama"],
  [/^qwen/, "qwen"],
];

/**
 * Extracts the provider prefix from an OpenRouter-style model id
 * (`<provider>/<model>`), lowercased.
 *
 * A bare id (a direct key's, with no `/`) gets the maker its family names
 * (`BARE_ID_FAMILIES`). `null` when neither is known, the prefix is empty
 * after trim, or the input is empty. The result feeds `ModelBrandIcon`,
 * which looks up a brand SVG from a small hardcoded mapping (no dynamic
 * require, so the bundle stays predictable and CSP-clean).
 *
 * Pure function, kept separate from the React component so it can be
 * unit-tested without rendering.
 */
export function parseModelProvider(modelId: string): string | null {
  if (typeof modelId !== "string") return null;
  const slash = modelId.indexOf("/");
  if (slash < 0) {
    const bare = modelId.trim().toLowerCase();
    return BARE_ID_FAMILIES.find(([family]) => family.test(bare))?.[1] ?? null;
  }
  if (slash === 0) return null;
  const raw = modelId.slice(0, slash).trim();
  if (raw.length === 0) return null;
  return raw.toLowerCase();
}
