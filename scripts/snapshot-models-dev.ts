/**
 * Generate the bundled models.dev snapshot the OpenAI-compatible provider
 * reads context windows, prices and tool support from.
 *
 *   pnpm snapshot:models-dev            # fetch https://models.dev/api.json
 *   pnpm snapshot:models-dev <file>     # or read a saved copy
 *
 * The source is third-party data, so it is treated as untrusted: only the
 * vendors Desktop has presets for are kept, only chat models (text out), and
 * only ids and numbers (plus two flags, and the first long-context price
 * tier where a vendor charges more above a prompt size). An id must match a conservative
 * pattern and every number must be finite and in range, or the model is
 * skipped. Nothing else from the source (names, descriptions, URLs) reaches
 * the generated file. The output carries the date it was taken.
 *
 * Refreshing at runtime is an owner decision; this script runs only by hand.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_URL = "https://models.dev/api.json";
const OUT_FILE = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../src/vex-agent/inference/model-data/models-dev-snapshot.generated.ts",
);

/**
 * models.dev vendor id for each hosted provider: the OpenAI-compatible
 * presets, plus the two direct adapters (Anthropic, and Google for Gemini).
 * Local presets have no table.
 */
const VENDORS = ["openai", "deepseek", "groq", "mistral", "xai", "anthropic", "google"] as const;

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const MAX_TOKENS = 100_000_000;
const MAX_PRICE_PER_M = 10_000;

interface SnapshotModel {
  readonly contextWindow: number | null;
  readonly maxOutputTokens: number | null;
  readonly inputPerM: number | null;
  readonly outputPerM: number | null;
  readonly cacheReadPerM: number | null;
  readonly cacheWritePerM: number | null;
  readonly supportsTools: boolean | null;
  readonly supportsReasoning: boolean | null;
  readonly longContext?: LongContextTier;
}

/** Prices above a prompt size (Gemini Pro above 200K, Claude Haiku 5.5 above 100K). */
interface LongContextTier {
  readonly abovePromptTokens: number;
  readonly inputPerM: number;
  readonly outputPerM: number;
  readonly cacheReadPerM: number | null;
  readonly cacheWritePerM: number | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function bounded(value: unknown, max: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max ? value : null;
}

function flag(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function isChatModel(model: Record<string, unknown>): boolean {
  const modalities = isRecord(model.modalities) ? model.modalities : {};
  const output = Array.isArray(modalities.output) ? modalities.output : [];
  const type = model.type;
  return output.includes("text") && (type === undefined || type === "chat" || type === "text");
}

/** The lowest context tier the source lists, when it is complete enough to price. */
function longContextOf(cost: Record<string, unknown>): LongContextTier | null {
  const tiers = Array.isArray(cost.tiers) ? cost.tiers : [];
  let best: LongContextTier | null = null;
  for (const entry of tiers) {
    if (!isRecord(entry) || !isRecord(entry.tier) || entry.tier.type !== "context") continue;
    const above = bounded(entry.tier.size, MAX_TOKENS);
    const input = bounded(entry.input, MAX_PRICE_PER_M);
    const output = bounded(entry.output, MAX_PRICE_PER_M);
    if (above === null || above === 0 || input === null || output === null) continue;
    if (best !== null && best.abovePromptTokens <= above) continue;
    best = {
      abovePromptTokens: above,
      inputPerM: input,
      outputPerM: output,
      cacheReadPerM: bounded(entry.cache_read, MAX_PRICE_PER_M),
      cacheWritePerM: bounded(entry.cache_write, MAX_PRICE_PER_M),
    };
  }
  return best;
}

function modelOf(raw: Record<string, unknown>): SnapshotModel {
  const limit = isRecord(raw.limit) ? raw.limit : {};
  const cost = isRecord(raw.cost) ? raw.cost : {};
  const longContext = longContextOf(cost);
  return {
    contextWindow: bounded(limit.context, MAX_TOKENS),
    maxOutputTokens: bounded(limit.output, MAX_TOKENS),
    inputPerM: bounded(cost.input, MAX_PRICE_PER_M),
    outputPerM: bounded(cost.output, MAX_PRICE_PER_M),
    cacheReadPerM: bounded(cost.cache_read, MAX_PRICE_PER_M),
    cacheWritePerM: bounded(cost.cache_write, MAX_PRICE_PER_M),
    supportsTools: flag(raw.tool_call),
    supportsReasoning: flag(raw.reasoning),
    ...(longContext !== null && { longContext }),
  };
}

async function loadSource(path: string | undefined): Promise<unknown> {
  if (path !== undefined) return JSON.parse(readFileSync(path, "utf8"));
  const res = await fetch(SOURCE_URL, { redirect: "error", signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`models.dev answered ${res.status}`);
  return res.json();
}

async function main(): Promise<void> {
  const source = await loadSource(process.argv[2]);
  if (!isRecord(source)) throw new Error("models.dev data is not an object");

  const vendors: Record<string, Record<string, SnapshotModel>> = {};
  let kept = 0;
  for (const vendor of VENDORS) {
    const entry = source[vendor];
    const models = isRecord(entry) && isRecord(entry.models) ? entry.models : {};
    const out: Record<string, SnapshotModel> = {};
    for (const id of Object.keys(models).sort()) {
      const raw = models[id];
      if (!ID_PATTERN.test(id) || !isRecord(raw) || !isChatModel(raw)) continue;
      out[id] = modelOf(raw);
      kept += 1;
    }
    vendors[vendor] = out;
  }

  const takenOn = new Date().toISOString().slice(0, 10);
  const body = [
    "// GENERATED by scripts/snapshot-models-dev.ts from https://models.dev/api.json.",
    "// Do not edit by hand: re-run `pnpm snapshot:models-dev`.",
    "// Ids, numbers and two flags only. Prices are USD per million tokens.",
    "",
    'import type { ModelsDevSnapshot } from "./lookup.js";',
    "",
    `export const MODELS_DEV_SNAPSHOT: ModelsDevSnapshot = ${JSON.stringify({ takenOn, vendors }, null, 2)};`,
    "",
  ].join("\n");
  writeFileSync(OUT_FILE, body);
  process.stdout.write(`models.dev snapshot ${takenOn}: ${kept} models\n`);
}

await main();
