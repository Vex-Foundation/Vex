/**
 * Models schemas — the model list a session can pick from (F06).
 *
 * `vex:models:listAvailable` returns the ACTIVE inference backend's
 * tool-capable catalogue (the OpenRouter public catalogue in
 * bring-your-own-key mode, the Vex Inference allowlist in Vex Cloud mode),
 * with each model's window, exact prices and reasoning capability, and the
 * configured default (`AGENT_MODEL`) marked `isDefault` and listed FIRST.
 * A session may run any row; the default stays the model for new sessions
 * and for background work.
 *
 * When the catalogue cannot be read the list degrades to the single default
 * option (`source: "global_default"`), exactly as before the picker. When
 * `AGENT_PROVIDER` / `AGENT_MODEL` are absent the read-only handler resolves
 * to `models: []` with `source: "unconfigured"`; it never errors. The UI
 * surfaces "Model not configured" instead of an error toast.
 */

import { z } from "zod";
import { reasoningCapabilitySchema } from "./reasoning.js";
import { providerNameSchema } from "./provider.js";
import { USD_DECIMAL_PATTERN } from "../usd-per-million.js";
import { modelSourceSchema, type ModelSource } from "./model-source.js";
import { ownKeyProviderIdSchema } from "./own-model-keys.js";

/**
 * A catalogue model id as a pick may carry it: the shape the catalogues
 * publish (`vendor/model`, an optional `:variant`), 1 to 200 characters.
 */
export const modelIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/);

/**
 * A mission contract's model (F06): the inference backend and the catalogue
 * id, nothing more. A mission never names a key: it runs on whatever key the
 * account runs on at its start and never moves (`engine/mission/model.ts`),
 * so this shape is strict and refuses a `source`.
 */
export const missionModelPickSchema = z
  .object({
    provider: providerNameSchema,
    modelId: modelIdSchema,
  })
  .strict();
export type MissionModelPick = z.infer<typeof missionModelPickSchema>;

export { modelSourceKeyIdSchema, modelSourceSchema, type ModelSource } from "./model-source.js";

/**
 * A chat session's model pick (F06): the inference backend it is made under,
 * the catalogue id and, optionally, the source it runs on. A pick written
 * before sources existed has none and still parses: it means the default.
 * With a source, `provider` is that source's backend (an own key's
 * `openrouter` or `openai-compatible`, or `vexcloud`). Main checks the pick
 * against that source's own list before the engine sees it.
 */
export const sessionModelPickSchema = missionModelPickSchema
  .extend({ source: modelSourceSchema.optional() })
  .strict();
export type SessionModelPick = z.infer<typeof sessionModelPickSchema>;

/** Whether two sources are the same (both absent counts as the same). */
export function sameModelSource(a: ModelSource | undefined | null, b: ModelSource | undefined | null): boolean {
  if (a == null || b == null) return a == null && b == null;
  if (a.kind === "vex" || b.kind === "vex") return a.kind === b.kind;
  return a.keyId === b.keyId;
}

export const modelOptionDtoSchema = z
  .object({
    /** The inference backend serving the model (`openrouter` / `vexcloud`). */
    providerId: z.string().min(1).max(64),
    modelId: z.string().min(1).max(200),
    displayName: z.string().min(1).max(200),
    /**
     * Renderer-side brand identifier used by `ModelBrandIcon` /
     * `parseModelProvider`: the catalogue's vendor prefix (`anthropic`,
     * `openai`), or the backend for the single-option fallback.
     */
    brand: z.string().min(1).max(64),
    /** Context length in tokens, from the catalogue row. `null` when unreported. */
    contextLength: z.number().int().positive().nullable(),
    /**
     * USD per 1M input tokens as exact decimal text, never a float (for Vex
     * Inference it is the price charged, margin included). `null` when the
     * catalogue states none.
     */
    pricingInputPerMillion: z.string().regex(USD_DECIMAL_PATTERN).nullable(),
    pricingOutputPerMillion: z.string().regex(USD_DECIMAL_PATTERN).nullable(),
    /**
     * Per-model reasoning capability (S6), REQUIRED nullable — the SAME
     * D4-set-normalized shape as `SessionModelDto.reasoning`
     * (`shared/schemas/reasoning.ts`), resolved in main
     * (`main/ipc/models.ts`) via the SAME neutral resolver
     * `sessions.getModel` uses (`main/ipc/reasoning-capability-resolver.ts`)
     * — one resolver, two channels, never a second fallback chain. `null`
     * means "no selector" (non-reasoning model, unconfigured, or capability
     * data unavailable).
     */
    reasoning: reasoningCapabilitySchema.nullable(),
    /** The configured default (`AGENT_MODEL`): new sessions and background work run on it. */
    isDefault: z.boolean(),
  })
  .strict();
export type ModelOptionDto = z.infer<typeof modelOptionDtoSchema>;

/**
 * Without a `source`, the list of what chats run on now (the active
 * backend, its default first). With one, that source's own list, for the
 * picker's source switch: a key's catalogue (OpenRouter's, or its endpoint's
 * `/models`) with the key's own model first, or Vex Inference's.
 */
export const modelsListAvailableInputSchema = z
  .object({ source: modelSourceSchema.optional() })
  .strict();
export type ModelsListAvailableInput = z.infer<
  typeof modelsListAvailableInputSchema
>;

/**
 * `source` tells the renderer where the list came from: `"catalog"` (the
 * active backend's catalogue, default first), `"global_default"` (the
 * catalogue was unreadable; the single env-derived option) or
 * `"unconfigured"` (empty list).
 */
export const modelsListSourceSchema = z.enum([
  "catalog",
  "global_default",
  "unconfigured",
]);
export type ModelsListSource = z.infer<typeof modelsListSourceSchema>;

export const modelsListAvailableResultSchema = z
  .object({
    source: modelsListSourceSchema,
    models: z.array(modelOptionDtoSchema),
    fetchedAt: z.string().datetime({ offset: true }).nullable(),
  })
  .strict();
export type ModelsListAvailableResult = z.infer<
  typeof modelsListAvailableResultSchema
>;

/** At most this many NOT SET UP rows per provider in the picker. */
export const SETUP_MODELS_PER_PROVIDER = 5;

/**
 * The picker's NOT SET UP rows (`main/models/setup-models.ts`): for each
 * hosted provider Add key offers, a short list of its models from the
 * bundled models.dev snapshot, newest first. Read without a network call;
 * shown greyed, never pickable.
 */
export const modelsSetupListInputSchema = z.object({}).strict();
export type ModelsSetupListInput = z.infer<typeof modelsSetupListInputSchema>;

export const modelsSetupListResultSchema = z
  .object({
    providers: z
      .array(
        z
          .object({
            provider: ownKeyProviderIdSchema,
            models: z.array(modelOptionDtoSchema).max(SETUP_MODELS_PER_PROVIDER),
          })
          .strict(),
      )
      .max(16),
  })
  .strict();
export type ModelsSetupListResult = z.infer<typeof modelsSetupListResultSchema>;
