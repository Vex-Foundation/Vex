/**
 * The model cell's glyph and key frame (docs/design/H3-DESKTOP.md section
 * 1.8: the composer row's first cell, "the model's glyph: the model choice").
 *
 * The keys draw the model MAKER's mark there (`ModelMakerGlyph`: Claude's
 * for `anthropic/…`, OpenAI's for `openai/…`), as H3 and VEX Cloud's key do;
 * a maker this build has no mark for draws the generic model glyph. Who
 * SERVES the model (Vex Inference, OpenRouter, the user's own key) is said
 * in words by the key's accessible name and shown in the panel's head.
 * `ComposerModelGlyph` is the serving provider's mark, for a row that names
 * a provider rather than a model (the panel's Vex Inference fallback row).
 * Decoration either way.
 *
 * Both keys that can sit in the cell share its frame: the model menu in an
 * agent session (`ComposerModelMenu`) and the display-only key that opens
 * Settings elsewhere (`ComposerSeats`). The frame is the cell
 * (`.vex-composer-model`, console.css); focus is the 2px ink ring inside it
 * (section 2.4).
 */

import type { JSX } from "react";
import type { ProviderName } from "@shared/schemas/provider.js";
import { ProviderMark } from "../../../components/common/ProviderMark.js";
import { LineIcon } from "../../../components/icons/line/index.js";
import { ModelBrandIcon } from "../../wizard/steps/provider/ModelBrandIcon.js";

/** The glyph's box in the 75 x 72 cell. */
export const MODEL_GLYPH_PX = 20;

/** The model cell's key frame: the cell itself, the ring inside it. */
export const MODEL_CELL_KEY_CLASS =
  "vex-composer-model transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus";

export function ComposerModelGlyph({
  provider,
}: {
  readonly provider: ProviderName | null;
}): JSX.Element {
  return provider === null ? (
    <LineIcon name="model" size={MODEL_GLYPH_PX} />
  ) : (
    <ProviderMark provider={provider} size={MODEL_GLYPH_PX} />
  );
}

/** The model maker's mark, from the id's vendor prefix (decoration). */
export function ModelMakerGlyph({ modelId }: { readonly modelId: string }): JSX.Element {
  return <ModelBrandIcon modelId={modelId} size={MODEL_GLYPH_PX} />;
}

/** The id the key shows: without its maker prefix, which the mark names. */
export function shortModelId(modelId: string): string {
  const slash = modelId.indexOf("/");
  return slash > 0 ? modelId.slice(slash + 1) : modelId;
}
