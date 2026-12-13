/**
 * How the model picker shortens a huge source, and how it names the makers
 * an OpenRouter key reaches. Pure: rows in, rows or words out.
 *
 * The cut (the owner's design, 2026-12-12): only a source of more than
 * `CUT_ABOVE` rows is shortened; a direct key's dozen models are all shown.
 * A huge source's short list is, at most `SHORT_MAX` rows:
 *   1. its default row, then the picked row when it is another;
 *   2. one top model per major maker, in `TOP_MAKERS` order (Anthropic,
 *      OpenAI, Google, xAI, DeepSeek, Qwen, Meta, Mistral). A maker with no
 *      row that qualifies is skipped. Claude stays in OpenRouter's list even
 *      when a direct Anthropic key is set up: a user may have OpenRouter and
 *      no Anthropic key.
 *
 * A maker's top model is chosen among its rows that qualify (`qualifies`):
 *   - a chat model: the catalogue does not say it writes images or audio
 *     (`textChat` false), and its id names no image, audio, speech,
 *     realtime, embedding, moderation or search model;
 *   - paid: no `:variant` suffix (`:free`, `:thinking`, `:online`...) and an
 *     output price above zero;
 *   - current: no preview, beta, alpha, experimental or `-latest` id, and no
 *     date in it (`-20250514`, `-2025-05-14`, `-0528`, `-2411`).
 * Tools need no check: every catalogue row the picker gets already takes
 * tools (main drops the rest).
 * Among those, ranked by (`compareTop`):
 *   1. the highest version, read from the id (`claude-opus-5-5` is 5.5,
 *      `gpt-6.2-astra` 6.2, `qwen3-235b` 3, `gpt-oss-120b` none);
 *   2. then a flagship name over a light one (`mini`, `flash`, `nano`,
 *      `lite` as a word of the id);
 *   3. then the dearer output price;
 *   4. then the list's own order.
 */

import type { ModelOptionDto } from "@shared/schemas/models.js";

/** A source with more rows than this is shortened; below it, every row shows. */
export const CUT_ABOVE = 30;

/** The most rows a short list holds, the default and the picked one included. */
export const SHORT_MAX = 10;

/** The major makers, in the order their top models join a short list. */
export const TOP_MAKERS = ["anthropic", "openai", "google", "xai", "deepseek", "qwen", "meta", "mistral"] as const;

/** The makers the OpenRouter subline names first, before the rest. */
const NAMED_FIRST = ["openai", "anthropic", "google", "meta"] as const;

const MAKER_NAME: Readonly<Record<string, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  xai: "xAI",
  deepseek: "DeepSeek",
  qwen: "Qwen",
  meta: "Meta",
  mistral: "Mistral",
  moonshotai: "Moonshot AI",
  "z-ai": "Z.ai",
  cohere: "Cohere",
  amazon: "Amazon",
  microsoft: "Microsoft",
  nvidia: "NVIDIA",
  minimax: "MiniMax",
};

/** Catalogue prefixes that name a major maker another way. */
const MAKER_ALIAS: Readonly<Record<string, string>> = {
  "x-ai": "xai",
  "meta-llama": "meta",
  mistralai: "mistral",
  gemini: "google",
};

/** A row's maker: its id's vendor prefix (`meta-llama/...` is `meta`), else its brand. */
export function makerOf(row: Pick<ModelOptionDto, "modelId" | "brand">): string {
  const slash = row.modelId.indexOf("/");
  const raw = (slash > 0 ? row.modelId.slice(0, slash) : row.brand).toLowerCase();
  return MAKER_ALIAS[raw] ?? raw;
}

/** A maker's name as the picker writes it. */
export function makerName(maker: string): string {
  const known = MAKER_NAME[maker];
  if (known !== undefined) return known;
  return maker.length === 0 ? maker : maker.charAt(0).toUpperCase() + maker.slice(1);
}

const NOT_CHAT = /(^|[-._/])(image|images|audio|tts|speech|transcribe|realtime|embed|embedding|moderation|guard|search)([-._]|$)/;
const NOT_CURRENT = /(^|[-._])(preview|beta|alpha|exp|experimental|latest)([-._]|$)/;
// A date in an id: 8 digits, a dashed y-m-d, or a 4-digit segment (0528, 2411).
const DATED = /(\d{8}|\d{4}-\d{2}-\d{2}|(^|-)\d{4}(-|$))/;
const LIGHT = /(^|[-._])(mini|flash|nano|lite)([-._]|$)/;

/** The id without its vendor prefix, lower case. */
function shortId(row: Pick<ModelOptionDto, "modelId">): string {
  const slash = row.modelId.indexOf("/");
  return (slash > 0 ? row.modelId.slice(slash + 1) : row.modelId).toLowerCase();
}

function price(value: string | null): number {
  if (value === null) return 0;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Whether a row may stand as its maker's top model (the rule above). */
export function qualifies(row: ModelOptionDto): boolean {
  const id = shortId(row);
  if (row.textChat === false || NOT_CHAT.test(id)) return false;
  if (id.includes(":") || price(row.pricingOutputPerMillion) <= 0) return false;
  return !NOT_CURRENT.test(id) && !DATED.test(id);
}

/**
 * The version an id names: its first number that is not a size, then up to
 * two one-digit minors joined by `.` or `-` (`5-5`, `4.1`). A number ending
 * in `b`, `k` or `m` is a size (`gpt-oss-120b` names no version), and a
 * longer number after a dash is one too (`qwen3-235b` is 3).
 */
export function versionOf(row: Pick<ModelOptionDto, "modelId">): readonly number[] {
  const match = /(\d+)(?![\dbkm])(?:[.-](\d)(?![\dbkm]))?(?:[.-](\d)(?![\dbkm]))?/.exec(shortId(row));
  if (match === null) return [];
  return match.slice(1).flatMap((part) => (part === undefined ? [] : [Number.parseInt(part, 10)]));
}

function compareVersions(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Negative when `a` is the better top model (sorts first). */
export function compareTop(a: ModelOptionDto, b: ModelOptionDto): number {
  const version = compareVersions(versionOf(b), versionOf(a));
  if (version !== 0) return version;
  const light = Number(LIGHT.test(shortId(a))) - Number(LIGHT.test(shortId(b)));
  if (light !== 0) return light;
  return price(b.pricingOutputPerMillion) - price(a.pricingOutputPerMillion);
}

/** Each major maker's top model in `rows`, keyed by maker. */
export function topModels(rows: readonly ModelOptionDto[]): ReadonlyMap<string, ModelOptionDto> {
  const top = new Map<string, ModelOptionDto>();
  for (const row of rows) {
    if (!qualifies(row)) continue;
    const maker = makerOf(row);
    const held = top.get(maker);
    // Strictly better only: a tie keeps the list's own order.
    if (held === undefined || compareTop(row, held) < 0) top.set(maker, row);
  }
  return top;
}

/** The default row first, then the rest in the list's own order. */
export function defaultFirst(rows: readonly ModelOptionDto[]): readonly ModelOptionDto[] {
  return [...rows.filter((row) => row.isDefault), ...rows.filter((row) => !row.isDefault)];
}

/**
 * What a source shows before Show all: every row, default first, unless it
 * holds more than `CUT_ABOVE`; then the curated short list above.
 */
export function shortList(rows: readonly ModelOptionDto[], picked: (row: ModelOptionDto) => boolean): readonly ModelOptionDto[] {
  if (rows.length <= CUT_ABOVE) return defaultFirst(rows);
  const kept: ModelOptionDto[] = [];
  const add = (row: ModelOptionDto | undefined): void => {
    if (row !== undefined && !kept.includes(row) && kept.length < SHORT_MAX) kept.push(row);
  };
  add(rows.find((row) => row.isDefault));
  add(rows.find((row) => picked(row)));
  const top = topModels(rows);
  for (const maker of TOP_MAKERS) add(top.get(maker));
  return kept;
}

/** Whether a source of `count` rows is shortened. */
export function isCut(count: number): boolean {
  return count > CUT_ABOVE;
}

/**
 * The OpenRouter key's subline: "Includes OpenAI, Google, Meta, Qwen and
 * more", the makers its list holds, at most four, OpenAI, Anthropic, Google
 * and Meta first, then the other major makers in `TOP_MAKERS` order, then the
 * rest as the list first shows them. "and more" only when more are left out.
 * Without a list, "Every maker's models".
 */
export function makersLine(rows: readonly ModelOptionDto[] | null): string {
  if (rows === null || rows.length === 0) return "Every maker's models";
  const seen: string[] = [];
  for (const row of rows) {
    const maker = makerOf(row);
    if (!seen.includes(maker)) seen.push(maker);
  }
  const order = [...NAMED_FIRST, ...TOP_MAKERS.filter((maker) => !(NAMED_FIRST as readonly string[]).includes(maker))];
  const ranked = [
    ...order.filter((maker) => seen.includes(maker)),
    ...seen.filter((maker) => !(order as readonly string[]).includes(maker)),
  ];
  const named = ranked.slice(0, 4).map(makerName);
  if (ranked.length > 4) return `Includes ${named.join(", ")} and more`;
  if (named.length === 1) return `Includes ${named[0] ?? ""}`;
  return `Includes ${named.slice(0, -1).join(", ")} and ${named[named.length - 1] ?? ""}`;
}
