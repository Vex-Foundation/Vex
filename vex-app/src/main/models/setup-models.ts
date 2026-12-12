/**
 * The picker's NOT SET UP rows (H3-DESKTOP.md section 1.8): for each hosted
 * provider Add key offers, a short list of what a key there would run, read
 * from the bundled models.dev snapshot (`model-data/`), so no call leaves the
 * machine. The rows are shown greyed and are never pickable: a pick is only
 * ever made from a source that can run now.
 *
 * THE PROVIDERS are the ones Add key offers that run in the cloud at a fixed
 * address: OpenRouter, Anthropic, Google Gemini, OpenAI, DeepSeek, Groq,
 * Mistral and xAI. Ollama, LM Studio and Custom have no table and no fixed
 * address, so the picker has nothing true to show for them. OpenRouter has no
 * table in the snapshot either: its list is empty, and the picker shows its
 * head and Add key alone.
 *
 * THE RULE, per provider, at most `SETUP_MODELS_PER_PROVIDER`:
 *   1. only a model the table knows can run a chat: it calls tools, its
 *      window is known, and both prices are known and not both zero;
 *   2. no alias or pinned build: an id ending in `-latest`, a dated id
 *      (`-2512`, `-0309-`, `-2024-08-06`, `-20251001`), a preview or
 *      experiment, and special builds (healthcare, guard, custom tools, deep
 *      research, multi-agent) are left out, so a model is not listed twice;
 *   3. newest first by the version in its id (`gpt-6.2-astra` 6.2 before
 *      `gpt-6.1-sol` 6.1, `claude-opus-5-5` 5.5 before `claude-fable-5-2`
 *      5.2; a size such as `70b` is not a version), then the dearer output
 *      price first (a generation's flagship leads it), then the id.
 * The snapshot has no release dates, so the version in the id is the
 * newest-first key the table can give.
 */

import { usdDecimalFromNumber } from "@shared/usd-per-million.js";
import type { ModelOptionDto } from "@shared/schemas/models.js";
import { SETUP_MODELS_PER_PROVIDER, type ModelsSetupListResult } from "@shared/schemas/models.js";
import { HOSTED_KEY_PROVIDERS, type OwnKeyProviderId } from "@shared/schemas/own-model-keys.js";
import { knownModelIds, lookupModel, type KnownModel } from "@vex-agent/inference/model-data/lookup.js";
import { backendOfOwnKey } from "@vex-agent/inference/own-keys.js";

export { HOSTED_KEY_PROVIDERS };

/** An alias, a dated or preview build, or a special-purpose build. */
const NOT_LISTED =
  /-latest$|preview|(^|-)exp(-|$)|healthcare|customtools|deep-research|guard|multi-agent|(^|-)\d{4}(-\d{2}-\d{2})?(-|$)|-\d{8}$/;

/** The numbers of an id's version, a size such as `70b` or `a4b` left out. */
export function versionOf(modelId: string): readonly number[] {
  const parts: number[] = [];
  for (const match of modelId.matchAll(/\d+/g)) {
    const after = modelId[match.index + match[0].length];
    if (after !== undefined && /[A-Za-z]/.test(after)) continue;
    parts.push(Number(match[0]));
  }
  return parts;
}

/** Newer first: `[6, 2]` before `[6, 1]` before `[6]`. */
function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const left = a[i];
    const right = b[i];
    if (left === right) continue;
    if (left === undefined) return 1;
    if (right === undefined) return -1;
    return right - left;
  }
  return 0;
}

interface Candidate {
  readonly modelId: string;
  readonly known: KnownModel;
  readonly version: readonly number[];
}

function runnable(known: KnownModel | null): known is KnownModel & { readonly price: NonNullable<KnownModel["price"]> } {
  return (
    known !== null &&
    known.supportsTools === true &&
    known.contextWindow !== null &&
    known.price !== null &&
    (known.price.inputPerM > 0 || known.price.outputPerM > 0)
  );
}

/** One provider's short list, newest first. */
export function setupModelsFor(provider: OwnKeyProviderId): readonly ModelOptionDto[] {
  const candidates: Candidate[] = [];
  for (const modelId of knownModelIds(provider)) {
    if (NOT_LISTED.test(modelId)) continue;
    const known = lookupModel(provider, modelId);
    if (!runnable(known)) continue;
    candidates.push({ modelId, known, version: versionOf(modelId) });
  }
  candidates.sort(
    (a, b) =>
      compareVersions(a.version, b.version) ||
      (b.known.price?.outputPerM ?? 0) - (a.known.price?.outputPerM ?? 0) ||
      a.modelId.localeCompare(b.modelId),
  );
  const backend = backendOfOwnKey(provider);
  return candidates.slice(0, SETUP_MODELS_PER_PROVIDER).map(({ modelId, known }) => ({
    providerId: backend,
    modelId,
    displayName: modelId,
    brand: provider,
    contextLength: known.contextWindow,
    pricingInputPerMillion: known.price === null ? null : usdDecimalFromNumber(known.price.inputPerM),
    pricingOutputPerMillion: known.price === null ? null : usdDecimalFromNumber(known.price.outputPerM),
    reasoning: null,
    isDefault: false,
  }));
}

/** Every hosted provider's short list, in Add key's order. */
export function setupModels(): ModelsSetupListResult {
  return { providers: HOSTED_KEY_PROVIDERS.map((provider) => ({ provider, models: [...setupModelsFor(provider)] })) };
}
