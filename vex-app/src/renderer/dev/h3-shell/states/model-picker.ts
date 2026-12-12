/**
 * STATES: THE COMPOSER'S MODEL PICKER (H3-DESKTOP.md section 1.8), on the
 * two-day chat with a catalogue of several makers:
 *
 *   - `picker-closed`: the edged key, the model id in mono and the chevron;
 *   - `picker-open`: the panel on Vex Inference, the session's model
 *     checked, its levels with the default chosen and PRICES AND LEVELS;
 *   - `picker-levels`: the panel on a model that offers LOW to MAX, XHIGH
 *     chosen, its default HIGH tagged;
 *   - `picker-keys`: ONE LIST on the default own key (OpenRouter): its rows
 *     first, the default leading, then the OpenAI key's models under its
 *     head, then Vex Inference (Fallback on), then the lines to check or add
 *     (under the fold of the list);
 *   - `picker-own-provider`: the panel on a default own key from an
 *     OpenAI-compatible provider (Groq), its endpoint's models listed and
 *     pickable, the key named "on Groq";
 *   - `picker-unset`: the same list scrolled to its lines, one muted line
 *     each: NEEDS A CHECK, the Groq key whose check failed (Check), then ADD
 *     A DIRECT KEY, every hosted provider with no key (Connect);
 *   - `picker-chosen-key`: a chat on the OpenAI key, not the default: the
 *     head names it, its own models listed, the default key standing in
 *     first when it fails;
 *   - `picker-stale-key`: a chat whose saved key (Groq) failed its check:
 *     it runs on the default, and the panel says so;
 *   - `picker-anthropic`: the panel on a default Anthropic key, Claude's own
 *     model list with the price table's prices, each model's own levels (Off
 *     only where the model can switch thinking off), and one model the table
 *     does not price showing its cost as unknown;
 *   - `picker-claude-key`: the OpenRouter default with a direct Anthropic
 *     key saved: Claude's own models under "Your Anthropic key", pickable in
 *     one step, and Anthropic gone from ADD A DIRECT KEY;
 *   - `picker-welcome`: the welcome with the panel open: it picks like a
 *     chat, the pick riding the new chat's first turn;
 *   - `picker-signed-out`: Vex Inference without a sign-in, first in ADD A
 *     DIRECT KEY with Connect;
 *   - `picker-owner`: the owner's own setup (2026-12-12): an OpenRouter
 *     default key with a catalogue of 160 rows, an Anthropic key of 13
 *     models, the chat on its claude-opus-5-5, Vex Inference signed out. The
 *     chat's source first, every row of it, its row checked, no maker heads;
 *     then the OpenRouter default's curated short list and "Show all", then
 *     ADD A DIRECT KEY's lines;
 *   - `picker-owner-scrolled`: the same, scrolled to OpenRouter's head, its
 *     makers line, its top models, Show all and the lines below;
 *   - `picker-owner-midscroll`: the same, scrolled mid-group: the list's top
 *     edge cuts a Claude row, and no head stands over any row.
 *
 * Every row shows its model's default level in REASONING, as Cloud's does;
 * a model without levels (Claude Haiku, Grok here) shows none.
 *
 * Fake data only: key tails, never a key.
 */

import type { ModelOptionDto, ModelsListAvailableResult } from "@shared/schemas/models.js";
import type { OwnKeysState } from "@shared/schemas/own-model-keys.js";
import type { ReasoningCapability, ReasoningEffort } from "@shared/schemas/reasoning.js";
import { mergeAnswers, ok, type BridgeAnswers } from "../bridge.js";
import { isoAt, MINUTE } from "../clock.js";
import { baseAnswers, ENV } from "../fixtures/base.js";
import { CHATS, chatById, FUNDING_CHAT } from "../fixtures/sessions.js";
import { twoDayChatAnswers } from "../fixtures/two-day-chat.js";
import type { HarnessState } from "./types.js";

const LEVELS: ReasoningCapability = {
  supportedEfforts: ["low", "medium", "high", "xhigh", "max"],
  defaultEffort: "high",
  defaultEnabled: true,
  mandatory: true,
};

function row(
  providerId: string,
  modelId: string,
  input: string,
  output: string,
  over: Partial<ModelOptionDto> = {},
): ModelOptionDto {
  return {
    providerId,
    modelId,
    displayName: modelId,
    brand: modelId.slice(0, modelId.indexOf("/")),
    contextLength: 200_000,
    pricingInputPerMillion: input,
    pricingOutputPerMillion: output,
    reasoning: null,
    isDefault: false,
    ...over,
  };
}

function capability(
  supportedEfforts: ReasoningCapability["supportedEfforts"],
  defaultEffort: ReasoningEffort,
): ReasoningCapability {
  return { supportedEfforts, defaultEffort, defaultEnabled: true, mandatory: true };
}

/** Each model's own levels, as the catalogue's capability map gives them. */
const CATALOGUE_LEVELS: Readonly<Record<string, ReasoningCapability>> = {
  "deepseek/deepseek-v4-flash": capability(["none", "high"], "high"),
  "anthropic/claude-sonnet-5": capability(["low", "medium", "high"], "medium"),
  "openai/gpt-5.2": capability(["minimal", "low", "medium", "high", "xhigh"], "medium"),
  "openai/gpt-5.2-mini": capability(["low", "medium", "high"], "low"),
  "google/gemini-3-pro": capability(["low", "high"], "high"),
};

function catalogue(providerId: string, levelsOn: string, short: boolean): ModelsListAvailableResult {
  const levels = (modelId: string): ReasoningCapability | null =>
    modelId === levelsOn ? LEVELS : (CATALOGUE_LEVELS[modelId] ?? null);
  const models = [
    row(providerId, "deepseek/deepseek-v4-flash", "0.3", "1.2", {
      isDefault: true,
      contextLength: 128_000,
      reasoning: levels("deepseek/deepseek-v4-flash"),
    }),
    row(providerId, "anthropic/claude-sonnet-5", "3", "15", { reasoning: levels("anthropic/claude-sonnet-5") }),
    row(providerId, "anthropic/claude-haiku-5", "0.8", "4", { reasoning: levels("anthropic/claude-haiku-5") }),
    row(providerId, "openai/gpt-5.2", "1.75", "14", { contextLength: 400_000, reasoning: levels("openai/gpt-5.2") }),
    row(providerId, "openai/gpt-5.2-mini", "0.25", "2", { reasoning: levels("openai/gpt-5.2-mini") }),
    row(providerId, "google/gemini-3-pro", "1.25", "10", { contextLength: 1_000_000, reasoning: levels("google/gemini-3-pro") }),
    row(providerId, "x-ai/grok-5", "3", "15", { reasoning: levels("x-ai/grok-5") }),
  ];
  // A short list leaves room for what follows it in view.
  return { source: "catalog", models: short ? models.slice(0, 4) : models, fetchedAt: isoAt(-5 * MINUTE) };
}

const NOW = isoAt(-MINUTE);

const OWN_KEYS: OwnKeysState = {
  keys: [
    {
      id: "k_fixture_1",
      provider: "openrouter",
      model: "anthropic/claude-sonnet-5",
      keyTail: "_QAA",
      host: null,
      status: "verified",
      failureCode: null,
      checkedAt: NOW,
      isDefault: true,
    },
    {
      id: "k_fixture_2",
      provider: "openai",
      model: "gpt-5.2",
      keyTail: "8F2C",
      host: null,
      status: "verified",
      failureCode: null,
      checkedAt: NOW,
      isDefault: false,
    },
    {
      id: "k_fixture_3",
      provider: "groq",
      model: "openai/gpt-oss-120b",
      keyTail: "ZK41",
      host: null,
      status: "failed",
      failureCode: "provider.invalid_api_key",
      checkedAt: NOW,
      isDefault: false,
    },
  ],
  defaultId: "k_fixture_1",
  active: "own",
  fallback: { on: true, model: "deepseek/deepseek-v4-flash", blocked: null },
};

/** A Groq default key: the endpoint's ids carry no maker prefix but the one Groq gives. */
const GROQ_CATALOGUE: ModelsListAvailableResult = {
  source: "catalog",
  models: [
    row("openai-compatible", "llama-3.3-70b-versatile", "0.59", "0.79", {
      brand: "groq",
      isDefault: true,
      contextLength: 131_072,
    }),
    row("openai-compatible", "llama-3.1-8b-instant", "0.05", "0.08", { brand: "groq", contextLength: 131_072 }),
    row("openai-compatible", "openai/gpt-oss-120b", "0.15", "0.6", {
      brand: "groq",
      contextLength: 131_072,
      reasoning: capability(["low", "medium", "high"], "medium"),
    }),
    row("openai-compatible", "qwen/qwen3-32b", "0.29", "0.59", { brand: "groq", contextLength: 131_072 }),
  ],
  fetchedAt: isoAt(-5 * MINUTE),
};

const GROQ_KEYS: OwnKeysState = {
  keys: [
    {
      id: "k_fixture_4",
      provider: "groq",
      model: "llama-3.3-70b-versatile",
      keyTail: "M7Q2",
      host: null,
      status: "verified",
      failureCode: null,
      checkedAt: NOW,
      isDefault: true,
    },
  ],
  defaultId: "k_fixture_4",
  active: "own",
  fallback: { on: false, model: null, blocked: null },
};

/** The OpenAI key's own list (`k_fixture_2`): its own model first. */
const OPENAI_CATALOGUE: ModelsListAvailableResult = {
  source: "catalog",
  models: [
    row("openai-compatible", "gpt-5.2", "1.75", "14", {
      brand: "openai",
      isDefault: true,
      contextLength: 400_000,
      reasoning: capability(["minimal", "low", "medium", "high", "xhigh"], "medium"),
    }),
    row("openai-compatible", "gpt-5.2-mini", "0.25", "2", {
      brand: "openai",
      reasoning: capability(["low", "medium", "high"], "low"),
    }),
    row("openai-compatible", "gpt-4.1", "2", "8", { brand: "openai", contextLength: 1_000_000 }),
  ],
  fetchedAt: isoAt(-5 * MINUTE),
};

/** A default Anthropic key: Claude's own model list, priced from the table. */
const ANTHROPIC_CATALOGUE: ModelsListAvailableResult = {
  source: "catalog",
  models: [
    row("anthropic", "claude-sonnet-5-5", "2", "10", {
      brand: "anthropic",
      displayName: "Claude Sonnet 5.5",
      isDefault: true,
      contextLength: 1_000_000,
      reasoning: { ...capability(["max", "xhigh", "high", "medium", "low", "none"], "high"), mandatory: false },
    }),
    row("anthropic", "claude-opus-5-5", "4", "20", {
      brand: "anthropic",
      displayName: "Claude Opus 5.5",
      contextLength: 1_000_000,
      reasoning: capability(["max", "xhigh", "high", "medium", "low"], "medium"),
    }),
    row("anthropic", "claude-haiku-5-5", "0.1", "0.5", {
      brand: "anthropic",
      displayName: "Claude Haiku 5.5",
      contextLength: 1_000_000,
      reasoning: { ...capability(["max", "xhigh", "high", "medium", "low", "none"], "medium"), mandatory: false },
    }),
    {
      ...row("anthropic", "claude-preview-x", "0", "0", { brand: "anthropic", displayName: "Claude Preview X", contextLength: 200_000 }),
      pricingInputPerMillion: null,
      pricingOutputPerMillion: null,
    },
  ],
  fetchedAt: isoAt(-5 * MINUTE),
};

const CLAUDE_KEY: OwnKeysState["keys"][number] = {
  id: "k_fixture_5",
  provider: "anthropic",
  model: "claude-sonnet-5-5",
  keyTail: "CLDE",
  host: null,
  status: "verified",
  failureCode: null,
  checkedAt: NOW,
  isDefault: true,
};

const GEMINI_KEY: OwnKeysState["keys"][number] = {
  id: "k_fixture_6",
  provider: "gemini",
  model: "gemini-2.5-pro",
  keyTail: "GMNI",
  host: null,
  status: "verified",
  failureCode: null,
  checkedAt: NOW,
  isDefault: false,
};

const ANTHROPIC_KEYS: OwnKeysState = {
  keys: [CLAUDE_KEY, GEMINI_KEY],
  defaultId: "k_fixture_5",
  active: "own",
  fallback: { on: false, model: null, blocked: null },
};

/** The OpenRouter default's keys with a direct Claude key saved beside them. */
const KEYS_WITH_CLAUDE: OwnKeysState = {
  ...OWN_KEYS,
  keys: [...OWN_KEYS.keys.slice(0, 2), { ...CLAUDE_KEY, isDefault: false }, ...OWN_KEYS.keys.slice(2)],
};

interface PickerSetup {
  readonly providerId: "vexcloud" | "openrouter" | "openai-compatible" | "anthropic";
  /** A direct Claude key saved beside the OpenRouter default (its own group in the list). */
  readonly claudeKey?: boolean;
  /** Vex Inference without a sign-in (greyed, Sign in). */
  readonly signedOut?: boolean;
  /** The session's model: the one the key names and the panel checks. */
  readonly modelId: string;
  readonly effort?: ReasoningEffort;
  /** The chat's chosen source and whether it can run now (per-chat key). */
  readonly chosen?: { readonly keyId: string; readonly stale: "key_unverified" | null };
}

function pickerAnswers({ providerId, modelId, chosen, claudeKey = false, signedOut = false }: PickerSetup): BridgeAnswers {
  const own = providerId === "openai-compatible" && chosen === undefined;
  const claude = providerId === "anthropic";
  const models = own
    ? GROQ_CATALOGUE
    : claude
      ? ANTHROPIC_CATALOGUE
      : catalogue(providerId, modelId, providerId === "openrouter");
  // A chat on a chosen key reads that key's own list; a stale one reads the default's.
  const chosenList = chosen !== undefined && chosen.stale === null ? OPENAI_CATALOGUE : null;
  const sessionList = chosenList ?? models;
  const session = sessionList.models.find((model) => model.modelId === modelId);
  return mergeAnswers(
    baseAnswers({ sessions: [...CHATS], pendingAll: [] }),
    { sessions: { get: ({ id }) => ok(chatById(id)) } },
    twoDayChatAnswers(),
    {
      models: {
        listAvailable: (input) =>
          ok(
            input?.source?.kind === "key" && input.source.keyId === "k_fixture_2"
              ? OPENAI_CATALOGUE
              : input?.source?.kind === "key" && input.source.keyId === CLAUDE_KEY.id && !claude
                ? ANTHROPIC_CATALOGUE
                : input?.source?.kind === "vex" && providerId !== "vexcloud"
                  ? catalogue("vexcloud", modelId, true)
                  : models,
          ),
        ownKeysList: () =>
          ok(
            own
              ? GROQ_KEYS
              : claude
                ? ANTHROPIC_KEYS
                : claudeKey
                  ? KEYS_WITH_CLAUDE
                  : providerId === "vexcloud"
                    ? { ...OWN_KEYS, active: "vex" as const }
                    : signedOut
                      ? { ...OWN_KEYS, fallback: { on: false, model: null, blocked: "vex_signed_out" as const } }
                      : OWN_KEYS,
          ),
      },
      onboarding: {
        getEnvState: () =>
          ok({
            ...ENV,
            provider: {
              configured: true,
              name: providerId,
              modelLabel: modelId,
              endpointTag: null,
              ...(own ? { preset: "groq" as const } : {}),
            },
          }),
      },
      sessions: {
        getModel: () =>
          ok(
            chosen?.stale !== undefined && chosen.stale !== null
              ? {
                  sessionId: FUNDING_CHAT.id,
                  provider: providerId,
                  modelId: "deepseek/deepseek-v4-flash",
                  source: "global_default" as const,
                  updatedAt: null,
                  supportsReasoning: true,
                  reasoning: CATALOGUE_LEVELS["deepseek/deepseek-v4-flash"] ?? null,
                  pickSource: { kind: "key" as const, keyId: chosen.keyId },
                  pickSourceStale: chosen.stale,
                }
              : {
                  sessionId: FUNDING_CHAT.id,
                  provider: chosen === undefined ? providerId : ("openai-compatible" as const),
                  modelId,
                  source: "session" as const,
                  updatedAt: NOW,
                  supportsReasoning: (session?.reasoning ?? null) !== null,
                  reasoning: session?.reasoning ?? null,
                  ...(chosen === undefined ? {} : { pickSource: { kind: "key" as const, keyId: chosen.keyId } }),
                },
          ),
      },
    },
  );
}

/** Two frames: React commits a press before the next one is read. */
function settle(): Promise<void> {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

async function waitFor(selector: string): Promise<HTMLElement> {
  for (let i = 0; i < 200; i += 1) {
    const found = document.querySelector<HTMLElement>(selector);
    if (found !== null) return found;
    await settle();
  }
  throw new Error(`model picker state: ${selector} never appeared`);
}

/** Opens the panel, then picks a level when one is asked for. */
function openPicker(effort?: ReasoningEffort): () => Promise<void> {
  return async () => {
    (await waitFor('[data-vex-area="composer-model-chip"]:not([disabled])')).click();
    await waitFor('[data-vex-area="composer-model-menu"]');
    if (effort !== undefined) (await waitFor(`[data-vex-level="${effort}"]`)).click();
    await settle();
  };
}

const UI = { activeSessionId: FUNDING_CHAT.id, shellRoute: { kind: "none" as const } };
const READY = '[data-vex-area="chat-transcript"] [data-vex-day-separator]';

export const pickerClosed: HarnessState = {
  id: "picker-closed",
  title: "Model picker: the edged key, closed",
  answers: () => pickerAnswers({ providerId: "vexcloud", modelId: "anthropic/claude-sonnet-5" }),
  ui: UI,
  ready: READY,
};

export const pickerOpen: HarnessState = {
  id: "picker-open",
  title: "Model picker: open on Vex Inference, the session's model checked",
  answers: () => pickerAnswers({ providerId: "vexcloud", modelId: "anthropic/claude-sonnet-5" }),
  ui: UI,
  ready: READY,
  afterMount: openPicker(),
};

export const pickerLevels: HarnessState = {
  id: "picker-levels",
  title: "Model picker: the levels of a model that offers LOW to MAX",
  answers: () => pickerAnswers({ providerId: "vexcloud", modelId: "openai/gpt-5.2" }),
  ui: UI,
  ready: READY,
  afterMount: openPicker("xhigh"),
};

export const pickerKeys: HarnessState = {
  id: "picker-keys",
  title: "Model picker: own keys, the default first and what stands in for it",
  answers: () => pickerAnswers({ providerId: "openrouter", modelId: "anthropic/claude-sonnet-5" }),
  ui: UI,
  ready: READY,
  afterMount: openPicker(),
};

export const pickerOwnProvider: HarnessState = {
  id: "picker-own-provider",
  title: "Model picker: a Groq default key, its endpoint's models pickable",
  answers: () => pickerAnswers({ providerId: "openai-compatible", modelId: "llama-3.1-8b-instant" }),
  ui: UI,
  ready: READY,
  afterMount: openPicker(),
};

/** Scrolls the panel's own list (never the page) so `target` stands at its top. */
function scrollListTo(target: Element | null): void {
  const list = document.querySelector('[data-vex-area="composer-model-menu"] .vex-mpk__scroll');
  if (list === null || target === null) return;
  list.scrollTop += target.getBoundingClientRect().top - list.getBoundingClientRect().top;
}

/** Opens the panel, then scrolls its list to the lines to check or add. */
async function openUnset(): Promise<void> {
  await openPicker()();
  scrollListTo(await waitFor("[data-vex-model-unset]"));
  await settle();
}

export const pickerUnset: HarnessState = {
  id: "picker-unset",
  title: "Model picker: NEEDS A CHECK, a failed key, then ADD A DIRECT KEY, the providers with no key",
  answers: () => pickerAnswers({ providerId: "openrouter", modelId: "anthropic/claude-sonnet-5" }),
  ui: UI,
  ready: READY,
  afterMount: openUnset,
};

export const pickerSignedOut: HarnessState = {
  id: "picker-signed-out",
  title: "Model picker: Vex Inference without a sign-in, first in ADD A DIRECT KEY",
  answers: () => pickerAnswers({ providerId: "openrouter", modelId: "anthropic/claude-sonnet-5", signedOut: true }),
  ui: UI,
  ready: READY,
  afterMount: openUnset,
};

export const pickerWelcome: HarnessState = {
  id: "picker-welcome",
  title: "Model picker: the welcome picks like a chat, the panel open",
  answers: () => pickerAnswers({ providerId: "openrouter", modelId: "anthropic/claude-sonnet-5" }),
  ui: { activeSessionId: null, shellRoute: { kind: "none" as const } },
  ready: '[data-vex-area="welcome-opening"]',
  afterMount: openPicker(),
};

export const pickerChosenKey: HarnessState = {
  id: "picker-chosen-key",
  title: "Model picker: a chat on the OpenAI key, not the default",
  answers: () =>
    pickerAnswers({ providerId: "openrouter", modelId: "gpt-5.2", chosen: { keyId: "k_fixture_2", stale: null } }),
  ui: UI,
  ready: READY,
  afterMount: openPicker(),
};

export const pickerStaleKey: HarnessState = {
  id: "picker-stale-key",
  title: "Model picker: a chat whose saved key failed its check runs on the default",
  answers: () =>
    pickerAnswers({
      providerId: "openrouter",
      modelId: "anthropic/claude-sonnet-5",
      chosen: { keyId: "k_fixture_3", stale: "key_unverified" },
    }),
  ui: UI,
  ready: READY,
  afterMount: openPicker(),
};

export const pickerAnthropic: HarnessState = {
  id: "picker-anthropic",
  title: "Model picker: a default Anthropic key, Claude's models with their prices and levels",
  answers: () => pickerAnswers({ providerId: "anthropic", modelId: "claude-sonnet-5-5" }),
  ui: UI,
  ready: READY,
  afterMount: openPicker(),
};

/** Opens the panel, then scrolls its list to the Anthropic key's group. */
async function openClaudeGroup(): Promise<void> {
  await openPicker()();
  scrollListTo(
    (await waitFor(`[data-vex-model-section="key:${CLAUDE_KEY.id}"] [data-vex-model-option]`)).closest(
      "[data-vex-model-section]",
    ),
  );
  await settle();
}

export const pickerClaudeKey: HarnessState = {
  id: "picker-claude-key",
  title: "Model picker: a direct Anthropic key saved beside the OpenRouter default, its own group",
  answers: () => pickerAnswers({ providerId: "openrouter", modelId: "anthropic/claude-sonnet-5", claudeKey: true }),
  ui: UI,
  ready: READY,
  afterMount: openClaudeGroup,
};

/**
 * The owner's OpenRouter catalogue, 160 rows newest first as main sorts it:
 * the default, the newest rows the old cut showed (two free, one image
 * model), each major maker's current models, then older, smaller ones.
 */
function ownerCatalogue(): ModelsListAvailableResult {
  const head = [
    row("openrouter", "deepseek/deepseek-v4.1-flash", "0.3", "1.2", {
      isDefault: true,
      contextLength: 128_000,
      reasoning: capability(["none", "high"], "high"),
      textChat: true,
    }),
    row("openrouter", "muse/muse-ember-1.1:free", "0", "0", { contextLength: 131_072 }),
    row("openrouter", "google/gemini-nano-banana-3", "0.3", "2.5", { contextLength: 32_768, textChat: false }),
    row("openrouter", "flint/flint-v1.1:free", "0", "0", { contextLength: 65_536 }),
    row("openrouter", "deepseek/deepseek-v4.1", "0.6", "2.4", { contextLength: 128_000 }),
    row("openrouter", "openai/gpt-6.3-astra", "5", "40", { contextLength: 400_000 }),
    row("openrouter", "openai/gpt-6.2-astra-pro", "15", "120", { contextLength: 400_000 }),
    row("openrouter", "google/gemini-4-argon", "2.5", "15", { contextLength: 1_048_576 }),
    row("openrouter", "anthropic/claude-opus-5.5", "4", "20", { contextLength: 1_000_000 }),
    row("openrouter", "x-ai/grok-4.7", "3", "15", { contextLength: 256_000 }),
    row("openrouter", "qwen/qwen4-max", "1.2", "6", { contextLength: 262_144 }),
    row("openrouter", "mistralai/mistral-large-4", "2", "6", { contextLength: 256_000 }),
    row("openrouter", "meta-llama/llama-5-405b", "0.9", "0.9", { contextLength: 131_072 }),
  ];
  const makers = ["openai", "google", "anthropic", "x-ai", "qwen", "mistralai", "meta-llama", "deepseek", "cohere", "nvidia"];
  const tail = Array.from({ length: 160 - head.length }, (_, index) => {
    const maker = makers[index % makers.length] ?? "openai";
    return row("openrouter", `${maker}/older-${String(index + 1)}b`, "1", "4", { contextLength: 128_000 });
  });
  return { source: "catalog", models: [...head, ...tail], fetchedAt: isoAt(-5 * MINUTE) };
}

/** The owner's Anthropic key: thirteen models, its own model claude-opus-5-5 the key's default. */
const OWNER_CLAUDE: ModelsListAvailableResult = {
  ...ANTHROPIC_CATALOGUE,
  models: [
    ...ANTHROPIC_CATALOGUE.models.map((model) => ({ ...model, isDefault: model.modelId === "claude-opus-5-5" })),
    row("anthropic", "claude-fable-5-2", "1", "5", { brand: "anthropic", displayName: "Claude Fable 5.2", contextLength: 1_000_000 }),
    row("anthropic", "claude-fable-5-1", "1", "5", { brand: "anthropic", displayName: "Claude Fable 5.1", contextLength: 1_000_000 }),
    row("anthropic", "claude-opus-5", "5", "25", { brand: "anthropic", displayName: "Claude Opus 5", contextLength: 200_000 }),
    ...["fable-5", "sonnet-5", "haiku-5", "opus-4-7", "sonnet-4-7", "haiku-4-7"].map((name) =>
      row("anthropic", `claude-${name}`, "1", "5", { brand: "anthropic", displayName: `claude-${name}`, contextLength: 200_000 }),
    ),
  ],
};

const OWNER_KEYS: OwnKeysState = {
  keys: [
    { ...(OWN_KEYS.keys[0] ?? CLAUDE_KEY), model: "deepseek/deepseek-v4.1-flash" },
    { ...CLAUDE_KEY, model: "claude-opus-5-5", isDefault: false },
  ],
  defaultId: "k_fixture_1",
  active: "own",
  fallback: { on: false, model: null, blocked: "vex_signed_out" },
};

function ownerAnswers(): BridgeAnswers {
  const catalogue = ownerCatalogue();
  return mergeAnswers(
    baseAnswers({ sessions: [...CHATS], pendingAll: [] }),
    { sessions: { get: ({ id }) => ok(chatById(id)) } },
    twoDayChatAnswers(),
    {
      models: {
        listAvailable: (input) =>
          ok(input?.source?.kind === "key" && input.source.keyId === CLAUDE_KEY.id ? OWNER_CLAUDE : catalogue),
        ownKeysList: () => ok(OWNER_KEYS),
      },
      onboarding: {
        getEnvState: () =>
          ok({
            ...ENV,
            provider: {
              configured: true,
              name: "openrouter" as const,
              modelLabel: "deepseek/deepseek-v4.1-flash",
              endpointTag: null,
            },
          }),
      },
      sessions: {
        getModel: () =>
          ok({
            sessionId: FUNDING_CHAT.id,
            provider: "anthropic" as const,
            modelId: "claude-opus-5-5",
            source: "session" as const,
            updatedAt: NOW,
            supportsReasoning: true,
            reasoning: OWNER_CLAUDE.models.find((model) => model.modelId === "claude-opus-5-5")?.reasoning ?? null,
            pickSource: { kind: "key" as const, keyId: CLAUDE_KEY.id },
          }),
      },
    },
  );
}

export const pickerOwner: HarnessState = {
  id: "picker-owner",
  title: "Model picker: the owner's setup, the chat on its Anthropic key's 13 models first, then OpenRouter's top models",
  answers: ownerAnswers,
  ui: UI,
  ready: READY,
  afterMount: openPicker(),
};

/** Opens the panel, then scrolls its list so `selector` stands `offset` px under the list's top. */
function openOwnerScrolledTo(selector: string, offset: number): () => Promise<void> {
  return async () => {
    await openPicker()();
    const target = await waitFor(selector);
    const list = document.querySelector('[data-vex-area="composer-model-menu"] .vex-mpk__scroll');
    if (list !== null) list.scrollTop += target.getBoundingClientRect().top - list.getBoundingClientRect().top - offset;
    await settle();
  };
}

export const pickerOwnerScrolled: HarnessState = {
  id: "picker-owner-scrolled",
  title: "Model picker: the owner's setup scrolled to OpenRouter's top models and Show all, then ADD A DIRECT KEY",
  answers: ownerAnswers,
  ui: UI,
  ready: READY,
  afterMount: openOwnerScrolledTo('[data-vex-model-section="default"]', 0),
};

export const pickerOwnerMidscroll: HarnessState = {
  id: "picker-owner-midscroll",
  title: "Model picker: the owner's setup scrolled mid-group, a row cut by the list's top edge, no head over it",
  answers: ownerAnswers,
  ui: UI,
  ready: READY,
  // Half a row under the top: the list's edge cuts claude-fable-5-1's row.
  afterMount: openOwnerScrolledTo('[data-vex-model-option="claude-fable-5-1"]', -18),
};
