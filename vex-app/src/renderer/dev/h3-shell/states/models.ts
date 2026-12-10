/**
 * STATES: SETTINGS > MODELS (H3-DESKTOP.md section 4.20). The real
 * `SettingsScreen` on its Models section, through `ShellScreens`, with every
 * read the page makes answered from fixtures, so a capture is whole:
 *
 *   - `models-vex`: the Vex Inference side, signed in: the connected bar, the
 *     balance card, Quick top-up and the sections under it;
 *   - `models-keys`: the Own key side with three keys (the default, a second
 *     verified key, one whose check failed) and Fallback off;
 *   - `models-add-key`: Add key open under the list;
 *   - `models-provider-select`: Add key with its provider menu open;
 *   - `models-add-key-anthropic`: Add key with Anthropic chosen, its helper
 *     copy, and Claude's own models loaded with their prices;
 *   - `models-fallback`: Fallback on, naming the built-in model.
 *
 * Fake data only: no key exists here, only the last four characters a real
 * answer would carry.
 */

import type { OwnKeysState } from "@shared/schemas/own-model-keys.js";
import type { ProviderListOpenAICompatibleModelsResult, ProviderName } from "@shared/schemas/provider.js";
import type { SuperboardKeyStatus } from "@shared/schemas/superboard-key.js";
import type { UserMcpListDto } from "@shared/schemas/user-mcp.js";
import type { VexCloudAccount } from "@shared/schemas/vex-cloud.js";
import type { WizardState } from "@shared/schemas/wizard.js";
import { mergeAnswers, ok, type BridgeAnswers } from "../bridge.js";
import { isoAt, MINUTE } from "../clock.js";
import { baseAnswers, ENV, EVM_WALLET, MODEL } from "../fixtures/base.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import type { HarnessState } from "./types.js";

const E18 = 10n ** 18n;
const NOW = isoAt(-MINUTE);
const DEPOSIT = "0x00000000000000000000000000000000000d3905";

function vex(wei: bigint, usdMicro: string) {
  return { wei: wei.toString(), decimals: 18 as const, symbol: "VEX" as const, usdMicroEstimate: usdMicro };
}

const ACCOUNT: VexCloudAccount = {
  accountId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  paused: false,
  wallets: [{ address: EVM_WALLET.address, linkedAt: isoAt(-30 * 24 * 60 * MINUTE) }],
  balances: {
    available: vex(20_000n * E18, "20000000"),
    provisional: vex(1_000n * E18, "1000000"),
    reserved: vex(250n * E18, "250000"),
    pendingWithdrawal: vex(0n, "0"),
    claimable: vex(0n, "0"),
    cashbackPending: null,
  },
  withdrawable: vex(10_000n * E18, "10000000"),
  depositAddress: DEPOSIT,
  limits: {
    minDepositMicroUsd: "5000000",
    minWithdrawMicroUsd: "5000000",
    provisionalCapMicroUsd: "25000000",
    withdrawDailyLimitMicroUsd: "500000000",
    withdrawDailyRemainingWei: null,
  },
  rate: {
    available: true,
    source: "twap",
    observedAt: NOW,
    ageSeconds: 30,
    vexWeiPerMicroUsd: "1000000000000000",
    validUntil: isoAt(9 * MINUTE),
  },
  readAt: NOW,
};

const OWN_KEYS: OwnKeysState = {
  keys: [
    {
      id: "k_fixture_1",
      provider: "openrouter",
      model: "anthropic/claude-sonnet-4.5",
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
      model: "gpt-5",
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
  fallback: { on: false, model: null, blocked: null },
};

/** Claude's own model list as Add key reads it: prices from the dated table, one unpriced. */
const CLAUDE_MODELS: ProviderListOpenAICompatibleModelsResult = {
  models: [
    { modelId: "claude-sonnet-5-5", contextLength: 1_000_000, maxOutputTokens: 128_000, pricingInputPerMillion: "2", pricingOutputPerMillion: "10", toolSupport: "supported" },
    { modelId: "claude-opus-5-5", contextLength: 1_000_000, maxOutputTokens: 128_000, pricingInputPerMillion: "4", pricingOutputPerMillion: "20", toolSupport: "supported" },
    { modelId: "claude-haiku-5-5", contextLength: 1_000_000, maxOutputTokens: 64_000, pricingInputPerMillion: "0.1", pricingOutputPerMillion: "0.5", toolSupport: "supported" },
    { modelId: "claude-preview-x", contextLength: 200_000, maxOutputTokens: 64_000, pricingInputPerMillion: null, pricingOutputPerMillion: null, toolSupport: "supported" },
  ],
  source: "endpoint",
  priceTableDate: "2026-12-01",
};

const SUPERBOARD: SuperboardKeyStatus = { kind: "missing" };
const USER_MCP: UserMcpListDto = { servers: [], enabledCount: 0, maxEnabled: 8, maxServers: 5 };
const WIZARD: WizardState = {
  schemaVersion: 2,
  currentStepId: "review",
  completedSteps: ["keystore", "wallets", "apiKeys", "embedding", "agentCore", "provider"],
  completed: true,
};

function modelsAnswers(provider: ProviderName, ownKeys: OwnKeysState): BridgeAnswers {
  return mergeAnswers(baseAnswers({ sessions: [...CHATS], pendingAll: [] }), {
    sessions: { get: ({ id }) => ok(chatById(id)) },
    system: {
      runtime: () => ok({ native: true }),
      runtimeStatus: () => ok({ seq: 1, phase: "ready" as const }),
    },
    settings: {
      getSuperboardKey: () => ok(SUPERBOARD),
      listUserMcp: () => ok(USER_MCP),
    },
    onboarding: {
      getWizardState: () => ok(WIZARD),
      getEnvState: () => ok({ ...ENV, provider: providerState(provider) }),
      providerListModels: () =>
        ok({
          models: [
            {
              modelId: MODEL.modelId,
              displayName: MODEL.displayName,
              providerId: "openai",
              contextLength: MODEL.contextLength,
              pricingInputPerMillion: MODEL.pricingInputPerMillion,
              pricingOutputPerMillion: MODEL.pricingOutputPerMillion,
            },
          ],
          fetchedAt: NOW,
        }),
    },
    models: { ownKeysList: () => ok(ownKeys), ownKeysListModels: () => ok(CLAUDE_MODELS) },
    vexCloud: {
      account: () =>
        ok({
          state: "signed_in" as const,
          account: ACCOUNT,
          localWallets: [EVM_WALLET.address],
          depositPin: { state: "matches" as const, address: DEPOSIT },
        }),
      alertGet: () => ok({ alertPercent: 20, observation: null }),
      depositWallets: () => ({
        promise: ok({
          chainId: 4663,
          wallets: [{ address: EVM_WALLET.address, label: EVM_WALLET.label, vexWei: String(9_000n * E18) }],
          readAt: NOW,
        }),
        cancel: () => undefined,
      }),
      autoTopUpGet: () => ({ promise: ok({ rule: null }), cancel: () => undefined }),
      withdrawalNotices: () => ({
        promise: ok({ state: "signed_in" as const, notices: [], complete: true, checkedAt: NOW }),
        cancel: () => undefined,
      }),
    },
  });
}

function providerState(provider: ProviderName) {
  return provider === "vexcloud"
    ? { configured: true, name: "vexcloud" as const, modelLabel: MODEL.modelId, endpointTag: null }
    : { configured: true, name: "openrouter" as const, modelLabel: "anthropic/claude-sonnet-4.5", endpointTag: null };
}

const UI = (provider: ProviderName) => ({
  activeSessionId: null,
  shellRoute: { kind: "settings" as const, origin: null, section: "inference" as const, inferenceProvider: provider },
});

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
  throw new Error(`models state: ${selector} never appeared`);
}

async function waitForButton(text: string): Promise<HTMLButtonElement> {
  for (let i = 0; i < 200; i += 1) {
    const found = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-vex-models-add-key] button")).find(
      (button) => button.textContent === text,
    );
    if (found !== undefined) return found;
    await settle();
  }
  throw new Error(`models state: the ${text} button never appeared`);
}

async function openAddKey(): Promise<void> {
  (await waitFor("[data-vex-models-add]")).click();
  await waitFor("[data-vex-models-add-key]");
  await settle();
}

export const modelsVex: HarnessState = {
  id: "models-vex",
  title: "Settings > Models: the Vex Inference side, signed in",
  answers: () => modelsAnswers("vexcloud", { ...OWN_KEYS, active: "vex" }),
  ui: UI("vexcloud"),
  ready: '[data-vex-models-side="vex"] [data-vex-quick-top-up]',
};

export const modelsKeys: HarnessState = {
  id: "models-keys",
  title: "Settings > Models: the Own key side, three keys and Fallback off",
  answers: () => modelsAnswers("openrouter", OWN_KEYS),
  ui: UI("openrouter"),
  ready: '[data-vex-models-side="keys"] [data-vex-models-fallback]',
};

export const modelsAddKey: HarnessState = {
  id: "models-add-key",
  title: "Settings > Models: Add key open under the list",
  answers: () => modelsAnswers("openrouter", OWN_KEYS),
  ui: UI("openrouter"),
  ready: '[data-vex-models-side="keys"] [data-vex-models-fallback]',
  afterMount: openAddKey,
};

export const modelsProviderSelect: HarnessState = {
  id: "models-provider-select",
  title: "Settings > Models: Add key with the provider menu open",
  answers: () => modelsAnswers("openrouter", OWN_KEYS),
  ui: UI("openrouter"),
  ready: '[data-vex-models-side="keys"] [data-vex-models-fallback]',
  afterMount: async () => {
    await openAddKey();
    (await waitFor("[data-vex-models-provider-select]")).click();
    await waitFor('[role="menu"]');
    await settle();
  },
};

export const modelsFallback: HarnessState = {
  id: "models-fallback",
  title: "Settings > Models: Fallback on, naming the built-in model",
  answers: () =>
    modelsAnswers("openrouter", { ...OWN_KEYS, fallback: { on: true, model: MODEL.modelId, blocked: null } }),
  ui: UI("openrouter"),
  ready: '[data-vex-models-side="keys"] [data-vex-models-fallback-model]',
};

export const modelsAddKeyAnthropic: HarnessState = {
  id: "models-add-key-anthropic",
  title: "Settings > Models: Add key with Anthropic chosen and Claude's models loaded",
  answers: () => modelsAnswers("openrouter", OWN_KEYS),
  ui: UI("openrouter"),
  ready: '[data-vex-models-side="keys"] [data-vex-models-fallback]',
  afterMount: async () => {
    await openAddKey();
    (await waitFor("[data-vex-models-provider-select]")).click();
    await waitFor('[role="menu"]');
    const mark = await waitFor('[role="menuitem"] [data-vex-own-key-mark="anthropic"]');
    const item = mark.closest<HTMLElement>('[role="menuitem"]');
    if (item === null) throw new Error("models state: the Anthropic menu item never appeared");
    item.click();
    await waitFor('[data-vex-own-key-mark="anthropic"]');
    (await waitForButton("Load models")).click();
    await waitForButton("Reload models");
    await settle();
  },
};
