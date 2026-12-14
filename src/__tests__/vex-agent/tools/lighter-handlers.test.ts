import { requireValue } from "../../helpers/require-value.js";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type { ProtocolExecutionContext } from "@vex-agent/tools/protocols/types.js";
import type {
  CreateLighterOrderLifecycleIntentInput,
  LighterOrderLifecycleIntentRow,
} from "@vex-agent/db/repos/lighter-order-lifecycle-intents.js";
import type { CreateLighterOrderPreviewInput, LighterOrderPreviewRow } from "@vex-agent/db/repos/lighter-order-previews.js";
import type { LighterOcoExecutionIntentRow } from "@vex-agent/db/repos/lighter-oco-execution-intents.js";
import type {
  LighterAccount,
  LighterAccountOrder,
  LighterCandle,
  LighterMarket,
  LighterMarketDetail,
  LighterSimpleOrder,
  LighterTrade,
} from "@tools/lighter/types.js";
import { getPrimaryEvmEntry } from "@tools/wallet/inventory.js";
import { lighterAnalysisResultSchema } from "../../../lib/market-analysis/result-schema.js";

const TEST_EVM_WALLET = vi.hoisted(() => ({
  id: "evm_legacy",
  address: "0x1111111111111111111111111111111111111111",
  label: "Test wallet",
  createdAt: "2026-01-01T00:00:00.000Z",
  legacy: true,
}));

// Full access with NO spending limit set: the guard answers `not_covered`, so
// this suite pins exactly the behaviour it always has. The limits themselves
// are proved in `src/__tests__/vex-agent/engine/spend/`.
vi.mock("@vex-agent/db/repos/spend-limits.js", async () =>
  (await import("../engine/spend/_fake-spend-store.js")).fakeSpendLimitsModuleLimitsOff());
vi.mock("@vex-agent/db/repos/spend-ledger.js", async () =>
  (await import("../engine/spend/_fake-spend-store.js")).fakeSpendLedgerModule());

vi.mock("@tools/wallet/inventory.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tools/wallet/inventory.js")>()),
  getPrimaryEvmEntry: () => TEST_EVM_WALLET,
  getWalletById: (family: string, id: string) =>
    family === "evm" && id === TEST_EVM_WALLET.id ? TEST_EVM_WALLET : null,
}));

const mocks = vi.hoisted(() => ({
  feePolicy: vi.fn(),
  client: {
    getStatus: vi.fn(),
    getSystemConfig: vi.fn(),
    getNextNonce: vi.fn(),
    getMarkets: vi.fn(),
    getMarketDetails: vi.fn(),
    getAccount: vi.fn(),
    getAccountLimits: vi.fn(),
    getAccountActiveOrders: vi.fn(),
    getAccountInactiveOrders: vi.fn(),
    getAccountTrades: vi.fn(),
    getApiKeys: vi.fn(),
    getOrderBookOrders: vi.fn(),
    getRecentTrades: vi.fn(),
    getCandles: vi.fn(),
    // Session-wallet -> owned Lighter account, echoing the requested L1 address
    // so the ownership check passes. Defaults to the dominant test account (42);
    // tests using another account override this mock.
    getAccountsByL1Address: vi.fn(async (_environment: string, input: { readonly l1Address: string }) => ({
      code: 200,
      l1_address: input.l1Address,
      sub_accounts: [{ index: 42, account_type: 0, l1_address: input.l1Address }],
      next_cursor: null,
    })),
  },
  previewsRepo: {
    create: vi.fn(),
    findFreshById: vi.fn(),
    findById: vi.fn(),
    findLatestFresh: vi.fn(),
  },
  executionIntentsRepo: {
    findLiveByPreview: vi.fn(),
    createApprovalPendingWith: vi.fn(),
    findByIntentId: vi.fn(),
    markApprovalDecision: vi.fn(),
    listUnresolved: vi.fn(),
    findByIntentIdAnySession: vi.fn(),
    markRepairResolved: vi.fn(),
    markEvidenceConflict: vi.fn(),
    listStreamWatchable: vi.fn(),
    markStreamOutcome: vi.fn(),
  },
  ocoIntentsRepo: {
    findLiveByMatch: vi.fn(),
    createApprovalPendingWith: vi.fn(),
    findByIntentId: vi.fn(),
    findByIntentIdAnySession: vi.fn(),
    listUnresolved: vi.fn(),
    markApprovalDecision: vi.fn(),
    markProviderOutcome: vi.fn(),
    markSequencerPending: vi.fn(),
  },
  lifecycleIntentsRepo: {
    findLiveAccountWideCancel: vi.fn(),
    findLiveOrderTarget: vi.fn(),
    findAnyLiveOrderMutation: vi.fn(),
    isSafelyExpirablePreSubmit: vi.fn(),
    expireStalePreSubmitWith: vi.fn(),
    createApprovalPendingWith: vi.fn(),
    findByIntentIdAnySession: vi.fn(),
    listStreamWatchable: vi.fn(),
    listStatusCandidates: vi.fn(),
    markStreamEvidence: vi.fn(),
  },
  nonceStateRepo: {
    find: vi.fn(),
    releaseReservation: vi.fn(),
    recordExecutionObserved: vi.fn(),
  },
  approvalsRepo: {
    getByIdForSession: vi.fn(),
  },
  approvalIntentsRepo: {
    getByApprovalId: vi.fn(),
  },
  sessionLock: {
    withSessionControlLock: vi.fn(),
    withSessionControlLocks: vi.fn(),
  },
  onboarding: {
    buildReaders: vi.fn(),
    resolveStatus: vi.fn(),
  },
  logger: {
    warn: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock("@tools/lighter/fee-policy.js", async (original) => ({
  ...await original<typeof import("@tools/lighter/fee-policy.js")>(),
  getLighterFeePolicy: mocks.feePolicy,
}));
vi.mock("@tools/lighter/client.js", () => ({
  getLighterClient: () => mocks.client,
}));

vi.mock("@vex-agent/db/repos/lighter-order-previews.js", () => ({
  create: mocks.previewsRepo.create,
  findFreshById: mocks.previewsRepo.findFreshById,
  findById: mocks.previewsRepo.findById,
  findLatestFresh: mocks.previewsRepo.findLatestFresh,
}));

vi.mock("@vex-agent/db/repos/lighter-order-execution-intents.js", () => ({
  findLiveByPreview: mocks.executionIntentsRepo.findLiveByPreview,
  createApprovalPendingWith: mocks.executionIntentsRepo.createApprovalPendingWith,
  findByIntentId: mocks.executionIntentsRepo.findByIntentId,
  markApprovalDecision: mocks.executionIntentsRepo.markApprovalDecision,
  listUnresolved: mocks.executionIntentsRepo.listUnresolved,
  findByIntentIdAnySession: mocks.executionIntentsRepo.findByIntentIdAnySession,
  markRepairResolved: mocks.executionIntentsRepo.markRepairResolved,
  markEvidenceConflict: mocks.executionIntentsRepo.markEvidenceConflict,
  listStreamWatchable: mocks.executionIntentsRepo.listStreamWatchable,
  markStreamOutcome: mocks.executionIntentsRepo.markStreamOutcome,
  LIGHTER_ORDER_UNRESOLVED_EXECUTION_STATES: [
    "signed",
    "submitted",
    "api_accepted",
    "sequencer_pending",
    "ambiguous",
  ],
}));

vi.mock("@vex-agent/db/repos/lighter-oco-execution-intents.js", () => ({
  findLiveByMatch: mocks.ocoIntentsRepo.findLiveByMatch,
  createApprovalPendingWith: mocks.ocoIntentsRepo.createApprovalPendingWith,
  findByIntentId: mocks.ocoIntentsRepo.findByIntentId,
  findByIntentIdAnySession: mocks.ocoIntentsRepo.findByIntentIdAnySession,
  listUnresolved: mocks.ocoIntentsRepo.listUnresolved,
  markApprovalDecision: mocks.ocoIntentsRepo.markApprovalDecision,
  markProviderOutcome: mocks.ocoIntentsRepo.markProviderOutcome,
  markSequencerPending: mocks.ocoIntentsRepo.markSequencerPending,
}));

vi.mock("@vex-agent/db/repos/lighter-order-lifecycle-intents.js", async (importOriginal) => ({
  hasPristinePreSubmitEvidence: (await importOriginal<
    typeof import("@vex-agent/db/repos/lighter-order-lifecycle-intents.js")
  >()).hasPristinePreSubmitEvidence,
  lighterLifecycleRetirementIdentity: (await importOriginal<
    typeof import("@vex-agent/db/repos/lighter-order-lifecycle-intents.js")
  >()).lighterLifecycleRetirementIdentity,
  findLiveAccountWideCancel: mocks.lifecycleIntentsRepo.findLiveAccountWideCancel,
  findLiveOrderTarget: mocks.lifecycleIntentsRepo.findLiveOrderTarget,
  findAnyLiveOrderMutation: mocks.lifecycleIntentsRepo.findAnyLiveOrderMutation,
  isSafelyExpirablePreSubmit: mocks.lifecycleIntentsRepo.isSafelyExpirablePreSubmit,
  expireStalePreSubmitWith: mocks.lifecycleIntentsRepo.expireStalePreSubmitWith,
  createApprovalPendingWith: mocks.lifecycleIntentsRepo.createApprovalPendingWith,
  findByIntentIdAnySession: mocks.lifecycleIntentsRepo.findByIntentIdAnySession,
  listStreamWatchable: mocks.lifecycleIntentsRepo.listStreamWatchable,
  listStatusCandidates: mocks.lifecycleIntentsRepo.listStatusCandidates,
  markStreamEvidence: mocks.lifecycleIntentsRepo.markStreamEvidence,
}));

// The capital-share boundary. `readLighterTradingLimits` returning null is the
// DEFAULT INSTALL: the user has set no share, so no ceiling applies and the
// ledger is never reached. Enforcement with a share set is proved in
// `lighter-capital-share-policy.test.ts`, against a fake that serializes the
// way the real advisory-locked admission does.
vi.mock("@vex-agent/db/repos/lighter-trading-limits.js", () => ({
  readLighterTradingLimits: async () => null,
}));
// Partial: the module also owns the terminal-state tables that repair reads,
// and those are a source of truth, not something a test may restate.
vi.mock("@vex-agent/db/repos/lighter-capital-commitments.js", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@vex-agent/db/repos/lighter-capital-commitments.js")
  >()),
  admitLighterCapitalCommitment: async () => ({
    admitted: true,
    commitmentId: "commitment-test",
    liveCommittedUnits: "0",
  }),
  listLiveLighterCapitalCommitments: async () => [],
  retireLighterCapitalCommitment: async () => undefined,
}));
vi.mock("@vex-agent/db/repos/lighter-nonce-state.js", () => ({
  find: mocks.nonceStateRepo.find,
  releaseReservation: mocks.nonceStateRepo.releaseReservation,
  recordExecutionObserved: mocks.nonceStateRepo.recordExecutionObserved,
}));

vi.mock("@vex-agent/db/repos/approvals.js", () => ({
  getByIdForSession: mocks.approvalsRepo.getByIdForSession,
}));

vi.mock("@vex-agent/db/repos/approval-intents.js", () => ({
  getByApprovalId: mocks.approvalIntentsRepo.getByApprovalId,
}));

vi.mock("@vex-agent/engine/runtime/lease-and-status/session-control-lock.js", () => ({
  withSessionControlLock: mocks.sessionLock.withSessionControlLock,
  withSessionControlLocks: mocks.sessionLock.withSessionControlLocks,
}));

vi.mock("@tools/lighter/wallet-funding/onboarding-readers.js", () => ({
  buildLighterOnboardingReaders: mocks.onboarding.buildReaders,
}));

vi.mock("@tools/lighter/wallet-funding/onboarding-status.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tools/lighter/wallet-funding/onboarding-status.js")>()),
  resolveLighterOnboardingStatus: mocks.onboarding.resolveStatus,
}));

vi.mock("@utils/logger.js", () => ({
  default: mocks.logger,
}));

const { LIGHTER_HANDLERS } = await import("@vex-agent/tools/protocols/lighter/handlers.js");
const { projectAccountOrders } = await import("@vex-agent/tools/protocols/lighter/projectors.js");
const { executeProtocolTool } = await import("@vex-agent/tools/protocols/runtime.js");
const { configureLighterTradingCredentialScopeResolver } = await import(
  "@vex-agent/tools/protocols/lighter/trading-credential-scope.js"
);
const { configureLighterReadOnlyAccountAuthResolver } = await import(
  "@vex-agent/tools/protocols/lighter/read-account-auth.js"
);
const { configureLighterKeyRegistrationExecutor } = await import(
  "@vex-agent/tools/protocols/lighter/key-registration-execution.js"
);
const { configureLighterManagedTradingReadinessResolver } = await import(
  "@vex-agent/tools/protocols/lighter/managed-trading-readiness.js"
);
const { validatePreparedActionFollowUp } = await import(
  "@vex-agent/tools/registry/prepared-action-follow-ups.js"
);
const { configureLighterDeskPreparationFeeDeps } = await import("@vex-agent/tools/protocols/lighter/desk-preparation-fees.js");
const { configureLighterOrderPreviewDeps } = await import("@vex-agent/tools/protocols/lighter/preview-snapshot.js");
const { clearLighterDeskPrewarm } = await import("@vex-agent/tools/protocols/lighter/desk-prewarm.js");
const { resolveLighterFeePolicy } = await import("@tools/lighter/fee-policy.js");

const READ_CTX: ProtocolExecutionContext = {
  sessionPermission: "restricted",
  approved: false,
  walletResolution: { source: "default" },
  walletPolicy: { kind: "none" },
  sessionId: "session-1",
};

const APPROVED_CTX: ProtocolExecutionContext = {
  ...READ_CTX,
  approved: true,
  approvalId: "approval-1",
};
const FULL_CTX: ProtocolExecutionContext = {
  ...READ_CTX,
  sessionPermission: "full",
};

const UNSAFE_INTEGER = Number.MAX_SAFE_INTEGER + 1;
const UNSAFE_INTEGER_2 = Number.MAX_SAFE_INTEGER + 3;

const MARKET: LighterMarket = {
  symbol: "ETH-USD",
  market_id: 0,
  market_type: "perp",
  base_asset_id: 1,
  quote_asset_id: 0,
  status: "active",
  taker_fee: "0.0003",
  maker_fee: "0.0001",
  liquidation_fee: "0.01",
  min_base_amount: "0.001",
  min_quote_amount: "10",
  supported_size_decimals: 4,
  supported_price_decimals: 2,
  supported_quote_decimals: 6,
  order_quote_limit: "100000",
  is_maker_fee_enabled: true,
  is_taker_fee_enabled: true,
};

const DETAIL: LighterMarketDetail = {
  ...MARKET,
  last_trade_price: 3500,
  daily_trades_count: 42,
  daily_base_token_volume: 10,
  daily_quote_token_volume: 35000,
  daily_price_low: 3400,
  daily_price_high: 3600,
  daily_price_change: 2.5,
  open_interest: 12345,
  size_decimals: 4,
  price_decimals: 2,
  quote_multiplier: 1,
  strategy_index: 7,
  funding_clamp_small: "0.001",
  funding_clamp_big: "0.005",
  base_interest_rate: "0.02",
};

const ACCOUNT: LighterAccount = {
  index: 42,
  l1_address: "0x1111111111111111111111111111111111111111",
  status: 1,
  collateral: "1000",
  available_balance: "750",
  positions: [
    {
      market_id: 0,
      symbol: "ETH",
      initial_margin_fraction: "5.00",
      open_order_count: 0,
      pending_order_count: 0,
      position_tied_order_count: 0,
      sign: 1,
      position: "1.25",
      avg_entry_price: "3000",
      position_value: "3750",
      unrealized_pnl: "0",
      realized_pnl: "0",
      liquidation_price: "2000",
      margin_mode: 0,
      allocated_margin: "0",
    },
  ],
  assets: [
    {
      asset_id: 1,
      symbol: "USDC",
      balance: "750",
      locked_balance: "0",
      margin_balance: "750",
      margin_mode: "enabled",
      multiplier: "1",
    },
  ],
};

function order(id: number, price: string): LighterSimpleOrder {
  return {
    order_index: id,
    order_id: `order-${id}`,
    owner_account_index: 100 + id,
    initial_base_amount: "1",
    remaining_base_amount: "0.5",
    price,
    order_expiry: 1786233600000,
    transaction_time: 1786147200000 + id,
  };
}

function trade(id: number): LighterTrade {
  return {
    trade_id: id,
    trade_id_str: String(id),
    tx_hash: `0x${id}`,
    type: "trade",
    market_id: 0,
    size: "0.25",
    price: "3500",
    usd_amount: "875",
    ask_id: 10,
    ask_id_str: "10",
    bid_id: 11,
    bid_id_str: "11",
    ask_account_id: 12,
    bid_account_id: 13,
    is_maker_ask: true,
    block_height: 99,
    timestamp: 1786147200000 + id,
    transaction_time: 1786147200000 + id,
  };
}

function accountOrder(): LighterAccountOrder {
  return {
    order_index: UNSAFE_INTEGER,
    client_order_index: UNSAFE_INTEGER_2,
    order_id: String(UNSAFE_INTEGER),
    client_order_id: String(UNSAFE_INTEGER_2),
    market_index: 0,
    owner_account_index: 42,
    initial_base_amount: "100",
    remaining_base_amount: "50",
    filled_base_amount: "50",
    filled_quote_amount: "15000000",
    price: "300000",
    side: "buy",
    type: "limit",
    time_in_force: "good_till_time",
    reduce_only: false,
    order_expiry: 1786233600000,
    status: "open",
    timestamp: 1786147200000,
    created_at: 1786147200000,
    updated_at: 1786147200001,
    transaction_time: 1786147200000,
  };
}

function candle(index: number): LighterCandle {
  return {
    t: 1786147200000 + index * 60_000,
    o: index,
    h: index + 1,
    l: index - 1,
    c: index + 0.5,
    v: index * 2,
    V: index * 2000,
    i: String(index),
  };
}

function previewRow() {
  return {
    previewId: "lighter-preview-1",
    sessionId: "session-1",
    matchHash: "a".repeat(64),
    environment: "rhc",
    accountIndex: 42,
    apiKeyIndex: 7,
    marketIndex: 0,
    side: "buy",
    baseAmountInteger: "10000",
    priceInteger: "300000",
    orderType: "market",
    timeInForce: "immediate-or-cancel",
    reduceOnly: false,
    triggerPriceInteger: null,
    orderExpiryMs: 1893456000000,
    clientOrderIndexPolicy: "vex_assigned_uint48",
    providerVersion: "lighter-preview-v1",
    previewJson: {
      symbol: "ETH",
      marketType: "perp",
      baseAmount: { display: "1", integer: "10000", decimals: 4 },
      price: { display: "3000", integer: "300000", decimals: 2 },
      quoteNotional: { display: "3000", integer: "3000000000", decimals: 6 },
    },
    liveSourceJson: { source: "live_lighter_public_api" },
    createdAt: "2026-08-12T00:00:00.000Z",
    expiresAt: "2030-01-01T00:00:00.000Z",
  } as const;
}

function executionIntentRow(overrides: Record<string, unknown> = {}) {
  return {
    intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
    sessionId: "session-1",
    previewId: "lighter-preview-1",
    protocolExecutionId: null,
    approvalId: null,
    matchHash: "a".repeat(64),
    environment: "rhc",
    accountIndex: 42,
    apiKeyIndex: 7,
    marketIndex: 0,
    side: "buy",
    baseAmountInteger: "10000",
    priceInteger: "300000",
    orderType: "market",
    timeInForce: "immediate-or-cancel",
    reduceOnly: false,
    triggerPriceInteger: null,
    orderExpiryMs: 1893456000000,
    clientOrderIndexPolicy: "vex_assigned_uint48",
    providerVersion: "lighter-preview-v1",
    credentialRefJson: {
      kind: "encrypted_vault_reference",
      environment: "rhc",
      accountIndex: 42,
      apiKeyIndex: 7,
      vaultCredentialId: "lighter/rhc/account-42/api-key-7",
    },
    approvalStatus: "approval_pending",
    executionState: "approval_pending",
    decisionReason: null,
    decidedAt: null,
    nonceReservationId: null,
    nonceValue: null,
    createdAt: "2026-08-12T00:00:01.000Z",
    updatedAt: "2026-08-12T00:00:02.000Z",
    expiresAt: "2030-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function approvalQueueRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "approval-1",
    toolCall: {
      command: "execute_tool",
      args: {
        toolId: "lighter.order.create",
        params: {
          intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
        },
      },
    },
    reasoning: "Lighter order create prepared; approval required.",
    status: "approved",
    sessionId: "session-1",
    toolCallId: "tool-call-1",
    permissionAtEnqueue: "restricted",
    createdAt: "2026-08-12T00:00:03.000Z",
    resolvedAt: "2026-08-12T00:00:04.000Z",
    ...overrides,
  };
}

function approvalIntentAuditRow(overrides: Record<string, unknown> = {}) {
  return {
    approvalId: "approval-1",
    sessionId: "session-1",
    missionRunId: null,
    toolCallId: "tool-call-1",
    actionKind: "external_post",
    riskLevel: "high",
    previewJson: {
      toolName: "order.create",
      namespace: "lighter",
      criticalArgs: {
        orderSummary:
          "Buy 1 ETH at worst acceptable price 3000 (est. notional 3000) on the perpetual market on Robinhood Chain Lighter (rhc); "
          + "immediate-or-cancel; expires 2030-01-01T00:00:00.000Z. Any unfilled remainder is canceled immediately. API acceptance is not final execution.",
        marketSymbol: "ETH",
        marketType: "perp",
        baseAmountDisplay: "1",
        priceDisplay: "3000",
        notionalDisplay: "3000",
        orderExpiryIso: "2030-01-01T00:00:00.000Z",
        toolId: "lighter.order.create",
        intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
        environment: "rhc",
        accountIndex: 42,
        apiKeyIndex: 7,
        marketIndex: 0,
        side: "buy",
        baseAmountInteger: "10000",
        priceInteger: "300000",
        triggerPriceDisplay: null,
        triggerPriceInteger: null,
        orderType: "market",
        timeInForce: "immediate-or-cancel",
        reduceOnly: false,
        previewId: "lighter-preview-1",
        matchHash: "a".repeat(64),
      },
    },
    policyJson: {},
    expiresAt: "2030-01-01T00:00:00.000Z",
    idempotencyKey: null,
    createdAt: "2026-08-12T00:00:03.000Z",
    decidedAt: "2026-08-12T00:00:04.000Z",
    decision: "approved",
    decisionReason: "user approved exact Lighter order create intent",
    executionStatus: "dispatching",
    executionResultHash: null,
    ...overrides,
  };
}

async function callJson(toolId: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
  const handler = LIGHTER_HANDLERS[toolId];
  if (handler === undefined) throw new Error(`missing handler for ${toolId}`);
  const result = await handler(params, READ_CTX);
  expect(result.success, result.output).toBe(true);
  return JSON.parse(result.output) as Record<string, unknown>;
}

async function callFail(toolId: string, params: Record<string, unknown>): Promise<string> {
  const handler = LIGHTER_HANDLERS[toolId];
  if (handler === undefined) throw new Error(`missing handler for ${toolId}`);
  const result = await handler(params, READ_CTX);
  expect(result.success).toBe(false);
  return result.output;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.feePolicy.mockReset().mockReturnValue(null);
  delete process.env.LIGHTER_RHC_READ_ONLY_AUTH_TOKEN;
  delete process.env.LIGHTER_CORE_READ_ONLY_AUTH_TOKEN;
  configureLighterTradingCredentialScopeResolver({
    findSavedScope: async () => null,
    findDefaultScope: async () => null,
  });
  configureLighterManagedTradingReadinessResolver(null);
  configureLighterReadOnlyAccountAuthResolver(null);
  mocks.sessionLock.withSessionControlLock.mockImplementation(async (_sessionId, fn) => fn({}));
  mocks.sessionLock.withSessionControlLocks.mockImplementation(async (_sessionIds, fn) => fn({}));
  // A default live account, because preparation now re-reads the TRADED account
  // to identify the wallet whose capital share governs it. Tests that care about
  // a particular account still override this.
  mocks.client.getAccount.mockResolvedValue({ code: 200, accounts: [ACCOUNT] });
  // Reset the session-wallet ownership lookup to the default account (42); a
  // per-test mockImplementation must not leak into later tests.
  mocks.client.getAccountsByL1Address.mockImplementation(async (_environment: string, input: { readonly l1Address: string }) => ({
    code: 200,
    l1_address: input.l1Address,
    sub_accounts: [{ index: 42, account_type: 0, l1_address: input.l1Address }],
    next_cursor: null,
  }));
  mocks.previewsRepo.findFreshById.mockResolvedValue(previewRow());
  mocks.previewsRepo.findById.mockResolvedValue(previewRow());
  mocks.executionIntentsRepo.findLiveByPreview.mockResolvedValue(null);
  mocks.executionIntentsRepo.createApprovalPendingWith.mockResolvedValue(executionIntentRow());
  mocks.ocoIntentsRepo.findLiveByMatch.mockResolvedValue(null);
  mocks.ocoIntentsRepo.findByIntentId.mockResolvedValue(null);
  mocks.ocoIntentsRepo.findByIntentIdAnySession.mockResolvedValue(null);
  mocks.ocoIntentsRepo.listUnresolved.mockResolvedValue([]);
  mocks.approvalsRepo.getByIdForSession.mockResolvedValue(approvalQueueRow());
  mocks.approvalIntentsRepo.getByApprovalId.mockResolvedValue(approvalIntentAuditRow());
  mocks.onboarding.buildReaders.mockReturnValue({ marker: "onboarding-readers" });
  mocks.lifecycleIntentsRepo.listStreamWatchable.mockResolvedValue([]);
  mocks.lifecycleIntentsRepo.listStatusCandidates.mockResolvedValue([]);
});

describe("Lighter agent read handlers", () => {
  describe.each([
    ["lighter.order.cancel.prepare", "lighter.order.cancel", "cancel_one"],
    ["lighter.order.modify.prepare", "lighter.order.modify", "modify"],
    ["lighter.order.cancelAll.prepare", "lighter.order.cancelAll", "cancel_all"],
    ["lighter.position.close.prepare", "lighter.position.close", "close_position"],
  ])("%s account selection", (toolId, executeId, actionType) => {
    const params = {
      environment: "rhc",
      ...(actionType === "cancel_all" ? {} : { marketId: 0 }),
      ...(actionType === "cancel_one" || actionType === "modify"
        ? { orderId: accountOrder().order_id } : {}),
      ...(actionType === "modify" ? { totalBaseAmountIn: "100", price: "3500" } : {}),
      ...(actionType === "close_position" ? { slippageBps: 100 } : {}),
    };

    beforeEach(() => {
      mocks.client.getAccountActiveOrders.mockResolvedValue({
        code: 200,
        orders: [{ ...accountOrder(), type: "limit", time_in_force: "good-till-time" }],
      });
      mocks.client.getMarkets.mockResolvedValue({ code: 200, order_books: [MARKET] });
      mocks.client.getOrderBookOrders.mockResolvedValue({
        code: 200, total_asks: 0, asks: [], total_bids: 1,
        bids: [{ ...order(1, "3000"), remaining_base_amount: "2" }],
      });
      mocks.lifecycleIntentsRepo.findLiveAccountWideCancel.mockResolvedValue(null);
      mocks.lifecycleIntentsRepo.findLiveOrderTarget.mockResolvedValue(null);
      mocks.lifecycleIntentsRepo.findAnyLiveOrderMutation.mockResolvedValue(null);
      mocks.lifecycleIntentsRepo.createApprovalPendingWith.mockImplementation(async (_db, input) => ({
        ...input, approvalStatus: "approval_pending", executionState: "approval_pending",
      }));
    });

    if (actionType === "close_position") {
      it.each([0, 1, 24, 26, 49, 76, 101, -25, 25.5, "75", null, true, [], {}])("rejects invalid close percent %j before any provider read", async (closePercent) => {
        const result = await requireValue(LIGHTER_HANDLERS[toolId])({ ...params, closePercent }, READ_CTX);
        expect(result).toMatchObject({ success: false });
        expect(result.output).toContain("closePercent must be one of 25, 50, 75, or 100");
        expect(mocks.client.getAccount).not.toHaveBeenCalled();
        expect(mocks.client.getMarkets).not.toHaveBeenCalled();
        expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).not.toHaveBeenCalled();
      });

      it.each([
        { closePercent: 75, amount: "0.9375", integer: "9375" },
        { closePercent: 50, amount: "0.625", integer: "6250" },
        { closePercent: 25, amount: "0.3125", integer: "3125" },
      ])("persists and discloses the exact $closePercent percent amount while binding the full position", async ({ closePercent, amount, integer }) => {
        configureLighterTradingCredentialScopeResolver({
          findSavedScope: async () => ({ environment: "rhc", accountIndex: 42, apiKeyIndex: 7 }),
          listScopes: async () => [{ environment: "rhc", accountIndex: 42, apiKeyIndex: 7 }],
        });
        const result = await executeProtocolTool({ toolId, params: { ...params, closePercent } }, READ_CTX);
        expect(result.success, result.output).toBe(true);
        expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
          requestedBaseAmountInteger: integer, requestedSide: "sell", reduceOnly: true,
          providerSnapshotJson: expect.objectContaining({ position: expect.objectContaining({ position: "1.25" }), baseAmount: amount }),
        }));
        const critical = result.preparedActionFollowUp?.approvalPreview?.criticalArgs;
        expect(critical).toMatchObject({ positionAmount: "1.25", baseAmount: amount, baseAmountInteger: integer, reduceOnly: true });
        expect(critical?.summary).toContain(`Close ${amount} ETH from the 1.25 ETH long position`);
        expect(mocks.client.getNextNonce).not.toHaveBeenCalled();
      });
    }

    it("prepares approval with the first saved key when all keys belong to one account", async () => {
      configureLighterTradingCredentialScopeResolver({
        findSavedScope: async () => null,
        listScopes: async (environment) => [
          { environment, accountIndex: 42, apiKeyIndex: 7 },
          { environment, accountIndex: 42, apiKeyIndex: 4 },
        ],
      });

      const result = await executeProtocolTool({ toolId, params }, READ_CTX);

      expect(result.success, result.output).toBe(true);
      expect(result.actionKind).toBe("approval_prepare");
      expect(result.preparedActionFollowUp?.args).toMatchObject({ toolId: executeId });
      expect(result.preparedActionFollowUp?.approvalPreview?.criticalArgs).toMatchObject({
        environment: "rhc", accountIndex: 42, apiKeyIndex: 7,
      });
      expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).toHaveBeenCalledWith(
        {}, expect.objectContaining({
          actionType, accountIndex: 42, apiKeyIndex: 7,
          credentialRefJson: expect.objectContaining({
            environment: "rhc", accountIndex: 42, apiKeyIndex: 7,
            vaultCredentialId: "lighter/rhc/account-42/api-key-7",
          }),
        }),
      );
    });

    it("does not prepare against a saved account when this session has no EVM wallet", async () => {
      configureLighterTradingCredentialScopeResolver({
        findSavedScope: async (environment, accountIndex) =>
          environment === "rhc" && accountIndex === 42
            ? { environment, accountIndex, apiKeyIndex: 7 }
            : null,
        listScopes: async (environment) =>
          environment === "rhc" ? [{ environment, accountIndex: 42, apiKeyIndex: 7 }] : [],
      });

      const result = await executeProtocolTool({ toolId, params }, {
        ...READ_CTX,
        walletResolution: { source: "session", evm: null, solana: null },
      });

      expect(result.success).toBe(false);
      expect(result.output).toContain("No evm wallet is selected for this session");
      expect(mocks.client.getAccountsByL1Address).not.toHaveBeenCalled();
      expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).not.toHaveBeenCalled();
    });

    it("prepares for the selected session wallet when another wallet also has a key", async () => {
      configureLighterTradingCredentialScopeResolver({
        findSavedScope: async (environment, accountIndex) =>
          environment === "rhc" && accountIndex === 42
            ? { environment, accountIndex, apiKeyIndex: 7 }
            : null,
        listScopes: async (environment) =>
          environment === "rhc" ? [
            { environment, accountIndex: 736778, apiKeyIndex: 4 },
            { environment, accountIndex: 42, apiKeyIndex: 7 },
          ] : [],
      });
      const primaryWallet = requireValue(getPrimaryEvmEntry());

      const result = await executeProtocolTool({ toolId, params }, {
        ...READ_CTX,
        walletResolution: {
          source: "session",
          evm: { id: primaryWallet.id, address: primaryWallet.address },
          solana: null,
        },
      });

      expect(result.success, result.output).toBe(true);
      expect(mocks.client.getAccountsByL1Address).toHaveBeenCalled();
      expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).toHaveBeenCalledWith(
        {}, expect.objectContaining({ accountIndex: 42, apiKeyIndex: 7 }),
      );
    });

    it("refuses another wallet's requested Lighter account", async () => {
      configureLighterTradingCredentialScopeResolver({
        findSavedScope: async (environment, accountIndex) =>
          environment === "rhc" && accountIndex === 736778
            ? { environment, accountIndex, apiKeyIndex: 4 }
            : null,
        listScopes: async (environment) =>
          environment === "rhc" ? [
            { environment, accountIndex: 736778, apiKeyIndex: 4 },
            { environment, accountIndex: 42, apiKeyIndex: 7 },
          ] : [],
      });
      const primaryWallet = requireValue(getPrimaryEvmEntry());

      const result = await executeProtocolTool({
        toolId, params: { ...params, accountIndex: 736778 },
      }, {
        ...READ_CTX,
        walletResolution: {
          source: "session",
          evm: { id: primaryWallet.id, address: primaryWallet.address },
          solana: null,
        },
      });

      expect(result.success).toBe(false);
      expect(result.output).toContain("owns Lighter rhc account 42, not the requested account 736778");
      expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).not.toHaveBeenCalled();
    });

    it.each([false, true])("refuses absent or ambiguous accounts before reading provider data (ambiguous=%s)", async (ambiguous) => {
      configureLighterTradingCredentialScopeResolver({
        findSavedScope: async () => null,
        listScopes: async (environment) => ambiguous ? [
          { environment, accountIndex: 42, apiKeyIndex: 7 },
          { environment, accountIndex: 42, apiKeyIndex: 4 },
          { environment, accountIndex: 43, apiKeyIndex: 7 },
        ] : [],
      });

      const output = await callFail(toolId, params);

      expect(output).toContain(ambiguous
        ? "More than one managed Lighter account exists; specify accountIndex."
        : "No managed Lighter account exists in this environment.");
      expect(mocks.client.getAccount).not.toHaveBeenCalled();
      expect(mocks.client.getAccountActiveOrders).not.toHaveBeenCalled();
      expect(mocks.client.getMarkets).not.toHaveBeenCalled();
      expect(mocks.client.getOrderBookOrders).not.toHaveBeenCalled();
      expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).not.toHaveBeenCalled();
    });

    it("honors an explicit account and its saved key despite other configured accounts", async () => {
      configureLighterTradingCredentialScopeResolver({
        findSavedScope: async (environment, accountIndex) =>
          environment === "rhc" && accountIndex === 42
            ? { environment, accountIndex, apiKeyIndex: 4 } : null,
        listScopes: async (environment) => [
          { environment, accountIndex: 43, apiKeyIndex: 7 },
          { environment, accountIndex: 42, apiKeyIndex: 4 },
        ],
      });

      const result = await executeProtocolTool({ toolId, params: { ...params, accountIndex: 42 } }, READ_CTX);

      expect(result.success, result.output).toBe(true);
      expect(result.preparedActionFollowUp?.approvalPreview?.criticalArgs).toMatchObject({
        environment: "rhc", accountIndex: 42, apiKeyIndex: 4,
      });
      expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).toHaveBeenCalledWith(
        {}, expect.objectContaining({ actionType, accountIndex: 42, apiKeyIndex: 4 }),
      );
    });
  });

  it.each([
    ["lighter.order.cancel.prepare", "lighter.order.cancel", "cancel_one"],
    ["lighter.order.modify.prepare", "lighter.order.modify", "modify"],
    ["lighter.order.cancelAll.prepare", "lighter.order.cancelAll", "cancel_all"],
  ])("%s persists exact provider identity and returns the matching approval", async (toolId, executeId, actionType) => {
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) => ({ environment, accountIndex, apiKeyIndex: 7 }),
      listScopes: async (environment) => [{ environment, accountIndex: 42, apiKeyIndex: 7 }],
    });
    const providerOrder = { ...accountOrder(), type: "limit", time_in_force: "good-till-time" };
    mocks.client.getAccountActiveOrders.mockResolvedValue({ code: 200, orders: [providerOrder] });
    mocks.client.getMarkets.mockResolvedValue({ code: 200, order_books: [MARKET] });
    mocks.lifecycleIntentsRepo.findLiveAccountWideCancel.mockResolvedValue(null);
    mocks.lifecycleIntentsRepo.findLiveOrderTarget.mockResolvedValue(null);
    mocks.lifecycleIntentsRepo.findAnyLiveOrderMutation.mockResolvedValue(null);
    mocks.lifecycleIntentsRepo.createApprovalPendingWith.mockImplementationOnce(async (_db, input) => ({
      ...input, approvalStatus: "approval_pending", executionState: "approval_pending",
    }));

    const params = actionType === "cancel_all"
      ? { environment: "rhc", accountIndex: 42 }
      : { environment: "rhc", accountIndex: 42, marketId: 0, orderId: providerOrder.order_id,
        ...(actionType === "modify" ? { totalBaseAmountIn: "100", price: "3500" } : {}) };
    const result = await executeProtocolTool({ toolId, params }, READ_CTX);

    expect(result.success, result.output).toBe(true);
    expect(result.actionKind).toBe("approval_prepare");
    expect(result.preparedActionFollowUp?.args).toMatchObject({ toolId: executeId });
    const critical = result.preparedActionFollowUp?.approvalPreview?.criticalArgs;
    expect(critical).toMatchObject({ environment: "rhc", accountIndex: 42, apiKeyIndex: 7 });
    expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).toHaveBeenCalledWith({}, expect.objectContaining({
      sessionId: READ_CTX.sessionId, environment: "rhc", accountIndex: 42, apiKeyIndex: 7, actionType,
      ...(actionType === "cancel_all" ? {} : { providerOrderId: providerOrder.order_id }),
    }));
    if (actionType === "modify") {
      expect(critical).toMatchObject({ requestedBaseAmountInteger: "1000000", requestedPriceInteger: "350000" });
    }
    expect(mocks.sessionLock.withSessionControlLock).toHaveBeenCalledOnce();
  });

  it("lighter.position.protect persists both exact child previews without trading access", async () => {
    mocks.client.getMarkets.mockResolvedValue({ code: 200, order_books: [MARKET] });
    mocks.client.getMarketDetails.mockResolvedValue({ code: 200, order_book_details: [DETAIL], spot_order_book_details: [] });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200, total_asks: 1, asks: [order(1, "3500.50")], total_bids: 1, bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({ code: 200, accounts: [ACCOUNT] });
    mocks.client.getApiKeys.mockResolvedValue({ code: 200, api_keys: [] });
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    const result = await executeProtocolTool({ toolId: "lighter.position.protect", params: {
      environment: "rhc", accountIndex: 42, marketId: 0, side: "sell", baseAmountIn: "0.25",
      stopLossTriggerPrice: "3400", stopLossPrice: "3300", takeProfitTriggerPrice: "3800",
      takeProfitPrice: "3700", orderExpiryOffsetMinutes: 30,
    } }, READ_CTX);

    expect(result.success, result.output).toBe(true);
    expect(result.preparedActionFollowUp).toBeUndefined();
    expect(JSON.parse(result.output)).toMatchObject({ status: "oco_preview_ready", approvalReady: false });
    expect(mocks.previewsRepo.create).toHaveBeenCalledTimes(2);
    for (const [index, kind, trigger] of [[0, "stop-loss", "340000"], [1, "take-profit", "380000"]] as const) {
      expect(mocks.previewsRepo.create.mock.calls[index]?.[0]).toMatchObject({
        preview: { identity: { orderType: kind, triggerPriceInteger: trigger, baseAmountInteger: "2500", reduceOnly: "1" } },
      });
    }
    expect(mocks.ocoIntentsRepo.createApprovalPendingWith).not.toHaveBeenCalled();
  });

  describe.each(["close_position", "oco"] as const)("%s desk fee preparation", (action) => {
    const now = Date.parse("2026-10-05T12:00:00.000Z");
    const feeLimits = { code: 200, user_tier: "plus", user_tier_name: "Plus", current_maker_fee_tick: 50, current_taker_fee_tick: 50 };
    const systemConfig = {
      code: 200, liquidity_pool_index: 0, staking_pool_index: 0, funding_fee_rebate_account_index: 0,
      market_maker_incentive_account_index: 0, liquidity_pool_cooldown_period: 0, staking_pool_lockup_period: 0,
      max_integrator_perps_maker_fee: 1000, max_integrator_perps_taker_fee: 1000,
      max_integrator_spot_maker_fee: 10000, max_integrator_spot_taker_fee: 10000,
    };
    const authorized = { ...ACCOUNT, approved_integrators: [{
      account_index: 99, name: "VEX", max_perps_maker_fee: 1000, max_perps_taker_fee: 1000,
      max_spot_maker_fee: 2500, max_spot_taker_fee: 2500, approval_expiry: Date.parse("2100-01-01T00:00:00.000Z"),
    }] };
    const auth = vi.fn(async () => ({ token: "read-only-token", accountIndex: 42 }));

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(now);
      clearLighterDeskPrewarm();
      configureLighterOrderPreviewDeps({ deskPrewarm: true });
      onTestFinished(() => {
        clearLighterDeskPrewarm();
        configureLighterDeskPreparationFeeDeps(null);
        configureLighterOrderPreviewDeps(null);
        configureLighterReadOnlyAccountAuthResolver(null);
        vi.useRealTimers();
      });
    });

    function setup(managed = false) {
      vi.clearAllMocks();
      mocks.feePolicy.mockReturnValue(requireValue(resolveLighterFeePolicy("rhc", { enabled: true, accountIndex: 99, l1Address: TEST_EVM_WALLET.address })));
      mocks.client.getMarkets.mockResolvedValue({ code: 200, order_books: [MARKET] });
      mocks.client.getMarketDetails.mockResolvedValue({ code: 200, order_book_details: [DETAIL], spot_order_book_details: [] });
      mocks.client.getOrderBookOrders.mockResolvedValue({
        code: 200, total_asks: 1, asks: [{ ...order(1, "3500.50"), remaining_base_amount: "2" }],
        total_bids: 1, bids: [{ ...order(2, "3499.50"), remaining_base_amount: "2" }],
      });
      mocks.client.getAccount.mockImplementation(async (_env: string, params: { readonly value: number | string }) => ({
        code: 200, accounts: [Number(params.value) === 99 ? { index: 99, l1_address: TEST_EVM_WALLET.address } : authorized],
      }));
      mocks.client.getSystemConfig.mockResolvedValue(systemConfig);
      mocks.client.getAccountLimits.mockResolvedValue(feeLimits);
      mocks.client.getApiKeys.mockResolvedValue({ code: 200, api_keys: [] });
      mocks.lifecycleIntentsRepo.findAnyLiveOrderMutation.mockResolvedValue(null);
      mocks.lifecycleIntentsRepo.createApprovalPendingWith.mockImplementation(async (_db, input) => ({
        ...input, approvalStatus: "approval_pending", executionState: "approval_pending",
      }));
      mocks.previewsRepo.create.mockResolvedValue(undefined);
      configureLighterTradingCredentialScopeResolver({
        findSavedScope: async () => action === "close_position" || managed ? { environment: "rhc", accountIndex: 42, apiKeyIndex: 7 } : null,
        findDefaultScope: async () => null,
      });
      configureLighterReadOnlyAccountAuthResolver(auth);
      if (managed) {
        const stored = new Map<string, LighterOrderPreviewRow>();
        mocks.previewsRepo.create.mockImplementation(async (input: CreateLighterOrderPreviewInput) => {
          const p = input.preview;
          stored.set(p.previewId, {
            integratorFees: p.preview.integratorFees, previewId: p.previewId, sessionId: p.identity.sessionId,
            matchHash: p.matchHash, environment: p.identity.environment,
            accountIndex: Number(p.identity.accountIndex), apiKeyIndex: Number(p.identity.apiKeyIndex),
            marketIndex: Number(p.identity.marketIndex), side: p.identity.side,
            baseAmountInteger: p.identity.baseAmountInteger, priceInteger: p.identity.priceInteger,
            orderType: p.identity.orderType, timeInForce: p.identity.timeInForce, reduceOnly: p.identity.reduceOnly === "1",
            triggerPriceInteger: p.identity.triggerPriceInteger, orderExpiryMs: Number(p.identity.expiryMs),
            clientOrderIndexPolicy: p.identity.clientOrderIndexPolicy, providerVersion: p.identity.providerVersion,
            previewJson: { ...p.preview }, liveSourceJson: input.liveSourceJson,
            createdAt: new Date(now).toISOString(), expiresAt: p.expiresAt,
          });
        });
        mocks.previewsRepo.findFreshById.mockImplementation(async (_session: string, _env: string, id: string) => stored.get(id) ?? null);
        mocks.ocoIntentsRepo.createApprovalPendingWith.mockImplementation(async (_db,
          input: Parameters<typeof import("@vex-agent/db/repos/lighter-oco-execution-intents.js").createApprovalPendingWith>[1],
        ): Promise<LighterOcoExecutionIntentRow> => {
          const p = input.preview;
          return {
            intentId: input.intentId, sessionId: p.identity.sessionId, approvalId: null, matchHash: p.matchHash,
            environment: p.identity.environment, accountIndex: Number(p.identity.accountIndex), apiKeyIndex: Number(p.identity.apiKeyIndex),
            marketIndex: Number(p.identity.marketIndex), side: p.identity.side, baseAmountInteger: p.identity.baseAmountInteger,
            stopLossPreviewId: p.stopLoss.previewId, stopLossMatchHash: p.stopLoss.matchHash,
            stopLossPriceInteger: p.stopLoss.identity.priceInteger, stopLossTriggerPriceInteger: p.stopLoss.identity.triggerPriceInteger,
            takeProfitPreviewId: p.takeProfit.previewId, takeProfitMatchHash: p.takeProfit.matchHash,
            takeProfitPriceInteger: p.takeProfit.identity.priceInteger, takeProfitTriggerPriceInteger: p.takeProfit.identity.triggerPriceInteger,
            integratorFees: p.preview.integratorFees, orderExpiryMs: Number(p.identity.expiryMs),
            clientOrderIndexPolicy: p.stopLoss.identity.clientOrderIndexPolicy, providerVersion: p.identity.providerVersion,
            previewJson: { ...p.preview }, liveSourceJson: input.liveSourceJson, credentialRefJson: input.credentialReadiness.reference,
            approvalStatus: "approval_pending", executionState: "approval_pending", decisionReason: null, decidedAt: null,
            preSubmitRevalidationJson: null, preSubmitRevalidatedAt: null, nonceReservationId: null, nonceValue: null,
            stopLossClientOrderIndex: null, takeProfitClientOrderIndex: null, signerTxHash: null, submittedTxHash: null,
            submitCode: null, submitMessage: null, predictedExecutionTimeMs: null, volumeQuotaRemaining: null,
            providerOutcomeJson: null, providerOutcomeCheckedAt: null, ambiguousReason: null,
            createdAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString(), expiresAt: input.expiresAt,
          };
        });
      }
    }

    async function observe(enabled: boolean, desk = true, expectedSuccess = true) {
      configureLighterDeskPreparationFeeDeps({ deskPreparationFeeSnapshot: enabled });
      const params = action === "close_position"
        ? { environment: "rhc", accountIndex: 42, marketId: 0, slippageBps: 100 }
        : { environment: "rhc", accountIndex: 42, marketId: 0, side: "sell", baseAmountIn: "0.25",
          stopLossTriggerPrice: "3400", stopLossPrice: "3300", takeProfitTriggerPrice: "3800",
          takeProfitPrice: "3700", orderExpiryOffsetMinutes: 30 };
      const result = await executeProtocolTool({ toolId: action === "close_position" ? "lighter.position.close.prepare" : "lighter.position.protect", params }, { ...READ_CTX, ...(desk ? { deskPreparation: true as const } : {}) });
      expect(result.success, result.output).toBe(expectedSuccess);
      return JSON.stringify({
        result,
        previewWrites: mocks.previewsRepo.create.mock.calls,
        intentWrites: mocks.lifecycleIntentsRepo.createApprovalPendingWith.mock.calls,
        ocoIntentWrites: mocks.ocoIntentsRepo.createApprovalPendingWith.mock.calls,
      }).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>");
    }

    const cases = [
      { label: "authorized fees", change: () => undefined },
      { label: "locked vault", change: () => configureLighterReadOnlyAccountAuthResolver(async () => null) },
      { label: "unapproved fresh trader", change: () => mocks.client.getAccount.mockImplementation(async (_env: string, params: { readonly value: number | string }) => ({ code: 200, accounts: [Number(params.value) === 99 ? { index: 99, l1_address: TEST_EVM_WALLET.address } : ACCOUNT] })) },
      { label: "failed fee config", change: () => mocks.client.getSystemConfig.mockRejectedValue(new Error("config down")) },
      { label: "failed first batch", change: () => mocks.client.getOrderBookOrders.mockRejectedValue(new Error("book down")) },
      { label: "wrong account", change: () => mocks.client.getAccount.mockImplementation(async (_env: string, params: { readonly value: number | string }) => ({ code: 200, accounts: [Number(params.value) === 99 ? { index: 99, l1_address: TEST_EVM_WALLET.address } : { ...authorized, index: 43 }] })) },
    ];

    it.each(cases)("keeps cold OFF==ON result and exact preparation writes for $label", async ({ label, change }) => {
      const expectedSuccess = label !== "failed first batch" && label !== "wrong account";
      setup(); change();
      const off = await observe(false, true, expectedSuccess);
      clearLighterDeskPrewarm();
      setup(); change();
      expect(await observe(true, true, expectedSuccess)).toEqual(off);
      expect(mocks.client.getNextNonce).not.toHaveBeenCalled();
      expect(mocks.ocoIntentsRepo.markApprovalDecision).not.toHaveBeenCalled();
    });

    it.each(["authorized fees", "locked vault", "unapproved fresh trader", "failed first batch", "wrong account"])("keeps warm OFF==ON writes for %s", async (label) => {
      const change = requireValue(cases.find((item) => item.label === label)).change;
      const expectedSuccess = label !== "failed first batch" && label !== "wrong account";
      setup(); change();
      const off = await observe(false, true, expectedSuccess);
      setup(); await observe(true);
      setup(); change();
      expect(await observe(true, true, expectedSuccess)).toEqual(off);
    });

    if (action === "oco") {
      it("keeps both managed child previews, intent and exact approval terms equal OFF/cold/warm", async () => {
        setup(true);
        const off = await observe(false);
        expect(JSON.parse(off)).toMatchObject({ result: {
          success: true, preparedActionFollowUp: { approvalPreview: { criticalArgs: {
            accountIndex: 42, apiKeyIndex: 7, baseAmountInteger: "2500", reduceOnly: true,
            groupingType: "one-cancels-the-other", stopLossPriceInteger: "330000", stopLossTriggerPriceInteger: "340000",
            takeProfitPriceInteger: "370000", takeProfitTriggerPriceInteger: "380000",
          } } },
        } });
        expect(mocks.previewsRepo.create).toHaveBeenCalledTimes(2);
        expect(mocks.ocoIntentsRepo.createApprovalPendingWith).toHaveBeenCalledTimes(1);
        setup(true);
        expect(await observe(true)).toEqual(off);
        setup(true);
        expect(await observe(true)).toEqual(off);
        expect(mocks.previewsRepo.create).toHaveBeenCalledTimes(2);
        expect(mocks.ocoIntentsRepo.createApprovalPendingWith).toHaveBeenCalledTimes(1);
        expect(mocks.client.getAccount).toHaveBeenCalledTimes(1);
        expect(mocks.client.getAccountLimits).not.toHaveBeenCalled();
        expect(mocks.client.getSystemConfig).not.toHaveBeenCalled();
        expect(auth).toHaveBeenCalledTimes(1);
        expect(mocks.client.getNextNonce).not.toHaveBeenCalled();
        expect(mocks.ocoIntentsRepo.markApprovalDecision).not.toHaveBeenCalled();
      });
    }

    it("consumes warm fees for the desk only, with a fresh account and a new read-only token", async () => {
      setup();
      const off = await observe(false);
      setup();
      expect(await observe(true)).toEqual(off);
      setup();
      expect(await observe(true)).toEqual(off);
      expect(mocks.client.getSystemConfig).not.toHaveBeenCalled();
      expect(mocks.client.getAccountLimits).not.toHaveBeenCalled();
      expect(mocks.client.getAccount).toHaveBeenCalledTimes(1);
      expect(auth).toHaveBeenCalledTimes(1);
      expect(mocks.client.getAccount).toHaveBeenCalledWith("rhc", action === "close_position"
        ? { by: "index", value: "42" } : { by: "index", value: 42, activeOnly: false }, { fresh: true });
      setup();
      expect(await observe(true, false)).toEqual(off);
      expect(mocks.client.getSystemConfig).toHaveBeenCalledTimes(1);
      expect(mocks.client.getAccountLimits).toHaveBeenCalledTimes(1);
    });
  });

  it("asks a new user only for their desired USDC deposit amount", async () => {
    mocks.onboarding.resolveStatus.mockResolvedValue({
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      walletSettlementUnits: "5000000",
      walletCanAcquireSettlement: true,
      accountExists: false,
      accountIndex: null,
      accountCollateralUnits: "0",
      tradingKeyRegistered: false,
      requiredCollateralUnits: "1000000",
      minimumDepositUnits: "1000000",
      plan: {
        legs: [
          { kind: "approve_settlement_asset", reason: "approval" },
          { kind: "deposit", reason: "first deposit" },
          { kind: "register_trading_key", reason: "secure setup" },
        ],
        ready: false,
        blocked: null,
        depositUnits: "1000000",
        acquireUnits: null,
      },
    });

    const data = await callJson("lighter.account.onboarding.status", {
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
    });

    expect(mocks.onboarding.resolveStatus).toHaveBeenCalledWith(
      { marker: "onboarding-readers" },
      expect.objectContaining({ requiredCollateralUnits: 1_000_000n }),
    );
    expect(data.depositAmountProvided).toBe(false);
    expect(data.fundingRoute).toEqual({
      kind: "ask_for_deposit_amount",
      toolId: null,
      params: null,
    });
    expect(data.userGuidance).toContain("Use this as a concise sample draft");
    expect(data.userGuidance).toContain("Deposit required to activate Lighter trading");
    expect(data.userGuidance).toContain("first USDC deposit");
    expect(data.userGuidance).toContain("Lighter Core trading account");
    expect(data.userGuidance).toContain("Minimum deposit: 1 USDC");
    expect(data.userGuidance).toContain("Available in your wallet: 5 USDC");
    expect(data.userGuidance).toContain("How much USDC would you like to deposit?");
    expect(data.userGuidance).toContain("nothing moves without your confirmation");
    expect(data.userGuidance).toContain("Do not say the deposit alone activates trading");
    expect(data.userGuidance).toContain("do not prepare a deposit until the user supplies the amount");
    expect(data.userGuidance).not.toContain("provide your account index");
    expect(data.userGuidance).not.toContain("choose an API-key index");
  });

  it("drafts the same required-deposit priority with RHC and USDG live values", async () => {
    mocks.onboarding.resolveStatus.mockResolvedValue({
      environment: "rhc",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      walletSettlementUnits: "12000000",
      walletCanAcquireSettlement: false,
      accountExists: false,
      accountIndex: null,
      accountCollateralUnits: "0",
      tradingKeyRegistered: false,
      requiredCollateralUnits: "1000000",
      minimumDepositUnits: "1000000",
      plan: {
        legs: [
          { kind: "approve_settlement_asset", reason: "approval" },
          { kind: "deposit", reason: "first deposit" },
          { kind: "register_trading_key", reason: "secure setup" },
        ],
        ready: false,
        blocked: null,
        depositUnits: "1000000",
        acquireUnits: null,
      },
    });

    const data = await callJson("lighter.account.onboarding.status", {
      environment: "rhc",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
    });

    expect(data.fundingRoute).toEqual({
      kind: "ask_for_deposit_amount",
      toolId: null,
      params: null,
    });
    expect(data.userGuidance).toContain("first USDG deposit");
    expect(data.userGuidance).toContain("Lighter RHC trading account");
    expect(data.userGuidance).toContain("Minimum deposit: 1 USDG");
    expect(data.userGuidance).toContain("Available in your wallet: 12 USDG");
    expect(data.userGuidance).toContain("How much USDG would you like to deposit?");
    expect(data.userGuidance).not.toContain("Lighter Core trading account");
    expect(data.userGuidance).not.toContain("USDC");
  });

  it("routes a known trade shortfall directly to the deposit approval card", async () => {
    mocks.onboarding.resolveStatus.mockResolvedValue({
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      walletSettlementUnits: "2070000",
      walletCanAcquireSettlement: true,
      accountExists: true,
      accountIndex: 42,
      accountCollateralUnits: "1000000",
      tradingKeyRegistered: true,
      requiredCollateralUnits: "2000000",
      minimumDepositUnits: "1000000",
      plan: {
        legs: [
          { kind: "approve_settlement_asset", reason: "approval" },
          { kind: "deposit", reason: "top up" },
        ],
        ready: false,
        blocked: null,
        depositUnits: "1000000",
        acquireUnits: null,
      },
    });

    const data = await callJson("lighter.account.onboarding.status", {
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      amountIn: "2",
    });

    expect(data.fundingAssessment).toMatchObject({
      decision: "prepare_deposit",
      requiredCollateralDisplay: "2 USDC",
      lighterCollateralDisplay: "1 USDC",
      walletSettlementDisplay: "2.07 USDC",
      depositAmountIn: "1",
      depositDisplay: "1 USDC",
    });
    expect(data.fundingRoute).toEqual({
      kind: "prepare_deposit_approval",
      toolId: "lighter.deposit.prepare",
      params: { environment: "core", amountIn: "1" },
    });
    expect(data.userGuidance).toContain("Immediately call lighter.deposit.prepare");
    expect(data.userGuidance).toContain('amountIn "1"');
    expect(data.userGuidance).toContain("Do not ask whether to prepare it");
    expect(data.userGuidance).toContain("approval card is the user's consent");
  });

  it("checks the live market minimum and stops before funding a sub-minimum trade", async () => {
    mocks.client.getMarkets.mockResolvedValue({
      code: 200,
      order_books: [{
        ...MARKET,
        market_id: 16,
        symbol: "SUI-USD",
        min_quote_amount: "10",
      }],
    });
    mocks.onboarding.resolveStatus.mockResolvedValue({
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      walletSettlementUnits: "2070000",
      walletCanAcquireSettlement: true,
      accountExists: true,
      accountIndex: 42,
      accountCollateralUnits: "1000000",
      tradingKeyRegistered: true,
      requiredCollateralUnits: "2000000",
      minimumDepositUnits: "1000000",
      plan: {
        legs: [
          { kind: "approve_settlement_asset", reason: "approval" },
          { kind: "deposit", reason: "top up" },
        ],
        ready: false,
        blocked: null,
        depositUnits: "1000000",
        acquireUnits: null,
      },
    });

    const data = await callJson("lighter.account.onboarding.status", {
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      amountIn: "2",
      marketSymbol: "SUI",
    });

    expect(mocks.client.getMarkets).toHaveBeenCalledWith("core", { filter: "all" });
    expect(data.tradeMinimumAssessment).toEqual({
      decision: "below_lighter_trade_minimum",
      marketId: 16,
      marketSymbol: "SUI-USD",
      requestedTradeDisplay: "2 USDC",
      minimumTradeDisplay: "10 USDC",
      combinedAvailableDisplay: "3.07 USDC",
      combinedBalanceMeetsMinimum: false,
    });
    expect(data.fundingRoute).toEqual({
      kind: "show_below_lighter_trade_minimum",
      toolId: null,
      params: null,
    });
    expect(data.userGuidance).toContain("Do not prepare a deposit or approval card");
    expect(data.userGuidance).toContain("requested trade 2 USDC");
    expect(data.userGuidance).toContain("Lighter market minimum 10 USDC");
    expect(data.userGuidance).toContain("current Lighter collateral 1 USDC");
    expect(data.userGuidance).toContain("Vex wallet USDC 2.07 USDC");
    expect(data.userGuidance).toContain("combined available USDC 3.07 USDC");
    expect(data.userGuidance).toContain("combined are also below the venue minimum");
  });

  it("reports both live balances and stops when wallet USDC cannot cover the deposit", async () => {
    mocks.onboarding.resolveStatus.mockResolvedValue({
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      walletSettlementUnits: "250000",
      walletCanAcquireSettlement: true,
      accountExists: true,
      accountIndex: 42,
      accountCollateralUnits: "1000000",
      tradingKeyRegistered: true,
      requiredCollateralUnits: "2000000",
      minimumDepositUnits: "1000000",
      plan: {
        legs: [
          { kind: "acquire_settlement_asset", reason: "acquire" },
          { kind: "approve_settlement_asset", reason: "approval" },
          { kind: "deposit", reason: "top up" },
        ],
        ready: false,
        blocked: null,
        depositUnits: "1000000",
        acquireUnits: "750000",
      },
    });

    const data = await callJson("lighter.account.onboarding.status", {
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      amountIn: "2",
    });

    expect(data.fundingAssessment).toMatchObject({
      decision: "insufficient_wallet_settlement_asset",
      requiredCollateralDisplay: "2 USDC",
      lighterCollateralDisplay: "1 USDC",
      walletSettlementDisplay: "0.25 USDC",
      depositDisplay: "1 USDC",
      walletDepositShortfallDisplay: "0.75 USDC",
    });
    expect(data.fundingRoute).toEqual({
      kind: "show_insufficient_balance",
      toolId: null,
      params: null,
    });
    expect(data.userGuidance).toContain("Do not prepare a deposit");
    expect(data.userGuidance).toContain("other wallet assets are not counted");
    expect(data.userGuidance).toContain("ETH is reported only for network fees");
  });

  it("stops before approval when the exact top-up is below Lighter's live minimum", async () => {
    mocks.onboarding.resolveStatus.mockResolvedValue({
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      walletSettlementUnits: "50000000",
      walletCanAcquireSettlement: true,
      accountExists: true,
      accountIndex: 42,
      accountCollateralUnits: "1500000",
      tradingKeyRegistered: true,
      requiredCollateralUnits: "2000000",
      minimumDepositUnits: "1000000",
      plan: {
        legs: [],
        ready: false,
        blocked: "Required top-up 500000 base units is below Lighter's live minimum deposit 1000000 base units.",
        depositUnits: null,
        acquireUnits: null,
      },
    });

    const data = await callJson("lighter.account.onboarding.status", {
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      amountIn: "2",
    });

    expect(data.fundingAssessment).toMatchObject({
      decision: "below_lighter_deposit_minimum",
      requiredCollateralDisplay: "2 USDC",
      lighterCollateralDisplay: "1.5 USDC",
      walletSettlementDisplay: "50 USDC",
      combinedSettlementDisplay: "51.5 USDC",
      collateralShortfallDisplay: "0.5 USDC",
      minimumDepositDisplay: "1 USDC",
      depositAmountIn: null,
      depositDisplay: null,
    });
    expect(data.fundingRoute).toEqual({
      kind: "show_below_lighter_minimum",
      toolId: null,
      params: null,
    });
    expect(data.userGuidance).toContain("Do not prepare a deposit");
    expect(data.userGuidance).toContain("do not round the top-up upward");
    expect(data.userGuidance).toContain("combined USDC 51.5 USDC");
    expect(data.userGuidance).toContain("Lighter minimum deposit 1 USDC");
  });

  it("preserves provider key registration while reporting managed access separately", async () => {
    mocks.onboarding.resolveStatus.mockResolvedValue({
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      walletSettlementUnits: "0",
      walletCanAcquireSettlement: false,
      accountExists: true,
      accountIndex: 42,
      accountCollateralUnits: "1000000",
      tradingKeyRegistered: true,
      requiredCollateralUnits: "1000000",
      minimumDepositUnits: "1000000",
      plan: {
        legs: [],
        ready: true,
        blocked: null,
        depositUnits: null,
        acquireUnits: null,
      },
    });

    const data = await callJson("lighter.account.onboarding.status", {
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
    });

    expect(data.managedTradingAccessActive).toBe(false);
    expect(data.tradingKeyRegistered).toBe(true);
    expect(data.plan).toMatchObject({
      ready: false,
      legs: [{ kind: "reconcile_trading_access" }],
    });
    expect(data.userGuidance).not.toContain("they are ready to trade");
  });

  it("reports ready only when the privileged managed readiness boundary passes", async () => {
    configureLighterManagedTradingReadinessResolver({
      read: vi.fn(async () => ({
        ready: true,
        reason: "ready" as const,
        activeManagedCredential: true,
        durableActivation: true,
        exactPublicKeyMatch: true,
        clientCheckPassed: true,
        nonceSynchronized: true,
        nonceReservable: true,
      })),
    });
    mocks.onboarding.resolveStatus.mockResolvedValue({
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      walletSettlementUnits: "0",
      walletCanAcquireSettlement: false,
      accountExists: true,
      accountIndex: 42,
      accountCollateralUnits: "1000000",
      tradingKeyRegistered: true,
      requiredCollateralUnits: "1000000",
      minimumDepositUnits: "1000000",
      plan: {
        legs: [],
        ready: true,
        blocked: null,
        depositUnits: null,
        acquireUnits: null,
      },
    });

    const data = await callJson("lighter.account.onboarding.status", {
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
    });

    expect(data.managedTradingAccessActive).toBe(true);
    expect(data.managedTradingReadiness).toMatchObject({
      ready: true,
      exactPublicKeyMatch: true,
      clientCheckPassed: true,
      nonceReservable: true,
    });
    expect(data.plan).toMatchObject({ ready: true, legs: [] });
    // A ready account answers immediately with Vex's own drafted message; the
    // read is not an invitation to fetch markets and balances first.
    expect(data.userGuidance).toContain("ANSWER NOW and CALL NO FURTHER TOOL");
    expect(data.userGuidance).toContain("Your Lighter Core account is ready.");
    // "and nothing else" has to mean it, so the limits note is not appended
    // to this branch the way it is to every other one.
    expect(data.userGuidance).not.toContain("capital share are set by the user");
  });

  it.each(["needs_approval", "ready", "blocked", "wrong-account"] as const)("includes %s fee consent in complete trade readiness", async (status) => {
    mocks.feePolicy.mockReturnValue({ environment: "core", collectorAccountIndex: 999,
      collectorL1Address: "0x" + "2".repeat(40), perpsMakerFee: 1000, perpsTakerFee: 1000,
      spotMakerFee: 2500, spotTakerFee: 2500 });
    const { configureLighterFeeAuthorizationService } = await import("@vex-agent/tools/protocols/lighter/fee-authorization-execution.js");
    const inspect = vi.fn(async () => ({ status: status === "wrong-account" ? "ready" as const : status,
      reason: "Fee authorization check", accountIndex: status === "wrong-account" ? 43 : 42 }));
    const service = { inspect, prepare: vi.fn(), execute: vi.fn(), reconcile: vi.fn() };
    onTestFinished(configureLighterFeeAuthorizationService(service));
    configureLighterManagedTradingReadinessResolver({
      read: vi.fn(async () => ({
        ready: true,
        reason: "ready" as const,
        activeManagedCredential: true,
        durableActivation: true,
        exactPublicKeyMatch: true,
        clientCheckPassed: true,
        nonceSynchronized: true,
        nonceReservable: true,
      })),
    });
    mocks.onboarding.resolveStatus.mockResolvedValue({
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      walletSettlementUnits: "0",
      walletCanAcquireSettlement: false,
      accountExists: true,
      accountIndex: 42,
      accountCollateralUnits: "1000000",
      tradingKeyRegistered: true,
      requiredCollateralUnits: "1000000",
      minimumDepositUnits: "1000000",
      plan: {
        legs: [],
        ready: true,
        blocked: null,
        depositUnits: null,
        acquireUnits: null,
      },
    });

    const data = await callJson("lighter.account.onboarding.status", {
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
    });

    expect(data.managedTradingAccessActive).toBe(true);
    expect(data.managedTradingReadiness).toMatchObject({
      ready: true,
      exactPublicKeyMatch: true,
      clientCheckPassed: true,
      nonceReservable: true,
    });
    expect(data.plan).toMatchObject({ ready: true, legs: [] });
    expect(data.readyToTrade).toBe(status === "ready");
    expect(inspect).toHaveBeenCalledTimes(1);
    if (status === "needs_approval") {
      expect(data.tradingAccessRoute).toEqual({ kind: "prepare_fee_authorization_approval",
        toolId: "lighter.fees.approve.prepare", params: { environment: "core" } });
      expect(data.userGuidance).toContain("lighter.fees.approve.prepare");
    } else if (status !== "ready") {
      expect(data.tradingAccessRoute).toMatchObject({ kind: "fee_authorization_blocked" });
    }
    expect(service.prepare).not.toHaveBeenCalled();
    expect(service.execute).not.toHaveBeenCalled();
  });

  it("routes a funded Robinhood Chain account directly to local credential approval preparation", async () => {
    const readManagedReadiness = vi.fn(async () => ({
      ready: false,
      reason: "active_managed_credential_missing" as const,
      activeManagedCredential: false,
      durableActivation: false,
      exactPublicKeyMatch: false,
      clientCheckPassed: false,
      nonceSynchronized: false,
      nonceReservable: false,
    }));
    configureLighterManagedTradingReadinessResolver({ read: readManagedReadiness });
    mocks.onboarding.resolveStatus.mockResolvedValue({
      environment: "rhc",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      walletSettlementUnits: "948401",
      walletCanAcquireSettlement: false,
      accountExists: true,
      accountIndex: 42,
      accountCollateralUnits: "1000000",
      tradingKeyRegistered: false,
      requiredCollateralUnits: "1000000",
      minimumDepositUnits: "1000000",
      plan: {
        legs: [{ kind: "register_trading_key", reason: "secure setup" }],
        ready: false,
        blocked: null,
        depositUnits: null,
        acquireUnits: null,
      },
    });

    const data = await callJson("lighter.account.onboarding.status", {
      environment: "rhc",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
    });

    expect(readManagedReadiness).toHaveBeenCalledWith("rhc", 42);
    expect(data.managedTradingAccessActive).toBe(false);
    expect(data.tradingAccessRoute).toEqual({
      kind: "prepare_key_registration_approval",
      toolId: "lighter.key.register.prepare",
      params: { environment: "rhc" },
    });
    expect(data.userGuidance).toContain("Immediately call lighter.key.register.prepare");
    expect(data.userGuidance).toContain('environment "rhc"');
    expect(data.userGuidance).toContain("generates and encrypts the credential locally");
    expect(data.userGuidance).toContain("Never call lighter.key.register directly");
  });

  it("routes an unresolved managed nonce to setup recovery instead of reporting ready", async () => {
    configureLighterManagedTradingReadinessResolver({
      read: vi.fn(async () => ({
        ready: false,
        reason: "nonce_not_reservable" as const,
        activeManagedCredential: true,
        durableActivation: true,
        exactPublicKeyMatch: true,
        clientCheckPassed: true,
        nonceSynchronized: true,
        nonceReservable: false,
      })),
    });
    mocks.onboarding.resolveStatus.mockResolvedValue({
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
      walletSettlementUnits: "0",
      walletCanAcquireSettlement: false,
      accountExists: true,
      accountIndex: 42,
      accountCollateralUnits: "1000000",
      tradingKeyRegistered: true,
      requiredCollateralUnits: "1000000",
      minimumDepositUnits: "1000000",
      plan: {
        legs: [],
        ready: true,
        blocked: null,
        depositUnits: null,
        acquireUnits: null,
      },
    });

    const data = await callJson("lighter.account.onboarding.status", {
      environment: "core",
      walletAddress: "0xacee6141f6171491d34699c9266cb06a41faa43c",
    });

    expect(data.managedTradingAccessActive).toBe(false);
    expect(data.managedTradingReadiness).toMatchObject({
      reason: "nonce_not_reservable",
      nonceReservable: false,
    });
    expect(data.plan).toMatchObject({
      ready: false,
      legs: [{ kind: "reconcile_nonce_state" }],
    });
    expect(data.userGuidance).not.toContain("they are ready to trade");
    expect(data.userGuidance).toContain("lighter.order.status");
    expect(data.userGuidance).toContain("lighter.withdraw.status");
    expect(data.userGuidance).toContain("CORE nonce reservation");
    expect(data.userGuidance).toContain("Do not prepare a key registration");
  });

  it("routes key-registration status only through evidence-only reconciliation", async () => {
    const reconcile = vi.fn(async () => ({
      source: "vex_lighter_key_registration" as const,
      status: "active" as const,
      intentId: "lighter-keyreg-1",
      executionState: "active",
      accountIndex: 42,
      apiKeyIndex: 7,
      txHash: "a".repeat(80),
      postRegistrationNonce: "1",
      message: "Registration verified.",
    }));
    const uninstall = configureLighterKeyRegistrationExecutor({
      execute: vi.fn(),
      reconcile,
    });
    try {
      const data = await callJson("lighter.key.register.status", {
        intentId: "lighter-keyreg-1",
      });

      expect(data.status).toBe("active");
      expect(reconcile).toHaveBeenCalledWith({
        sessionId: "session-1",
        intentId: "lighter-keyreg-1",
        walletResolution: READ_CTX.walletResolution,
        walletPolicy: READ_CTX.walletPolicy,
        abortSignal: undefined,
      });
    } finally {
      uninstall();
    }
  });

  it("prepares an approval-gated Lighter order create without signing or submitting", async () => {
    mocks.previewsRepo.findLatestFresh.mockResolvedValueOnce(previewRow());
    mocks.executionIntentsRepo.findLiveByPreview.mockResolvedValueOnce(null);
    mocks.executionIntentsRepo.createApprovalPendingWith.mockResolvedValueOnce(executionIntentRow());

    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.create.prepare"])({
      environment: "rhc",
    }, READ_CTX);

    expect(result.success, result.output).toBe(true);
    expect(mocks.previewsRepo.findLatestFresh).toHaveBeenCalledWith(
      "session-1",
      "rhc",
    );
    expect(mocks.previewsRepo.findFreshById).not.toHaveBeenCalled();
    expect(mocks.executionIntentsRepo.createApprovalPendingWith).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        intentId: expect.stringMatching(/^lighter-exec-/),
        preview: expect.objectContaining({
          previewId: "lighter-preview-1",
          apiKeyIndex: 7,
        }),
        credentialReadiness: expect.objectContaining({
          ready: true,
          reference: expect.objectContaining({
            vaultCredentialId: "lighter/rhc/account-42/api-key-7",
          }),
          nonceScope: {
            environment: "rhc",
            accountIndex: 42,
            apiKeyIndex: 7,
          },
        }),
      }),
    );
    expect(result.preparedActionFollowUp).toEqual({
      toolName: "execute_tool",
      args: {
        toolId: "lighter.order.create",
        params: { intentId: "lighter-exec-00000000-0000-4000-8000-000000000001" },
      },
      expiresAt: "2030-01-01T00:00:00.000Z",
      approvalPreview: {
        toolName: "order.create",
        namespace: "lighter",
        criticalArgs: expect.objectContaining({
          toolId: "lighter.order.create",
          intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
          environment: "rhc",
          accountIndex: 42,
          apiKeyIndex: 7,
          matchHash: "a".repeat(64),
          marketSymbol: "ETH",
          baseAmountDisplay: "1",
          priceDisplay: "3000",
          notionalDisplay: "3000",
          orderExpiryIso: "2030-01-01T00:00:00.000Z",
          orderSummary: expect.stringContaining("Buy 1 ETH at worst acceptable price 3000"),
        }),
      },
    });
    const followUpPreview = (result.preparedActionFollowUp as {
      approvalPreview: { criticalArgs: Record<string, unknown> };
    }).approvalPreview;
    expect(String(followUpPreview.criticalArgs.orderSummary)).toContain(
      "Robinhood Chain Lighter",
    );
    expect(String(followUpPreview.criticalArgs.orderSummary)).toContain(
      "API acceptance is not final execution.",
    );
    const data = JSON.parse(result.output) as Record<string, unknown>;
    expect(data).toMatchObject({
      source: "vex_lighter_local_execution_intent",
      status: "approval_prepared",
      approvalStatus: "approval_pending",
      executionState: "approval_pending",
      approvalUi: {
        surface: "approval_card",
        approveLabel: "Approve and execute trade",
        rejectLabel: "Reject",
      },
    });
    expect(String(data.userGuidance)).toContain("approval card");
    expect(String(data.userGuidance)).toContain("Approve and execute trade");
    expect(String(data.userGuidance)).toContain(
      "do not ask them to type another approval command",
    );
  });

  it.each([
    {
      label: "limit immediate-or-cancel",
      side: "buy" as const,
      orderType: "limit" as const,
      timeInForce: "immediate-or-cancel" as const,
      reduceOnly: false,
      triggerPriceInteger: null,
      summaryText: "Any unfilled remainder is canceled immediately.",
    },
    {
      label: "limit good-till-time",
      side: "buy" as const,
      orderType: "limit" as const,
      timeInForce: "good-till-time" as const,
      reduceOnly: false,
      triggerPriceInteger: null,
      summaryText: "Any unfilled amount may remain open until filled or expired.",
    },
    {
      label: "limit post-only",
      side: "buy" as const,
      orderType: "limit" as const,
      timeInForce: "post-only" as const,
      reduceOnly: false,
      triggerPriceInteger: null,
      summaryText: "This maker-only order is not allowed to take liquidity.",
    },
    {
      label: "stop-loss-limit immediate-or-cancel",
      side: "sell" as const,
      orderType: "stop-loss-limit" as const,
      timeInForce: "immediate-or-cancel" as const,
      reduceOnly: true,
      triggerPriceInteger: "290000",
      summaryText: "after stop-loss-limit trigger 2900",
    },
    {
      label: "stop-loss-limit good-till-time",
      side: "sell" as const,
      orderType: "stop-loss-limit" as const,
      timeInForce: "good-till-time" as const,
      reduceOnly: true,
      triggerPriceInteger: "290000",
      summaryText: "after stop-loss-limit trigger 2900",
    },
    {
      label: "stop-loss-limit post-only",
      side: "sell" as const,
      orderType: "stop-loss-limit" as const,
      timeInForce: "post-only" as const,
      reduceOnly: true,
      triggerPriceInteger: "290000",
      summaryText: "after stop-loss-limit trigger 2900",
    },
    {
      label: "take-profit-limit immediate-or-cancel",
      side: "sell" as const,
      orderType: "take-profit-limit" as const,
      timeInForce: "immediate-or-cancel" as const,
      reduceOnly: true,
      triggerPriceInteger: "330000",
      summaryText: "after take-profit-limit trigger 3300",
    },
    {
      label: "take-profit-limit good-till-time",
      side: "sell" as const,
      orderType: "take-profit-limit" as const,
      timeInForce: "good-till-time" as const,
      reduceOnly: true,
      triggerPriceInteger: "330000",
      summaryText: "after take-profit-limit trigger 3300",
    },
    {
      label: "take-profit-limit post-only",
      side: "sell" as const,
      orderType: "take-profit-limit" as const,
      timeInForce: "post-only" as const,
      reduceOnly: true,
      triggerPriceInteger: "330000",
      summaryText: "after take-profit-limit trigger 3300",
    },
  ])("prepares exact approval binding for $label", async (orderPolicy) => {
    const semanticFields = {
      side: orderPolicy.side,
      orderType: orderPolicy.orderType,
      timeInForce: orderPolicy.timeInForce,
      reduceOnly: orderPolicy.reduceOnly,
      triggerPriceInteger: orderPolicy.triggerPriceInteger,
    };
    const approvedPreview = {
      ...previewRow(),
      ...semanticFields,
    };
    const createdIntent = executionIntentRow(semanticFields);
    mocks.previewsRepo.findLatestFresh.mockResolvedValueOnce(approvedPreview);
    mocks.executionIntentsRepo.findLiveByPreview.mockResolvedValueOnce(null);
    mocks.executionIntentsRepo.createApprovalPendingWith.mockResolvedValueOnce(createdIntent);

    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.create.prepare"])({
      environment: "rhc",
    }, READ_CTX);

    expect(result.success, result.output).toBe(true);
    expect(mocks.executionIntentsRepo.createApprovalPendingWith).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        preview: expect.objectContaining(semanticFields),
      }),
    );
    expect(result.preparedActionFollowUp).toBeDefined();
    expect(validatePreparedActionFollowUp(
      "lighter.order.create.prepare",
      requireValue(result.preparedActionFollowUp),
    ).ok).toBe(true);
    const criticalArgs = (result.preparedActionFollowUp as {
      approvalPreview: { criticalArgs: Record<string, unknown> };
    }).approvalPreview.criticalArgs;
    expect(criticalArgs).toMatchObject({
      ...semanticFields,
      triggerPriceDisplay: orderPolicy.triggerPriceInteger === null
        ? null
        : orderPolicy.triggerPriceInteger.slice(0, -2),
    });
    expect(String(criticalArgs.orderSummary)).toContain(orderPolicy.summaryText);
    expect(mocks.client.getMarketDetails).not.toHaveBeenCalled();
    expect(mocks.client.getApiKeys).not.toHaveBeenCalled();
  });

  it("refuses an unsupported order tuple before creating an approval intent", async () => {
    mocks.previewsRepo.findLatestFresh.mockResolvedValueOnce({
      ...previewRow(),
      orderType: "market",
      timeInForce: "post-only",
    });

    const output = await callFail("lighter.order.create.prepare", {
      environment: "rhc",
    });

    expect(output).toContain("Unsupported Lighter order type and time-in-force combination");
    expect(mocks.executionIntentsRepo.findLiveByPreview).not.toHaveBeenCalled();
    expect(mocks.executionIntentsRepo.createApprovalPendingWith).not.toHaveBeenCalled();
  });

  it("re-emits the approval follow-up for an existing pending Lighter create intent", async () => {
    mocks.previewsRepo.findLatestFresh.mockResolvedValueOnce(previewRow());
    mocks.executionIntentsRepo.findLiveByPreview.mockResolvedValueOnce(executionIntentRow());

    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.create.prepare"])({
      environment: "rhc",
    }, READ_CTX);

    expect(result.success, result.output).toBe(true);
    expect(mocks.executionIntentsRepo.createApprovalPendingWith).not.toHaveBeenCalled();
    expect(result.preparedActionFollowUp).toEqual({
      toolName: "execute_tool",
      args: {
        toolId: "lighter.order.create",
        params: { intentId: "lighter-exec-00000000-0000-4000-8000-000000000001" },
      },
      expiresAt: "2030-01-01T00:00:00.000Z",
      approvalPreview: {
        toolName: "order.create",
        namespace: "lighter",
        criticalArgs: expect.objectContaining({
          toolId: "lighter.order.create",
          intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
          previewId: "lighter-preview-1",
          matchHash: "a".repeat(64),
        }),
      },
    });
    const data = JSON.parse(result.output) as Record<string, unknown>;
    expect(data).toMatchObject({
      source: "vex_lighter_local_execution_intent",
      status: "approval_prepared_existing",
      approvalStatus: "approval_pending",
      executionState: "approval_pending",
      intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
      approvalUi: {
        surface: "approval_card",
        approveLabel: "Approve and execute trade",
        rejectLabel: "Reject",
      },
    });
    expect(String(data.userGuidance)).toContain("approval card");
  });

  it("refuses raw secret-shaped credential references during create preparation", async () => {
    mocks.previewsRepo.findFreshById.mockResolvedValueOnce(previewRow());

    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.create.prepare"])({
      environment: "rhc",
      previewId: "lighter-preview-1",
      vaultCredentialId: "0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    }, READ_CTX);

    expect(result.success).toBe(false);
    expect(result.output).toContain("opaque local vault reference");
    expect(result.output).not.toContain("0123456789abcdef");
    expect(mocks.executionIntentsRepo.createApprovalPendingWith).not.toHaveBeenCalled();
  });

  it("keeps lighter.order.create behind the protocol approval gate in restricted mode", async () => {
    const result = await executeProtocolTool({
      toolId: "lighter.order.create",
      params: { intentId: "lighter-exec-00000000-0000-4000-8000-000000000001" },
    }, READ_CTX);

    expect(result).toMatchObject({
      success: false,
      pendingApproval: true,
      actionKind: "external_post",
    });
    expect(mocks.executionIntentsRepo.findByIntentId).not.toHaveBeenCalled();
  });

  it("auto-approves lighter.order.create in full mode - no card, no binding lookup, still session-scoped", async () => {
    mocks.executionIntentsRepo.findByIntentId.mockResolvedValueOnce(executionIntentRow());
    mocks.executionIntentsRepo.markApprovalDecision.mockResolvedValueOnce(executionIntentRow({
      approvalStatus: "approved",
      decisionReason: "auto-approved: session permission is full access",
      decidedAt: "2026-08-12T00:01:00.000Z",
    }));

    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.create"])({
      intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
    }, FULL_CTX);

    // No approval_queue row exists for a full-access call, so nothing to bind
    // against - the binding lookup itself must never run.
    expect(mocks.approvalsRepo.getByIdForSession).not.toHaveBeenCalled();
    expect(mocks.approvalIntentsRepo.getByApprovalId).not.toHaveBeenCalled();
    expect(mocks.executionIntentsRepo.markApprovalDecision).toHaveBeenCalledWith({
      intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
      decision: "approved",
      approvalId: null,
      reason: "auto-approved: session permission is full access",
    });
    // Same terminal state the approved-restricted-mode test below hits: reaches
    // the signer-dependency boundary having never required a Vex approval card.
    expect(result.pendingApproval).not.toBe(true);
    expect(result.success).toBe(false);
    expect(result.output).toContain("live order create dependencies are unavailable");
  });

  it("still refuses a full-mode lighter.order.create for an intent nothing prepared", async () => {
    // Full access removes the human-approval requirement; it does not let a
    // model fabricate an intent id and skip preparation entirely.
    mocks.executionIntentsRepo.findByIntentId.mockResolvedValueOnce(null);
    mocks.ocoIntentsRepo.findByIntentId.mockResolvedValueOnce(null);

    const result = await executeProtocolTool({
      toolId: "lighter.order.create",
      params: { intentId: "lighter-exec-never-prepared" },
    }, FULL_CTX);

    expect(result.success).toBe(false);
    expect(result.pendingApproval).not.toBe(true);
    expect(result.output).toContain("No Lighter order execution intent lighter-exec-never-prepared found");
    expect(mocks.executionIntentsRepo.markApprovalDecision).not.toHaveBeenCalled();
  });

  it("records an approved Lighter create decision but refuses when privileged dependencies are unavailable", async () => {
    mocks.executionIntentsRepo.findByIntentId.mockResolvedValueOnce(executionIntentRow());
    mocks.executionIntentsRepo.markApprovalDecision.mockResolvedValueOnce(executionIntentRow({
      approvalId: "approval-1",
      approvalStatus: "approved",
      decisionReason: "user approved exact Lighter order create intent",
      decidedAt: "2026-08-12T00:01:00.000Z",
    }));

    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.create"])({
      intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
    }, APPROVED_CTX);

    expect(mocks.approvalsRepo.getByIdForSession).toHaveBeenCalledWith(
      "approval-1",
      "session-1",
    );
    expect(mocks.approvalIntentsRepo.getByApprovalId).toHaveBeenCalledWith("approval-1");
    expect(mocks.executionIntentsRepo.markApprovalDecision).toHaveBeenCalledWith({
      intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
      decision: "approved",
      approvalId: "approval-1",
      reason: "user approved exact Lighter order create intent",
    });
    expect(result.success).toBe(false);
    expect(result.output).toContain("live order create dependencies are unavailable");
    expect(result.output).toContain("No order was signed or submitted.");
    expect(result.output).not.toContain("lighter/rhc/account-42/api-key-7");
  });

  it("accepts the exact approval preview the trusted follow-up registry actually stores", async () => {
    // Regression guard: the binding check must agree with the shape
    // `validatePreparedActionFollowUp` canonicalizes and `enqueueApprovalIntent`
    // persists verbatim. Deriving the audit row from the real validator here
    // keeps the fixture from drifting away from that contract again.
    mocks.previewsRepo.findLatestFresh.mockResolvedValueOnce(previewRow());
    mocks.executionIntentsRepo.findLiveByPreview.mockResolvedValueOnce(null);
    mocks.executionIntentsRepo.createApprovalPendingWith.mockResolvedValueOnce(executionIntentRow());

    const prepared = await requireValue(LIGHTER_HANDLERS["lighter.order.create.prepare"])({
      environment: "rhc",
    }, READ_CTX);
    const validated = validatePreparedActionFollowUp(
      "lighter.order.create.prepare",
      requireValue(prepared.preparedActionFollowUp),
    );
    expect(validated.ok, JSON.stringify(validated)).toBe(true);
    if (!validated.ok) return;

    mocks.executionIntentsRepo.findByIntentId.mockResolvedValueOnce(executionIntentRow());
    mocks.approvalIntentsRepo.getByApprovalId.mockResolvedValueOnce(approvalIntentAuditRow({
      previewJson: validated.followUp.approvalPreview,
    }));

    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.create"])({
      intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
    }, APPROVED_CTX);

    expect(result.output).not.toContain("approval record does not match");
    expect(mocks.executionIntentsRepo.markApprovalDecision).toHaveBeenCalled();
  });

  it("reports no unresolved Lighter order intents through lighter.order.status", async () => {
    mocks.executionIntentsRepo.listUnresolved.mockResolvedValueOnce([]);

    const data = await callJson("lighter.order.status", { environment: "rhc" });

    expect(mocks.executionIntentsRepo.listUnresolved).toHaveBeenCalledWith("rhc", 5);
    expect(data).toMatchObject({
      source: "vex_lighter_local_order_repair",
      environment: "rhc",
      checkedIntents: 0,
      stillUnresolved: 0,
    });
  });

  function staleClose(overrides: Partial<LighterOrderLifecycleIntentRow> = {}): LighterOrderLifecycleIntentRow {
    return {
      intentId: `lighter-lifecycle-${"a".repeat(32)}`,
      sessionId: "old-session",
      protocolExecutionId: null,
      approvalId: null,
      matchHash: "b".repeat(64),
      environment: "rhc",
      accountIndex: 42,
      apiKeyIndex: 7,
      actionType: "close_position",
      marketIndex: 0,
      providerOrderId: null,
      requestedBaseAmountInteger: "10000",
      requestedPriceInteger: "297000",
      requestedSide: "sell",
      reduceOnly: true,
      providerSnapshotJson: {},
      credentialRefJson: {
        kind: "encrypted_vault_reference",
        environment: "rhc",
        accountIndex: 42,
        apiKeyIndex: 7,
        vaultCredentialId: "lighter/rhc/account-42/api-key-7",
      },
      approvalStatus: "approved",
      executionState: "approved",
      decisionReason: "auto-approved: session permission is full access",
      decidedAt: "2026-08-19T21:57:01.000Z",
      preSubmitRevalidationJson: null,
      preSubmitRevalidatedAt: null,
      nonceReservationId: null,
      nonceValue: null,
      signerExpiryMs: null,
      signerTxHash: null,
      submittedTxHash: null,
      sendAttemptStartedAt: null,
      submitCode: null,
      submitMessage: null,
      predictedExecutionTimeMs: null,
      volumeQuotaRemaining: null,
      providerOutcomeJson: null,
      providerOutcomeCheckedAt: null,
      ambiguousReason: null,
      createdAt: "2026-08-19T21:57:00.000Z",
      updatedAt: "2026-08-19T21:57:01.000Z",
      expiresAt: "2026-08-19T21:59:00.000Z",
      ...overrides,
    };
  }

  describe("expired position-close preparation", () => {
    function prepareClose(context: ProtocolExecutionContext = FULL_CTX) {
      return requireValue(LIGHTER_HANDLERS["lighter.position.close.prepare"])({
        environment: "rhc",
        accountIndex: 42,
        marketId: 0,
        slippageBps: 100,
      }, context);
    }

    beforeEach(async () => {
      configureLighterTradingCredentialScopeResolver({
        findSavedScope: async (environment, accountIndex) =>
          environment === "rhc" && accountIndex === 42
            ? { environment, accountIndex, apiKeyIndex: 7 }
            : null,
        listScopes: async (environment) =>
          environment === "rhc" ? [{ environment, accountIndex: 42, apiKeyIndex: 7 }] : [],
      });
      mocks.client.getMarkets.mockResolvedValue({ code: 200, order_books: [MARKET] });
      mocks.client.getOrderBookOrders.mockResolvedValue({
        code: 200,
        total_asks: 0,
        asks: [],
        total_bids: 1,
        bids: [{ ...order(1, "3000"), remaining_base_amount: "2" }],
      });
      const { isSafelyExpirablePreSubmit } = await vi.importActual<
        typeof import("@vex-agent/db/repos/lighter-order-lifecycle-intents.js")
      >("@vex-agent/db/repos/lighter-order-lifecycle-intents.js");
      mocks.lifecycleIntentsRepo.isSafelyExpirablePreSubmit.mockReset().mockImplementationOnce(isSafelyExpirablePreSubmit);
      mocks.lifecycleIntentsRepo.expireStalePreSubmitWith.mockReset();
      mocks.lifecycleIntentsRepo.createApprovalPendingWith.mockReset();
      const executeClose = vi.spyOn(
        await import("@vex-agent/tools/protocols/lighter/order-lifecycle.js"),
        "executeApprovedLighterClosePosition",
      );
      onTestFinished(() => {
        try {
          expect(executeClose).not.toHaveBeenCalled();
        } finally {
          executeClose.mockRestore();
        }
      });
    });

    it.each([
      { executionState: "approved", approvalId: "old-approval" },
      { executionState: "pre_submit_revalidated", approvalId: "old-approval" },
      { executionState: "approved", approvalId: null },
      { executionState: "pre_submit_revalidated", approvalId: null },
    ] as const)("atomically replaces evidence-free $executionState with approvalId=$approvalId", async ({ executionState, approvalId }) => {
      const stale = staleClose({
        executionState,
        approvalId,
        decisionReason: approvalId === null
          ? "auto-approved: session permission is full access"
          : "user approved exact reduce-only Lighter position close",
        ...(executionState === "pre_submit_revalidated" ? {
          preSubmitRevalidationJson: { position: { marketIndex: 0, position: "1" } },
          preSubmitRevalidatedAt: "2026-08-19T21:57:02.000Z",
        } : {}),
      });
      mocks.lifecycleIntentsRepo.findAnyLiveOrderMutation.mockResolvedValueOnce(stale);
      mocks.lifecycleIntentsRepo.expireStalePreSubmitWith.mockResolvedValueOnce({
        ...stale,
        executionState: "expired",
      });
      const transaction = {};
      let underBothSessionLocks = false;
      mocks.sessionLock.withSessionControlLocks.mockImplementationOnce(async (_sessionIds, fn) => {
        underBothSessionLocks = true;
        try {
          return await fn(transaction);
        } finally {
          underBothSessionLocks = false;
        }
      });
      mocks.lifecycleIntentsRepo.createApprovalPendingWith.mockImplementationOnce(async (db, input: CreateLighterOrderLifecycleIntentInput) => {
        expect(underBothSessionLocks).toBe(true);
        expect(db).toBe(transaction);
        expect(mocks.lifecycleIntentsRepo.expireStalePreSubmitWith).toHaveBeenCalledWith(transaction, {
          intentId: stale.intentId,
          sessionId: stale.sessionId,
          matchHash: stale.matchHash,
          environment: "rhc",
          accountIndex: 42,
          actionType: "close_position",
          marketIndex: 0,
          providerOrderId: null,
        });
        return staleClose({
          ...input,
          approvalId: null,
          approvalStatus: "approval_pending",
          executionState: "approval_pending",
          decisionReason: null,
          decidedAt: null,
        });
      });

      const result = await prepareClose(approvalId === null ? FULL_CTX : READ_CTX);

      expect(result.success, result.output).toBe(true);
      const fresh = requireValue(mocks.lifecycleIntentsRepo.createApprovalPendingWith.mock.calls[0]?.[1]) as CreateLighterOrderLifecycleIntentInput;
      expect(fresh.intentId).not.toBe(stale.intentId);
      expect(fresh.sessionId).toBe("session-1");
      expect(Date.parse(fresh.expiresAt)).toBeGreaterThan(Date.now());
      expect(JSON.parse(result.output)).toMatchObject({
        status: "approval_prepared",
        intentId: fresh.intentId,
        approvalStatus: "approval_pending",
        executionState: "approval_pending",
        expiresAt: fresh.expiresAt,
      });
      expect(result.preparedActionFollowUp).toMatchObject({
        args: { toolId: "lighter.position.close", params: { intentId: fresh.intentId } },
        expiresAt: fresh.expiresAt,
      });
      expect(mocks.sessionLock.withSessionControlLocks).toHaveBeenCalledWith(
        ["old-session", "session-1"],
        expect.any(Function),
      );
      expect(mocks.lifecycleIntentsRepo.expireStalePreSubmitWith).toHaveBeenCalledOnce();
      expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).toHaveBeenCalledOnce();
    });

    it("keeps the exact close blocked when its retirement compare-and-swap loses", async () => {
      const stale = staleClose();
      mocks.lifecycleIntentsRepo.findAnyLiveOrderMutation.mockResolvedValueOnce(stale);
      mocks.lifecycleIntentsRepo.expireStalePreSubmitWith.mockResolvedValueOnce(null);

      const result = await prepareClose();

      expect(result.success).toBe(false);
      expect(result.output).toContain(stale.intentId);
      expect(result.output).toContain("lighter.order.status");
      expect(result.preparedActionFollowUp).toBeUndefined();
      expect(mocks.sessionLock.withSessionControlLocks).toHaveBeenCalledWith(
        ["old-session", "session-1"],
        expect.any(Function),
      );
      expect(mocks.lifecycleIntentsRepo.expireStalePreSubmitWith).toHaveBeenCalledOnce();
      expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).not.toHaveBeenCalled();
    });

    it("keeps the exact close blocked when a send attempt exists despite its approved state", async () => {
      const stale = staleClose({ sendAttemptStartedAt: "2026-08-19T21:57:02.000Z" });
      mocks.lifecycleIntentsRepo.findAnyLiveOrderMutation.mockResolvedValueOnce(stale);

      const result = await prepareClose();

      expect(result.success).toBe(false);
      expect(result.output).toContain(stale.intentId);
      expect(result.output).toContain("lighter.order.status");
      expect(result.preparedActionFollowUp).toBeUndefined();
      expect(mocks.sessionLock.withSessionControlLocks).not.toHaveBeenCalled();
      expect(mocks.lifecycleIntentsRepo.expireStalePreSubmitWith).not.toHaveBeenCalled();
      expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).not.toHaveBeenCalled();
    });
  });

  it("retires an expired approved close that never reached nonce reservation, under its session lock", async () => {
    const { isSafelyExpirablePreSubmit } = await vi.importActual<
      typeof import("@vex-agent/db/repos/lighter-order-lifecycle-intents.js")
    >("@vex-agent/db/repos/lighter-order-lifecycle-intents.js");
    mocks.lifecycleIntentsRepo.isSafelyExpirablePreSubmit.mockImplementationOnce(isSafelyExpirablePreSubmit);
    mocks.executionIntentsRepo.listUnresolved.mockResolvedValueOnce([]);
    const stale = staleClose();
    mocks.lifecycleIntentsRepo.listStatusCandidates.mockResolvedValueOnce([stale]);
    mocks.lifecycleIntentsRepo.expireStalePreSubmitWith.mockResolvedValueOnce({ ...stale, executionState: "expired" });

    const data = await callJson("lighter.order.status", { environment: "rhc" });

    expect(mocks.sessionLock.withSessionControlLock).toHaveBeenCalledWith(stale.sessionId, expect.any(Function));
    expect(mocks.lifecycleIntentsRepo.expireStalePreSubmitWith).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ intentId: stale.intentId, actionType: "close_position" }),
    );
    expect(data).toMatchObject({ checkedIntents: 1, stillUnresolved: 0 });
    expect((data.reports as Record<string, unknown>[])[0]).toMatchObject({
      kind: "lifecycle_action",
      stateBefore: "approved",
      stateAfter: "expired",
      resolution: "stale_pre_submit_retired",
    });
  });

  it("does not hide an expired approved close whose guarded retirement refuses", async () => {
    const { isSafelyExpirablePreSubmit } = await vi.importActual<
      typeof import("@vex-agent/db/repos/lighter-order-lifecycle-intents.js")
    >("@vex-agent/db/repos/lighter-order-lifecycle-intents.js");
    mocks.lifecycleIntentsRepo.isSafelyExpirablePreSubmit.mockImplementationOnce(isSafelyExpirablePreSubmit);
    mocks.executionIntentsRepo.listUnresolved.mockResolvedValueOnce([]);
    mocks.lifecycleIntentsRepo.listStatusCandidates.mockResolvedValueOnce([staleClose()]);
    mocks.lifecycleIntentsRepo.expireStalePreSubmitWith.mockResolvedValueOnce(null);

    const data = await callJson("lighter.order.status", { environment: "rhc" });

    expect(mocks.lifecycleIntentsRepo.listStatusCandidates).toHaveBeenCalledWith("rhc", 5);
    expect(data).toMatchObject({ checkedIntents: 1, stillUnresolved: 1 });
    expect((data.reports as Record<string, unknown>[])[0]).toMatchObject({
      kind: "lifecycle_action",
      actionType: "close_position",
      stateBefore: "approved",
      stateAfter: "approved",
      resolution: "stale_pre_submit",
    });
  });

  it("unblocks a consumed nonce reservation through lighter.order.status without guessing the outcome", async () => {
    mocks.executionIntentsRepo.listUnresolved.mockResolvedValueOnce([
      executionIntentRow({
        approvalStatus: "approved",
        executionState: "submitted",
        nonceReservationId: "lighter-order:lighter-exec-00000000-0000-4000-8000-000000000001",
        nonceValue: "1200",
        clientOrderIndex: "123456",
        signerTxHash: "0xsigner",
        submittedTxHash: "0xsubmitted",
        submittedAt: "2026-08-12T00:00:05.000Z",
        signedAt: "2026-08-12T00:00:04.000Z",
        ambiguousReason: null,
      }),
    ]);
    mocks.client.getNextNonce.mockResolvedValueOnce({ code: 200, nonce: 1250 });
    mocks.nonceStateRepo.find.mockResolvedValueOnce({
      environment: "rhc",
      accountIndex: 42,
      apiKeyIndex: 7,
      providerNonce: "1200",
      publicKey: "ab".repeat(20),
      providerTransactionTime: null,
      status: "reserved",
      reservedNonce: "1200",
      reservationId: "lighter-order:lighter-exec-00000000-0000-4000-8000-000000000001",
      source: "live_lighter_public_api",
      observedAt: "2026-08-12T00:00:04.000Z",
      updatedAt: "2026-08-12T00:00:04.000Z",
    });
    mocks.nonceStateRepo.recordExecutionObserved.mockResolvedValueOnce({ status: "observed" });

    const data = await callJson("lighter.order.status", { environment: "rhc" });

    expect(data.checkedIntents).toBe(1);
    const report = requireValue((data.reports as Record<string, unknown>[])[0]);
    expect(report.resolution).toBe("nonce_reset_consumed");
    expect(report.nonceBlockedAfter).toBe(false);
    expect(report.stateAfter).toBe("submitted");
    expect(mocks.nonceStateRepo.recordExecutionObserved).toHaveBeenCalledWith(
      expect.objectContaining({ nonce: 1250 }),
    );
    expect(mocks.executionIntentsRepo.markRepairResolved).not.toHaveBeenCalled();
    expect(mocks.nonceStateRepo.releaseReservation).not.toHaveBeenCalled();
  });

  it("reports exact completed lifecycle close evidence through lighter.order.status", async () => {
    mocks.executionIntentsRepo.findByIntentIdAnySession.mockResolvedValueOnce(null);
    mocks.lifecycleIntentsRepo.findByIntentIdAnySession.mockResolvedValueOnce({
      intentId: `lighter-lifecycle-${"a".repeat(32)}`,
      environment: "rhc",
      accountIndex: 42,
      apiKeyIndex: 7,
      actionType: "close_position",
      marketIndex: 0,
      providerOrderId: null,
      executionState: "completed",
      nonceValue: "9",
      providerOutcomeJson: {
        kind: "lighter_lifecycle_stream_evidence",
        disposition: "closed",
        closeOrder: {
          status: "filled",
          filledBaseAmount: "1.0000",
          filledQuoteAmount: "50.000000",
          remainingBaseAmount: "0",
        },
        resultingPosition: null,
      },
    });

    const data = await callJson("lighter.order.status", {
      environment: "rhc",
      intentId: `lighter-lifecycle-${"a".repeat(32)}`,
    });

    expect(data.checkedIntents).toBe(1);
    expect((data.reports as Record<string, unknown>[])[0]).toMatchObject({
      kind: "lifecycle_action",
      actionType: "close_position",
      resolution: "already_terminal",
      stateAfter: "completed",
      executedAmount: "1.0000",
      remainingAmount: "0",
      averageFillPrice: "50",
      providerStatus: "filled",
    });
  });

  it("refuses approved Lighter create when the approval row targets another intent", async () => {
    mocks.executionIntentsRepo.findByIntentId.mockResolvedValueOnce(executionIntentRow());
    mocks.approvalsRepo.getByIdForSession.mockResolvedValueOnce(approvalQueueRow({
      toolCall: {
        command: "execute_tool",
        args: {
          toolId: "lighter.order.create",
          params: {
            intentId: "lighter-exec-00000000-0000-4000-8000-000000000002",
          },
        },
      },
    }));

    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.create"])({
      intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
    }, APPROVED_CTX);

    expect(result.success).toBe(false);
    expect(result.output).toContain("approval record does not match");
    expect(result.output).toContain("No order was signed or submitted.");
    expect(result.output).not.toContain("lighter/rhc/account-42/api-key-7");
    expect(mocks.executionIntentsRepo.markApprovalDecision).not.toHaveBeenCalled();
  });

  it("refuses a FULL-ACCESS approved resume whose approval row targets another intent (spending-limits rule 8)", async () => {
    // A Full-access card exists now: a spending limit raises one. Resuming it
    // is an approved call, and it must bind to the exact intent as Restricted
    // does - Full access no longer skips the binding when approved.
    mocks.executionIntentsRepo.findByIntentId.mockResolvedValueOnce(executionIntentRow());
    mocks.approvalsRepo.getByIdForSession.mockResolvedValueOnce(approvalQueueRow({
      toolCall: {
        command: "execute_tool",
        args: {
          toolId: "lighter.order.create",
          params: {
            intentId: "lighter-exec-00000000-0000-4000-8000-000000000002",
          },
        },
      },
    }));

    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.create"])({
      intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
    }, { ...FULL_CTX, approved: true, approvalId: "approval-1" });

    expect(mocks.approvalsRepo.getByIdForSession).toHaveBeenCalledWith("approval-1", "session-1");
    expect(result.success).toBe(false);
    expect(result.output).toContain("approval record does not match");
    expect(result.output).toContain("No order was signed or submitted.");
    expect(mocks.executionIntentsRepo.markApprovalDecision).not.toHaveBeenCalled();
  });

  it("refuses a FULL-ACCESS call marked approved that names no approval (spending-limits rule 8)", async () => {
    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.create"])({
      intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
    }, { ...FULL_CTX, approved: true });

    expect(result.success).toBe(false);
    expect(mocks.executionIntentsRepo.markApprovalDecision).not.toHaveBeenCalled();
  });

  it("refuses approved Lighter create when the approval preview no longer matches the intent", async () => {
    mocks.executionIntentsRepo.findByIntentId.mockResolvedValueOnce(executionIntentRow());
    const approvedAudit = approvalIntentAuditRow();
    const approvedPreview = approvedAudit.previewJson as Record<string, unknown>;
    const approvedCriticalArgs = approvedPreview.criticalArgs as Record<string, unknown>;
    mocks.approvalIntentsRepo.getByApprovalId.mockResolvedValueOnce(approvalIntentAuditRow({
      previewJson: {
        ...approvedPreview,
        criticalArgs: {
          ...approvedCriticalArgs,
          matchHash: "b".repeat(64),
        },
      },
    }));

    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.create"])({
      intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
    }, APPROVED_CTX);

    expect(result.success).toBe(false);
    expect(result.output).toContain("approval record does not match");
    expect(result.output).toContain("No order was signed or submitted.");
    expect(result.output).not.toContain("lighter/rhc/account-42/api-key-7");
    expect(mocks.executionIntentsRepo.markApprovalDecision).not.toHaveBeenCalled();
  });

  it("refuses a protective create when the approved trigger integer differs from the intent", async () => {
    mocks.executionIntentsRepo.findByIntentId.mockResolvedValueOnce(executionIntentRow({
      side: "sell",
      priceInteger: "280000",
      orderType: "stop-loss",
      reduceOnly: true,
      triggerPriceInteger: "290000",
    }));
    const approvedAudit = approvalIntentAuditRow();
    const approvedPreview = approvedAudit.previewJson as Record<string, unknown>;
    const approvedCriticalArgs = approvedPreview.criticalArgs as Record<string, unknown>;
    mocks.approvalIntentsRepo.getByApprovalId.mockResolvedValueOnce(approvalIntentAuditRow({
      previewJson: {
        ...approvedPreview,
        criticalArgs: {
          ...approvedCriticalArgs,
          orderSummary: "Sell 1 ETH with a stop-loss trigger at 2900 and execution bound 2800.",
          side: "sell",
          priceDisplay: "2800",
          priceInteger: "280000",
          triggerPriceDisplay: "2900",
          triggerPriceInteger: "290001",
          orderType: "stop-loss",
          reduceOnly: true,
        },
      },
    }));

    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.create"])({
      intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
    }, APPROVED_CTX);

    expect(result.success).toBe(false);
    expect(result.output).toContain("approval record does not match");
    expect(result.output).toContain("No order was signed or submitted.");
    expect(mocks.executionIntentsRepo.markApprovalDecision).not.toHaveBeenCalled();
  });

  it("refuses approved Lighter create when unsigned signer order assembly no longer matches policy", async () => {
    mocks.executionIntentsRepo.findByIntentId.mockResolvedValueOnce(executionIntentRow());
    mocks.executionIntentsRepo.markApprovalDecision.mockResolvedValueOnce(executionIntentRow({
      approvalId: "approval-1",
      approvalStatus: "approved",
      decisionReason: "user approved exact Lighter order create intent",
      decidedAt: "2026-08-12T00:01:00.000Z",
      clientOrderIndexPolicy: "caller_supplied",
    }));

    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.create"])({
      intentId: "lighter-exec-00000000-0000-4000-8000-000000000001",
    }, APPROVED_CTX);

    expect(result.success).toBe(false);
    expect(result.output).toContain("Unsupported Lighter client-order-index policy");
    expect(result.output).not.toContain("lighter/rhc/account-42/api-key-7");
  });

  it("reads system status and config for the requested environment", async () => {
    mocks.client.getStatus.mockResolvedValue({
      status: 200,
      network_id: 4663,
      timestamp: 1786147200000,
    });
    mocks.client.getSystemConfig.mockResolvedValue({
      code: 200,
      message: "ok",
      liquidity_pool_index: 1,
      staking_pool_index: 2,
      funding_fee_rebate_account_index: 3,
      market_maker_incentive_account_index: 4,
      liquidity_pool_cooldown_period: 5,
      staking_pool_lockup_period: 6,
      max_integrator_perps_maker_fee: 7,
      max_integrator_perps_taker_fee: 8,
      max_integrator_spot_maker_fee: 9,
      max_integrator_spot_taker_fee: 10,
    });

    const data = await callJson("lighter.system", { environment: "rhc" });

    expect(mocks.client.getStatus).toHaveBeenCalledWith("rhc");
    expect(mocks.client.getSystemConfig).toHaveBeenCalledWith("rhc");
    expect(data.environment).toBe("rhc");
    expect((data.status as Record<string, unknown>).networkId).toBe(4663);
    expect((data.systemConfig as Record<string, unknown>).liquidityPoolIndex).toBe(1);
  });

  it("lists markets with deterministic ordering, paging, and bounded output", async () => {
    mocks.client.getMarkets.mockResolvedValue({
      code: 200,
      order_books: [
        { ...MARKET, market_id: 56, symbol: "ZK" },
        { ...MARKET, market_id: 2, symbol: "SOL-USD", status: "inactive" },
        { ...MARKET, market_id: 2, symbol: "SOL-USD" },
        { ...MARKET, market_id: 1, symbol: "BTC-USD" },
        MARKET,
      ],
    });

    const data = await callJson("lighter.markets", {
      environment: "core",
      filter: "perp",
      limit: 2,
      page: 1,
    });

    expect(mocks.client.getMarkets).toHaveBeenCalledWith("core", { filter: "perp" });
    expect(data.count).toBe(2);
    expect(data.totalProviderRows).toBe(5);
    expect(data.truncated).toBe(true);
    expect(data.lastPage).toBe(3);
    expect(data.nextPage).toBe(2);
    expect(data.sorting).toEqual({ markets: "active_first_market_id_ascending" });
    expect(data.truncationNote).toContain("Request page 2");
    expect((data.markets as Record<string, unknown>[]).map((market) => market.symbol)).toEqual([
      "ETH-USD",
      "BTC-USD",
    ]);
  });

  it("rejects a market page past the live result set", async () => {
    mocks.client.getMarkets.mockResolvedValue({
      code: 200,
      order_books: [
        MARKET,
        { ...MARKET, market_id: 1, symbol: "BTC-USD" },
        { ...MARKET, market_id: 2, symbol: "SOL-USD" },
      ],
    });

    const output = await callFail("lighter.markets", {
      environment: "core",
      limit: 2,
      page: 10,
    });

    expect(output).toContain("page 10 is past the last page (2)");
    expect(output).toContain("Request page 2 or lower");
  });

  it("gets one market detail and refuses a missing market cleanly", async () => {
    mocks.client.getMarketDetails.mockResolvedValueOnce({
      code: 200,
      order_book_details: [DETAIL],
      spot_order_book_details: [],
    });

    const data = await callJson("lighter.market.get", {
      environment: "rhc",
      marketId: 0,
      filter: "all",
    });

    expect(mocks.client.getMarketDetails).toHaveBeenCalledWith("rhc", { marketId: 0, filter: "all" });
    expect(data.count).toBe(1);
    expect((data.details as Record<string, unknown>[])[0]?.lastTradePrice).toBe(3500);
    expect(data.responseRules).toEqual(expect.arrayContaining([
      expect.stringContaining("Never infer or append asset symbols"),
    ]));

    mocks.client.getMarketDetails.mockResolvedValueOnce({
      code: 200,
      order_book_details: [],
      spot_order_book_details: [],
    });
    const output = await callFail("lighter.market.get", { environment: "rhc", marketId: 999 });
    expect(output).toContain("No Lighter market detail found");
  });

  it("reads public account state by account index without credentials", async () => {
    mocks.client.getAccount.mockResolvedValue({
      code: 200,
      total: 1,
      accounts: [ACCOUNT],
    });

    const data = await callJson("lighter.account.get", {
      environment: "rhc",
      accountIndex: 42,
      activeOnly: true,
    });

    expect(mocks.client.getAccount).toHaveBeenCalledWith("rhc", {
      by: "index",
      value: 42,
      activeOnly: true,
    });
    expect((data.provenance as Record<string, unknown>).authenticated).toBe(false);
    expect(data.count).toBe(1);
    const account = requireValue((data.accounts as Record<string, unknown>[])[0]);
    expect(account.accountIndex).toBe(42);
    expect(account.positionCount).toBe(1);
  });

  it("reads public positions by l1 address", async () => {
    mocks.client.getAccount.mockResolvedValue({
      code: 200,
      total: 1,
      accounts: [ACCOUNT],
    });

    const data = await callJson("lighter.positions", {
      environment: "core",
      walletAddress: "0x1111111111111111111111111111111111111111",
    });

    expect(mocks.client.getAccount).toHaveBeenCalledWith("core", {
      by: "l1_address",
      value: "0x1111111111111111111111111111111111111111",
      activeOnly: undefined,
    });
    const account = requireValue((data.accounts as Record<string, unknown>[])[0]);
    expect(account.count).toBe(1);
    // CONTRACT CHANGE: the provider's row travels UNCHANGED, plus one derived
    // `leverage` object. The raw `initial_margin_fraction` is a percent string
    // ("5.00"), which on its own is not readable as leverage; see
    // `lighter-projectors-margin.test.ts`.
    expect(account.positions).toEqual(
      requireValue(ACCOUNT.positions).map((position) => ({
        ...position,
        leverage: { initialMarginFraction: 500, current: "20.00", marginMode: "cross" },
      })),
    );
  });

  it("rejects ambiguous account lookup params before reaching the client", async () => {
    const output = await callFail("lighter.account.get", {
      environment: "core",
      accountIndex: 42,
      walletAddress: "0x1111111111111111111111111111111111111111",
    });

    expect(output).toContain("Provide either accountIndex or walletAddress, not both");
    expect(mocks.client.getAccount).not.toHaveBeenCalled();
  });

  it("reads authenticated open orders with credential-defaulted account provenance", async () => {
    mocks.client.getAccountActiveOrders.mockResolvedValue({
      code: 200,
      orders: [accountOrder()],
    });

    const data = await callJson("lighter.openOrders", {
      environment: "rhc",
      marketId: 0,
      filter: "perp",
      limit: 1,
    });

    expect(mocks.client.getAccountActiveOrders).toHaveBeenCalledWith("rhc", {
      marketId: 0,
      marketType: "perp",
    }, undefined);
    expect(data.source).toBe("live_lighter_read_only_account_api");
    expect((data.provenance as Record<string, unknown>).authenticated).toBe(true);
    expect((data.provenance as Record<string, unknown>).credentialCapability).toBe("read_only_account_data");
    expect(data.accountIndexSource).toBe("credential");
    const order = requireValue((data.orders as Record<string, unknown>[])[0]);
    expect(order.orderIndex).toBe(String(UNSAFE_INTEGER));
    expect(order.clientOrderIndex).toBe(String(UNSAFE_INTEGER_2));
  });

  it.each(["lighter.openOrders", "lighter.orderHistory", "lighter.trades"])(
    "%s does not read another wallet's saved account from a session without an EVM wallet",
    async (toolId) => {
      configureLighterTradingCredentialScopeResolver({
        findSavedScope: async (environment, accountIndex) =>
          environment === "core" && accountIndex === 42
            ? { environment, accountIndex, apiKeyIndex: 4 }
            : null,
        findDefaultScope: async (environment) =>
          environment === "core" ? { environment, accountIndex: 42, apiKeyIndex: 4 } : null,
      });
      const result = await requireValue(LIGHTER_HANDLERS[toolId])({
        environment: "core",
      }, {
        ...READ_CTX,
        walletResolution: { source: "session", evm: null, solana: null },
      });

      expect(result.success).toBe(false);
      expect(result.output).toContain("No evm wallet is selected for this session");
      expect(mocks.client.getAccountsByL1Address).not.toHaveBeenCalled();
      expect(mocks.client.getAccountActiveOrders).not.toHaveBeenCalled();
      expect(mocks.client.getAccountInactiveOrders).not.toHaveBeenCalled();
      expect(mocks.client.getAccountTrades).not.toHaveBeenCalled();
    },
  );

  it.each(["lighter.openOrders", "lighter.orderHistory", "lighter.trades"])(
    "%s outside a session refuses to guess between several saved accounts",
    async (toolId) => {
      // Two wallets, two accounts: a Studio or MCP read that names neither
      // used to read whichever scope listed first.
      const scopes = [
        { environment: "rhc" as const, accountIndex: 31776, apiKeyIndex: 4 },
        { environment: "rhc" as const, accountIndex: 31824, apiKeyIndex: 4 },
      ];
      configureLighterTradingCredentialScopeResolver({
        findSavedScope: async (environment, accountIndex) =>
          scopes.find((scope) => scope.environment === environment && scope.accountIndex === accountIndex) ?? null,
        findDefaultScope: async (environment) => scopes.find((scope) => scope.environment === environment) ?? null,
        listScopes: async (environment) => scopes.filter((scope) => scope.environment === environment),
      });

      const output = await callFail(toolId, { environment: "rhc" });

      expect(output).toContain("Multiple Lighter rhc trading accounts are configured (accounts 31776, 31824)");
      expect(mocks.client.getAccountActiveOrders).not.toHaveBeenCalled();
      expect(mocks.client.getAccountInactiveOrders).not.toHaveBeenCalled();
      expect(mocks.client.getAccountTrades).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["lighter.openOrders", "getAccountActiveOrders"],
    ["lighter.orderHistory", "getAccountInactiveOrders"],
    ["lighter.trades", "getAccountTrades"],
  ] as const)("%s follows the session wallet instead of the sole saved key", async (toolId, clientMethod) => {
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) =>
        environment === "core" && accountIndex === 42
          ? { environment, accountIndex, apiKeyIndex: 4 }
          : null,
      findDefaultScope: async (environment) =>
        environment === "core" ? { environment, accountIndex: 42, apiKeyIndex: 4 } : null,
    });
    mocks.client.getAccountsByL1Address.mockImplementation(async (_environment: string, input: { readonly l1Address: string }) => ({
      code: 200,
      l1_address: input.l1Address,
      sub_accounts: [{ index: 736778, account_type: 0, l1_address: input.l1Address }],
      next_cursor: null,
    }));
    mocks.client.getAccountActiveOrders.mockResolvedValue({ code: 200, orders: [] });
    mocks.client.getAccountInactiveOrders.mockResolvedValue({ code: 200, orders: [], next_cursor: null });
    mocks.client.getAccountTrades.mockResolvedValue({ code: 200, trades: [], next_cursor: null });
    const primaryWallet = requireValue(getPrimaryEvmEntry());

    const result = await requireValue(LIGHTER_HANDLERS[toolId])({ environment: "core" }, {
      ...READ_CTX,
      walletResolution: {
        source: "session",
        evm: { id: primaryWallet.id, address: primaryWallet.address },
        solana: null,
      },
    });

    expect(result.success, result.output).toBe(true);
    expect(mocks.client[clientMethod]).toHaveBeenCalledWith(
      "core", expect.objectContaining({ accountIndex: 736778 }), undefined,
    );
    expect(JSON.parse(result.output)).toMatchObject({
      accountIndex: 736778, accountIndexSource: "session_wallet",
    });
  });

  it("reads open orders with a read-only token derived from the saved trading key", async () => {
    // Single trading key saved for account 736778, no standalone read-only
    // token. The derived-auth resolver mints a short-lived read-only token so
    // the read hits the live account API instead of falling back to inference.
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) =>
        environment === "core" && accountIndex === 736778
          ? { environment, accountIndex, apiKeyIndex: 4 }
          : null,
      findDefaultScope: async (environment) =>
        environment === "core" ? { environment, accountIndex: 736778, apiKeyIndex: 4 } : null,
      listScopes: async (environment) =>
        environment === "core" ? [{ environment, accountIndex: 736778, apiKeyIndex: 4 }] : [],
    });
    const resolver = vi.fn(async (environment: string, accountIndex: number) =>
      environment === "core" && accountIndex === 736778
        ? { token: "derived-read-only-token", accountIndex }
        : null);
    configureLighterReadOnlyAccountAuthResolver(resolver);
    mocks.client.getAccountActiveOrders.mockResolvedValue({
      code: 200,
      orders: [accountOrder()],
    });

    const data = await callJson("lighter.openOrders", {
      environment: "core",
      marketId: 0,
      filter: "perp",
      limit: 1,
    });

    // The account is resolved from the saved key and the derived token is passed
    // through to the client, which targets that exact account.
    expect(resolver).toHaveBeenCalledWith("core", 736778);
    expect(mocks.client.getAccountActiveOrders).toHaveBeenCalledWith("core", {
      accountIndex: 736778,
      marketId: 0,
      marketType: "perp",
    }, { token: "derived-read-only-token", accountIndex: 736778 });
    expect(data.accountIndex).toBe(736778);
    expect(data.accountIndexSource).toBe("credential");
    expect((data.provenance as Record<string, unknown>).authenticated).toBe(true);
  });

  it("reads authenticated order history for an explicit account", async () => {
    mocks.client.getAccountInactiveOrders.mockResolvedValue({
      code: 200,
      next_cursor: "cursor-1",
      orders: [accountOrder(), { ...accountOrder(), order_id: "2", client_order_id: "3" }],
    });

    const data = await callJson("lighter.orderHistory", {
      environment: "core",
      accountIndex: 42,
      limit: 1,
    });

    expect(mocks.client.getAccountInactiveOrders).toHaveBeenCalledWith("core", {
      accountIndex: 42,
      limit: 1,
    }, undefined);
    expect(data.accountIndexSource).toBe("caller");
    expect(data.accountIndex).toBe(42);
    expect(data.truncated).toBe(true);
    expect(data.nextCursor).toBe("cursor-1");
    expect((data.orders as Record<string, unknown>[])).toHaveLength(1);
  });

  it("reads authenticated account trades with exact trade ids", async () => {
    const unsafeTrade: LighterTrade = {
      ...trade(1),
      trade_id: UNSAFE_INTEGER,
      trade_id_str: String(UNSAFE_INTEGER),
      ask_id: UNSAFE_INTEGER,
      ask_id_str: String(UNSAFE_INTEGER),
      bid_id: UNSAFE_INTEGER_2,
      bid_id_str: String(UNSAFE_INTEGER_2),
    };
    mocks.client.getAccountTrades.mockResolvedValue({
      code: 200,
      next_cursor: "cursor-1",
      trades: [unsafeTrade],
    });

    const data = await callJson("lighter.trades", {
      environment: "rhc",
      accountIndex: 42,
      limit: 1,
    });

    expect(mocks.client.getAccountTrades).toHaveBeenCalledWith("rhc", {
      accountIndex: 42,
      limit: 1,
      sortBy: "timestamp",
    }, undefined);
    expect(data.source).toBe("live_lighter_read_only_account_api");
    const fill = requireValue((data.trades as Record<string, unknown>[])[0]);
    expect(fill.tradeId).toBe(String(UNSAFE_INTEGER));
    expect(fill.tradeIdNumeric).toBeNull();
    expect(fill.askOrderId).toBe(String(UNSAFE_INTEGER));
    expect(fill.bidOrderId).toBe(String(UNSAFE_INTEGER_2));
  });

  it("reads public API-key nonce metadata with bounded rows", async () => {
    mocks.client.getApiKeys.mockResolvedValue({
      code: 200,
      api_keys: [
        {
          account_index: 42,
          api_key_index: 1,
          nonce: 1784732515923,
          public_key: "96432015bb5cb590489b59727a29deeca4a55d6f416cd28c48220ec3572a1fcfe0d6b21b9b1f852a",
          transaction_time: 1784732516903382,
        },
        {
          account_index: 42,
          api_key_index: 2,
          nonce: UNSAFE_INTEGER,
          public_key: "994b3b72a6a10aa0e549653fef776c0b89a29dd127a723b17d42f0b563ee1496ea78262e2899d573",
          transaction_time: UNSAFE_INTEGER,
        },
      ],
    });

    const data = await callJson("lighter.apiKeys.inspect", {
      environment: "rhc",
      accountIndex: 42,
      apiKeyIndex: 255,
      limit: 1,
    });

    expect(mocks.client.getApiKeys).toHaveBeenCalledWith("rhc", {
      accountIndex: 42,
      apiKeyIndex: 255,
    });
    expect(data.source).toBe("live_lighter_public_api");
    expect(data.accountIndex).toBe(42);
    expect(data.apiKeyIndex).toBe(255);
    expect(data.count).toBe(1);
    expect(data.totalProviderRows).toBe(2);
    expect(data.truncated).toBe(true);
    const key = requireValue((data.apiKeys as Record<string, unknown>[])[0]);
    expect(key.apiKeyIndex).toBe(1);
    expect(key.nonce).toBe(1784732515923);
    expect(key.noncePrecision).toBe("safe");
    expect(key.publicKey).toContain("96432015");
  });

  it("refuses API-key metadata without accountIndex before provider reads", async () => {
    const output = await callFail("lighter.apiKeys.inspect", {
      environment: "core",
    });

    expect(output).toBe("Missing required: accountIndex.");
    expect(mocks.client.getApiKeys).not.toHaveBeenCalled();
  });

  it("creates a persisted order preview from live market, order book, and account reads", async () => {
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [DETAIL],
      spot_order_book_details: [],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200,
      total_asks: 1,
      asks: [order(1, "3500.50")],
      total_bids: 1,
      bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({
      code: 200,
      accounts: [ACCOUNT],
    });
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.preview"])({
      environment: "rhc",
      accountIndex: 42,
      apiKeyIndex: 7,
      marketId: 0,
      side: "buy",
      baseAmountIn: "0.25",
      price: "3499.99",
      orderType: "market",
      timeInForce: "immediate-or-cancel",
      reduceOnly: false,
      orderExpiry: Date.now() + 10 * 60 * 1000,
      clientOrderIndexPolicy: "vex_assigned_uint48",
    }, READ_CTX);
    expect(result.success, result.output).toBe(true);
    const data = JSON.parse(result.output) as Record<string, unknown>;

    expect(mocks.client.getMarketDetails).toHaveBeenCalledWith("rhc", {
      marketId: 0,
      filter: "all",
    });
    expect(mocks.client.getOrderBookOrders).toHaveBeenCalledWith("rhc", {
      marketId: 0,
      limit: 10,
    });
    expect(mocks.client.getAccount).toHaveBeenCalledWith("rhc", {
      by: "index",
      value: 42,
      // `false`, since the preview now reasons over the position row's own
      // initial margin fraction and `activeOnly: true` hides a market the
      // account has leverage settings for but no OPEN POSITION on.
      activeOnly: false,
    });
    expect(mocks.previewsRepo.create).toHaveBeenCalledTimes(1);
    const persisted = requireValue(mocks.previewsRepo.create.mock.calls[0])[0] as {
      readonly preview: { readonly matchHash: string };
    };
    expect(persisted.preview.matchHash).toBe(data.matchHash);
    expect(mocks.previewsRepo.findFreshById).toHaveBeenCalledWith(
      "session-1",
      "rhc",
      data.previewId,
    );
    expect(mocks.executionIntentsRepo.createApprovalPendingWith).toHaveBeenCalledTimes(1);
    expect(data.status).toBe("preview_ready");
    expect(data.approvalReady).toBe(true);
    expect(data.nextStep).toBe("review_approval");
    expect(data.nextToolId).toBeNull();
    expect(data.approvalUi).toEqual({
      surface: "approval_card",
      approveLabel: "Approve and execute trade",
      rejectLabel: "Reject",
    });
    expect(data.userGuidance).toContain("approval card");
    expect(data.userGuidance).toContain("do not ask them to prepare it again");
    expect(data.userGuidance).not.toContain("Prepare trade approval button");
    expect(JSON.stringify(data.responseRules)).not.toContain("Prepare trade approval button");
    expect(data.safety).toContain("No signer");
    expect(result.preparedActionFollowUp).toBeDefined();
    expect(validatePreparedActionFollowUp(
      "lighter.order.preview",
      requireValue(result.preparedActionFollowUp),
    ).ok).toBe(true);
    expect(data.previewId).toMatch(/^lop_[0-9a-f]{24}$/);
    expect(data.source).toBe("live_lighter_public_api");
    expect(data.previewSummary).toMatchObject({
      title: "Preview of your Lighter RHC market-buy order",
      columns: ["Parameter", "Value", "Notes"],
      rows: expect.arrayContaining([
        { parameter: "Side", value: "BUY", notes: "market-buy order" },
        { parameter: "Amount", value: "0.25 ETH", notes: "Passes minimum: 0.001 ETH" },
        { parameter: "Worst price", value: "$3,499.99 per ETH", notes: expect.any(String) },
        { parameter: "Quote notional", value: "$874.9975", notes: "0.25 ETH x $3,499.99" },
      ]),
      safety: expect.arrayContaining([
        "Read-only preview. No order was signed, submitted, broadcast, or placed.",
      ]),
    });
    expect(data.responseRules).toContain(
      "Render previewSummary as a Markdown table using its columns and rows. Do not use bullets for the main preview unless the user asks for a shorter summary.",
    );
    expect(data.responseRules).toContain(
      "Do not render raw preview internals such as integer, decimals, display wrappers, booleans, or JSON object fragments unless the user explicitly asks for technical details.",
    );
    expect((data.preview as Record<string, unknown>).symbol).toBe("ETH-USD");
    expect(((data.preview as Record<string, unknown>).baseAmount as Record<string, unknown>).integer).toBe("2500");
    expect(((data.preview as Record<string, unknown>).price as Record<string, unknown>).integer).toBe("349999");
  });

  it.each([
    {
      label: "limit default keep-open",
      side: "buy" as const,
      price: "3499",
      orderType: "limit" as const,
      timeInForce: undefined,
      reduceOnly: false,
      triggerPrice: undefined,
      triggerPriceInteger: "",
    },
    {
      label: "limit immediate-or-cancel",
      side: "buy" as const,
      price: "3499",
      orderType: "limit" as const,
      timeInForce: "immediate-or-cancel" as const,
      reduceOnly: false,
      triggerPrice: undefined,
      triggerPriceInteger: "",
    },
    {
      label: "limit good-till-time",
      side: "buy" as const,
      price: "3499",
      orderType: "limit" as const,
      timeInForce: "good-till-time" as const,
      reduceOnly: false,
      triggerPrice: undefined,
      triggerPriceInteger: "",
    },
    {
      label: "limit post-only",
      side: "buy" as const,
      price: "3499",
      orderType: "limit" as const,
      timeInForce: "post-only" as const,
      reduceOnly: false,
      triggerPrice: undefined,
      triggerPriceInteger: "",
    },
    {
      label: "stop-loss-limit good-till-time",
      side: "sell" as const,
      price: "3300",
      orderType: "stop-loss-limit" as const,
      timeInForce: "good-till-time" as const,
      reduceOnly: true,
      triggerPrice: "3400",
      triggerPriceInteger: "340000",
    },
    {
      label: "take-profit-limit good-till-time",
      side: "sell" as const,
      price: "3550",
      orderType: "take-profit-limit" as const,
      timeInForce: "good-till-time" as const,
      reduceOnly: true,
      triggerPrice: "3600",
      triggerPriceInteger: "360000",
    },
  ])("creates a persisted $label preview from live provider reads", async (orderPolicy) => {
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [DETAIL],
      spot_order_book_details: [],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200,
      total_asks: 1,
      asks: [order(1, "3500.50")],
      total_bids: 1,
      bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({ code: 200, accounts: [ACCOUNT] });
    mocks.client.getApiKeys.mockRejectedValue(new Error("read unavailable"));
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    const data = await callJson("lighter.order.preview", {
      environment: "rhc",
      accountIndex: 42,
      marketId: 0,
      marketType: "perp",
      side: orderPolicy.side,
      baseAmountIn: "0.25",
      price: orderPolicy.price,
      ...(orderPolicy.triggerPrice === undefined
        ? {}
        : { triggerPrice: orderPolicy.triggerPrice }),
      orderType: orderPolicy.orderType,
      ...(orderPolicy.timeInForce === undefined
        ? {}
        : { timeInForce: orderPolicy.timeInForce }),
      reduceOnly: orderPolicy.reduceOnly,
      orderExpiryOffsetMinutes: 30,
    });

    const persisted = requireValue(mocks.previewsRepo.create.mock.calls[0])[0] as {
      readonly preview: {
        readonly identity: Record<string, unknown>;
        readonly preview: {
          readonly price: { readonly role: string };
          readonly triggerPrice: { readonly integer: string | null };
        };
      };
    };
    expect(persisted.preview.identity).toMatchObject({
      side: orderPolicy.side,
      orderType: orderPolicy.orderType,
      timeInForce: orderPolicy.timeInForce ?? "good-till-time",
      reduceOnly: orderPolicy.reduceOnly ? "1" : "0",
      triggerPriceInteger: orderPolicy.triggerPriceInteger,
    });
    expect(persisted.preview.preview.price.role).toBe("limit_price");
    expect(persisted.preview.preview.triggerPrice.integer).toBe(
      orderPolicy.triggerPriceInteger === "" ? null : orderPolicy.triggerPriceInteger,
    );
    expect(data).toMatchObject({
      status: "preview_ready",
      approvalReady: false,
      nextStep: "connect_trading_api_key_before_approval",
    });
    if (orderPolicy.timeInForce === undefined) {
      expect((data.previewSummary as Record<string, unknown>).rows).toEqual(expect.arrayContaining([
        expect.objectContaining({
          parameter: "Order behavior",
          value: "Keep open",
        }),
      ]));
    }
    expect(mocks.previewsRepo.create).toHaveBeenCalledTimes(1);
    expect(mocks.executionIntentsRepo.createApprovalPendingWith).not.toHaveBeenCalled();
  });

  it("creates a standalone reduce-only perpetual stop-loss preview with no silent partial order", async () => {
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [DETAIL],
      spot_order_book_details: [],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200,
      total_asks: 1,
      asks: [order(1, "3500.50")],
      total_bids: 1,
      bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({ code: 200, accounts: [ACCOUNT] });
    mocks.client.getApiKeys.mockRejectedValue(new Error("read unavailable"));
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    const data = await callJson("lighter.order.preview", {
      environment: "rhc",
      accountIndex: 42,
      marketId: 0,
      marketType: "perp",
      side: "sell",
      baseAmountIn: "0.25",
      price: "3300",
      triggerPrice: "3400",
      orderType: "stop-loss",
      timeInForce: "immediate-or-cancel",
      reduceOnly: true,
      orderExpiryOffsetMinutes: 30,
    });

    const persisted = requireValue(mocks.previewsRepo.create.mock.calls[0])[0] as {
      readonly preview: {
        readonly identity: { readonly orderType: string; readonly triggerPriceInteger: string };
        readonly preview: {
          readonly triggerPrice: { readonly display: string };
          readonly price: { readonly role: string };
        };
      };
    };
    expect(persisted.preview.identity).toMatchObject({
      orderType: "stop-loss",
      triggerPriceInteger: "340000",
    });
    expect(persisted.preview.preview.triggerPrice.display).toBe("3400");
    expect(persisted.preview.preview.price.role).toBe("trigger_execution_bound");
    expect(data.approvalReady).toBe(false);
    expect((data.previewSummary as Record<string, unknown>).rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ parameter: "Execution bound", value: "$3,300 per ETH" }),
      expect.objectContaining({ parameter: "Trigger price", value: "$3,400 per ETH" }),
    ]));
  });

  it("creates a standalone reduce-only perpetual take-profit preview", async () => {
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [DETAIL],
      spot_order_book_details: [],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200,
      total_asks: 1,
      asks: [order(1, "3500.50")],
      total_bids: 1,
      bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({ code: 200, accounts: [ACCOUNT] });
    mocks.client.getApiKeys.mockRejectedValue(new Error("read unavailable"));
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    const data = await callJson("lighter.order.preview", {
      environment: "rhc",
      accountIndex: 42,
      marketId: 0,
      marketType: "perp",
      side: "sell",
      baseAmountIn: "0.25",
      price: "3550",
      triggerPrice: "3600",
      orderType: "take-profit",
      timeInForce: "immediate-or-cancel",
      reduceOnly: true,
      orderExpiryOffsetMinutes: 30,
    });

    const persisted = requireValue(mocks.previewsRepo.create.mock.calls[0])[0] as {
      readonly preview: {
        readonly identity: { readonly orderType: string; readonly triggerPriceInteger: string };
      };
    };
    expect(persisted.preview.identity).toMatchObject({
      orderType: "take-profit",
      triggerPriceInteger: "360000",
    });
    expect((data.previewSummary as Record<string, unknown>).rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ parameter: "Execution bound", value: "$3,550 per ETH" }),
      expect.objectContaining({ parameter: "Trigger price", value: "$3,600 per ETH" }),
    ]));
  });

  it("refuses incomplete protective intent before any provider read", async () => {
    const missingTrigger = await callFail("lighter.order.preview", {
      environment: "rhc",
      marketId: 0,
      marketType: "perp",
      side: "sell",
      baseAmountIn: "0.25",
      price: "3300",
      orderType: "stop-loss",
      timeInForce: "immediate-or-cancel",
      reduceOnly: true,
      orderExpiryOffsetMinutes: 30,
    });
    expect(missingTrigger).toContain("requires an explicit triggerPrice");

    const notReduceOnly = await callFail("lighter.order.preview", {
      environment: "rhc",
      marketId: 0,
      marketType: "perp",
      side: "sell",
      baseAmountIn: "0.25",
      price: "3300",
      triggerPrice: "3400",
      orderType: "stop-loss",
      timeInForce: "immediate-or-cancel",
      reduceOnly: false,
      orderExpiryOffsetMinutes: 30,
    });
    expect(notReduceOnly).toContain("requires reduceOnly=true");
    expect(mocks.client.getMarketDetails).not.toHaveBeenCalled();
  });

  it.each(["stop-loss-limit", "take-profit-limit"] as const)(
    "refuses omitted %s order behavior before any provider read",
    async (orderType) => {
      const output = await callFail("lighter.order.preview", {
        environment: "rhc",
        accountIndex: 42,
        marketId: 0,
        marketType: "perp",
        side: "sell",
        baseAmountIn: "0.25",
        price: "3300",
        triggerPrice: orderType === "stop-loss-limit" ? "3400" : "3600",
        orderType,
        reduceOnly: true,
        orderExpiryOffsetMinutes: 30,
      });

      expect(output).toContain(`${orderType} requires an explicit timeInForce selection`);
      expect(mocks.client.getMarketDetails).not.toHaveBeenCalled();
      expect(mocks.previewsRepo.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    { orderType: "market", timeInForce: "good-till-time" },
    { orderType: "stop-loss", timeInForce: "good-till-time" },
    { orderType: "take-profit", timeInForce: "post-only" },
  ])("refuses unsupported create-order tuples before provider reads", async (orderPolicy) => {
    const output = await callFail("lighter.order.preview", {
      environment: "rhc",
      accountIndex: 42,
      marketId: 0,
      side: "buy",
      baseAmountIn: "0.25",
      price: "3499.99",
      ...orderPolicy,
      orderExpiryOffsetMinutes: 30,
    });

    expect(output).toContain("Unsupported Lighter order type and time-in-force combination");
    expect(mocks.client.getMarketDetails).not.toHaveBeenCalled();
    expect(mocks.previewsRepo.create).not.toHaveBeenCalled();
  });

  it("creates an order preview from a relative expiry in minutes", async () => {
    const nowMs = 1_786_500_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(nowMs);
    try {
      mocks.client.getMarketDetails.mockResolvedValue({
        code: 200,
        order_book_details: [DETAIL],
        spot_order_book_details: [],
      });
      mocks.client.getOrderBookOrders.mockResolvedValue({
        code: 200,
        total_asks: 1,
        asks: [order(1, "3500.50")],
        total_bids: 1,
        bids: [order(2, "3499.50")],
      });
      mocks.client.getAccount.mockResolvedValue({
        code: 200,
        accounts: [ACCOUNT],
      });
      mocks.previewsRepo.create.mockResolvedValue(undefined);

      const data = await callJson("lighter.order.preview", {
        environment: "rhc",
        accountIndex: 42,
        apiKeyIndex: 7,
        marketId: 0,
        side: "buy",
        baseAmountIn: "0.25",
        price: "3499.99",
        orderType: "market",
        timeInForce: "immediate-or-cancel",
        reduceOnly: false,
        orderExpiryOffsetMinutes: 30,
      });

      expect(mocks.previewsRepo.create).toHaveBeenCalledTimes(1);
      const persisted = requireValue(mocks.previewsRepo.create.mock.calls[0])[0] as {
        readonly preview: {
          readonly identity: {
            readonly expiryMs: string;
            readonly clientOrderIndexPolicy: string;
          };
        };
      };
      expect(persisted.preview.identity.expiryMs).toBe(String(nowMs + 30 * 60 * 1000));
      expect(persisted.preview.identity.clientOrderIndexPolicy).toBe("vex_assigned_uint48");
      expect(data.previewId).toMatch(/^lop_[0-9a-f]{24}$/);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("creates a conversational RHC ETH preview without ids or internal policy params", async () => {
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) =>
        environment === "rhc" && accountIndex === 42
          ? { environment, accountIndex, apiKeyIndex: 7 }
          : null,
      findDefaultScope: async (environment) =>
        environment === "rhc"
          ? { environment, accountIndex: 42, apiKeyIndex: 7 }
          : null,
    });
    mocks.client.getMarkets.mockResolvedValue({
      code: 200,
      order_books: [
        { ...MARKET, market_id: 12, symbol: "BTC-USD", status: "active" },
        { ...MARKET, market_id: 0, symbol: "ETH-USD", status: "active" },
      ],
    });
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [DETAIL],
      spot_order_book_details: [],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200,
      total_asks: 1,
      asks: [order(1, "3500.50")],
      total_bids: 1,
      bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({
      code: 200,
      accounts: [ACCOUNT],
    });
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    const data = await callJson("lighter.order.preview", {
      marketSymbol: "ETH",
      side: "buy",
      baseAmountIn: "0.004",
      price: "3000",
      orderExpiryOffsetMinutes: 30,
    });

    expect(mocks.client.getMarkets).toHaveBeenCalledWith("rhc", { filter: "all" });
    expect(mocks.client.getApiKeys).not.toHaveBeenCalled();
    expect(mocks.client.getMarketDetails).toHaveBeenCalledWith("rhc", {
      marketId: 0,
      filter: "all",
    });
    expect(mocks.client.getAccount).toHaveBeenCalledWith("rhc", {
      by: "index",
      value: 42,
      // `false`, since the preview now reasons over the position row's own
      // initial margin fraction and `activeOnly: true` hides a market the
      // account has leverage settings for but no OPEN POSITION on.
      activeOnly: false,
    });
    const persisted = requireValue(mocks.previewsRepo.create.mock.calls[0])[0] as {
      readonly preview: {
        readonly identity: {
          readonly environment: string;
          readonly accountIndex: string;
          readonly apiKeyIndex: string;
          readonly marketIndex: string;
          readonly clientOrderIndexPolicy: string;
        };
      };
    };
    expect(persisted.preview.identity).toMatchObject({
      environment: "rhc",
      accountIndex: "42",
      apiKeyIndex: "7",
      marketIndex: "0",
      clientOrderIndexPolicy: "vex_assigned_uint48",
    });
    expect(data.previewId).toMatch(/^lop_[0-9a-f]{24}$/);
  });

  it("resolves an explicitly requested spot symbol without falling back to perp", async () => {
    const spotMarket: LighterMarket = {
      ...MARKET,
      symbol: "ETH/USDC",
      market_id: 2048,
      market_type: "spot",
      quote_asset_id: 3,
      taker_fee: "0",
      is_taker_fee_enabled: false,
    };
    const spotDetail: LighterMarketDetail = {
      ...DETAIL,
      ...spotMarket,
    };
    mocks.client.getMarkets.mockResolvedValue({
      code: 200,
      order_books: [
        { ...MARKET, market_id: 0, symbol: "ETH-USD", market_type: "perp" },
        spotMarket,
      ],
    });
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [DETAIL],
      spot_order_book_details: [spotDetail],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200,
      total_asks: 1,
      asks: [order(1, "3500.50")],
      total_bids: 1,
      bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({
      code: 200,
      accounts: [{
        ...ACCOUNT,
        assets: [{
          asset_id: 3,
          symbol: "USDC",
          balance: "10000",
          locked_balance: "0",
        }],
      }],
    });
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    const data = await callJson("lighter.order.preview", {
      environment: "core",
      accountIndex: 42,
      apiKeyIndex: 7,
      marketSymbol: "ETH",
      marketType: "spot",
      side: "buy",
      baseAmountIn: "0.25",
      price: "3499.99",
      orderExpiryOffsetMinutes: 30,
    });

    expect(mocks.client.getMarkets).toHaveBeenCalledWith("core", { filter: "spot" });
    expect(mocks.client.getMarketDetails).toHaveBeenCalledWith("core", {
      marketId: 2048,
      filter: "all",
    });
    expect(data.preview).toMatchObject({
      marketIndex: 2048,
      marketType: "spot",
      symbol: "ETH/USDC",
    });
    expect(data.provenance).toMatchObject({
      requestedMarketType: "spot",
      resolvedMarketType: "spot",
    });
    expect(mocks.previewsRepo.create).toHaveBeenCalledTimes(1);
  });

  it("refuses an exact market id that conflicts with the requested product type", async () => {
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [DETAIL],
      spot_order_book_details: [],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200,
      total_asks: 1,
      asks: [order(1, "3500.50")],
      total_bids: 1,
      bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({ code: 200, accounts: [ACCOUNT] });

    const output = await callFail("lighter.order.preview", {
      environment: "core",
      accountIndex: 42,
      apiKeyIndex: 7,
      marketId: 0,
      marketType: "spot",
      side: "buy",
      baseAmountIn: "0.25",
      price: "3499.99",
      orderExpiryOffsetMinutes: 30,
    });

    expect(output).toContain("marketId 0 is a perp market, not the requested spot market");
    expect(mocks.client.getMarkets).not.toHaveBeenCalled();
    expect(mocks.previewsRepo.create).not.toHaveBeenCalled();
  });

  it("rejects an unsupported preview market type before provider reads", async () => {
    const output = await callFail("lighter.order.preview", {
      environment: "core",
      accountIndex: 42,
      apiKeyIndex: 7,
      marketSymbol: "ETH",
      marketType: "all",
      side: "buy",
      baseAmountIn: "0.25",
      price: "3499.99",
      orderExpiryOffsetMinutes: 30,
    });

    expect(output).toContain("marketType must be perp, spot");
    expect(mocks.client.getMarkets).not.toHaveBeenCalled();
    expect(mocks.previewsRepo.create).not.toHaveBeenCalled();
  });

  it("refuses a requested account the session wallet does not own", async () => {
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) =>
        environment === "core" && accountIndex === 42 ? { environment, accountIndex, apiKeyIndex: 4 } : null,
      listScopes: async (environment) =>
        environment === "core" ? [{ environment, accountIndex: 42, apiKeyIndex: 4 }] : [],
    });
    // The default lookup has this session's wallet owning account 42.
    const output = await callFail("lighter.order.preview", {
      environment: "core",
      accountIndex: 999,
      marketSymbol: "ETH",
      side: "buy",
      baseAmountIn: "0.004",
      price: "3000",
      orderExpiryOffsetMinutes: 30,
    });

    expect(output).toContain("owns Lighter core account 42, not the requested account 999");
    // It refuses before any live market/account read, never signing for an
    // account this session's wallet does not own.
    expect(mocks.client.getMarkets).not.toHaveBeenCalled();
    expect(mocks.previewsRepo.create).not.toHaveBeenCalled();
  });

  it("does not use the sole saved account when the session has no selected EVM wallet", async () => {
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) =>
        environment === "core" && accountIndex === 42
          ? { environment, accountIndex, apiKeyIndex: 4 }
          : null,
      listScopes: async (environment) =>
        environment === "core" ? [{ environment, accountIndex: 42, apiKeyIndex: 4 }] : [],
    });
    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.preview"])({
      environment: "core",
      marketSymbol: "ETH",
      side: "buy",
      baseAmountIn: "0.004",
      price: "3000",
      orderExpiryOffsetMinutes: 30,
    }, {
      ...READ_CTX,
      walletResolution: { source: "session", evm: null, solana: null },
    });

    expect(result.success).toBe(false);
    expect(result.output).toContain("No evm wallet is selected for this session");
    expect(mocks.client.getAccountsByL1Address).not.toHaveBeenCalled();
    expect(mocks.previewsRepo.create).not.toHaveBeenCalled();
  });

  it("does not use the sole saved account when the session wallet is stale", async () => {
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) =>
        environment === "core" && accountIndex === 42
          ? { environment, accountIndex, apiKeyIndex: 4 }
          : null,
      listScopes: async (environment) =>
        environment === "core" ? [{ environment, accountIndex: 42, apiKeyIndex: 4 }] : [],
    });
    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.preview"])({
      environment: "core",
      marketSymbol: "ETH",
      side: "buy",
      baseAmountIn: "0.004",
      price: "3000",
      orderExpiryOffsetMinutes: 30,
    }, {
      ...READ_CTX,
      walletResolution: {
        source: "session",
        evm: { id: "removed-wallet", address: "0x0000000000000000000000000000000000000042" },
        solana: null,
      },
    });

    expect(result.success).toBe(false);
    expect(result.output).toContain("selected for this session is no longer available");
    expect(mocks.client.getAccountsByL1Address).not.toHaveBeenCalled();
    expect(mocks.previewsRepo.create).not.toHaveBeenCalled();
  });

  it("uses the wallet-owned account even when a different account is the only saved scope", async () => {
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) =>
        environment === "core" && accountIndex === 42
          ? { environment, accountIndex, apiKeyIndex: 4 }
          : null,
      listScopes: async (environment) =>
        environment === "core" ? [{ environment, accountIndex: 42, apiKeyIndex: 4 }] : [],
    });
    mocks.client.getAccountsByL1Address.mockImplementation(async (_environment: string, input: { readonly l1Address: string }) => ({
      code: 200,
      l1_address: input.l1Address,
      sub_accounts: [{ index: 736778, account_type: 0, l1_address: input.l1Address }],
      next_cursor: null,
    }));
    mocks.client.getMarkets.mockResolvedValue({
      code: 200,
      order_books: [{ ...MARKET, market_id: 0, symbol: "ETH-USD", status: "active" }],
    });
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200, order_book_details: [DETAIL], spot_order_book_details: [],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200, total_asks: 1, asks: [order(1, "3500.50")], total_bids: 1, bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({
      code: 200, accounts: [{ ...ACCOUNT, index: 736778 }],
    });
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    const primaryWallet = requireValue(getPrimaryEvmEntry());
    const result = await requireValue(LIGHTER_HANDLERS["lighter.order.preview"])({
      environment: "core",
      marketSymbol: "ETH",
      side: "buy",
      baseAmountIn: "0.004",
      price: "3000",
      orderExpiryOffsetMinutes: 30,
    }, {
      ...READ_CTX,
      walletResolution: {
        source: "session",
        evm: { id: primaryWallet.id, address: primaryWallet.address },
        solana: null,
      },
    });
    expect(result.success, result.output).toBe(true);
    const data = JSON.parse(result.output) as Record<string, unknown>;

    expect(mocks.client.getAccount).toHaveBeenCalledWith("core", {
      by: "index", value: 736778, activeOnly: false,
    }, { fresh: true });
    expect(mocks.client.getAccount).not.toHaveBeenCalledWith("core", expect.objectContaining({ value: 42 }));
    expect(data.previewId).toMatch(/^lop_[0-9a-f]{24}$/);
  });

  it("binds to the session wallet's account when multiple Lighter trading keys are configured", async () => {
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) =>
        environment === "core" && accountIndex === 736778
          ? { environment, accountIndex, apiKeyIndex: 4 }
          : null,
      // Two DISTINCT Core accounts are configured - the multi-wallet case. Vex
      // must neither refuse nor guess: it resolves the account owned by THIS
      // session's own wallet, never the other wallet's account.
      listScopes: async (environment) =>
        environment === "core"
          ? [
              { environment, accountIndex: 736758, apiKeyIndex: 7 },
              { environment, accountIndex: 736778, apiKeyIndex: 4 },
            ]
          : [],
    });
    // This session's wallet owns account 736778 (not the other configured 736758).
    mocks.client.getAccountsByL1Address.mockImplementation(async (_environment: string, input: { readonly l1Address: string }) => ({
      code: 200,
      l1_address: input.l1Address,
      sub_accounts: [{ index: 736778, account_type: 0, l1_address: input.l1Address }],
      next_cursor: null,
    }));
    mocks.client.getMarkets.mockResolvedValue({
      code: 200,
      order_books: [{ ...MARKET, market_id: 0, symbol: "ETH-USD", status: "active" }],
    });
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200, order_book_details: [DETAIL], spot_order_book_details: [],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200, total_asks: 1, asks: [order(1, "3500.50")], total_bids: 1, bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({
      code: 200, accounts: [{ ...ACCOUNT, index: 736778 }, ACCOUNT],
    });
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    const data = await callJson("lighter.order.preview", {
      environment: "core",
      marketSymbol: "ETH",
      side: "buy",
      baseAmountIn: "0.004",
      price: "3000",
      orderExpiryOffsetMinutes: 30,
    });

    // It reads the session wallet's account (736778), never the other wallet's
    // configured account (736758), and never refuses.
    expect(mocks.client.getAccount).toHaveBeenCalledWith("core", {
      by: "index", value: 736778, activeOnly: false,
    }, { fresh: true });
    expect(mocks.client.getAccount).not.toHaveBeenCalledWith("core", expect.objectContaining({ value: 736758 }));
    expect(data.previewId).toMatch(/^lop_[0-9a-f]{24}$/);
  });

  it("proceeds when multiple keys are saved for a single account", async () => {
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) =>
        environment === "core" && accountIndex === 736778
          ? { environment, accountIndex, apiKeyIndex: 4 }
          : null,
      // Two saved Core scopes on the SAME account: any key signs for that
      // account, so this is not ambiguous and must resolve, not refuse.
      listScopes: async (environment) =>
        environment === "core"
          ? [
              { environment, accountIndex: 736778, apiKeyIndex: 4 },
              { environment, accountIndex: 736778, apiKeyIndex: 7 },
            ]
          : [],
    });
    mocks.client.getAccountsByL1Address.mockImplementation(async (_environment: string, input: { readonly l1Address: string }) => ({
      code: 200,
      l1_address: input.l1Address,
      sub_accounts: [{ index: 736778, account_type: 0, l1_address: input.l1Address }],
      next_cursor: null,
    }));
    mocks.client.getMarkets.mockResolvedValue({
      code: 200,
      order_books: [{ ...MARKET, market_id: 0, symbol: "ETH-USD", status: "active" }],
    });
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [DETAIL],
      spot_order_book_details: [],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200,
      total_asks: 1,
      asks: [order(1, "3500.50")],
      total_bids: 1,
      bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({
      code: 200,
      // Both rows: the preview resolves 736778 from the saved scopes, while the
      // approval preparation re-reads the account the stored preview names.
      accounts: [{ ...ACCOUNT, index: 736778 }, ACCOUNT],
    });
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    const data = await callJson("lighter.order.preview", {
      environment: "core",
      marketSymbol: "ETH",
      side: "buy",
      baseAmountIn: "0.004",
      price: "3000",
      orderExpiryOffsetMinutes: 30,
    });

    // It resolves the single account (not refuses) and reads it live, rather
    // than treating the two keys as ambiguous.
    expect(mocks.client.getAccount).toHaveBeenCalledWith("core", {
      by: "index",
      value: 736778,
      // `false`, since the preview now reasons over the position row's own
      // initial margin fraction and `activeOnly: true` hides a market the
      // account has leverage settings for but no OPEN POSITION on.
      activeOnly: false,
    }, { fresh: true });
    expect(data.previewId).toMatch(/^lop_[0-9a-f]{24}$/);
  });

  it("resolves the account from a single saved scope via listScopes", async () => {
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) =>
        environment === "core" && accountIndex === 42
          ? { environment, accountIndex, apiKeyIndex: 4 }
          : null,
      listScopes: async (environment) =>
        environment === "core" ? [{ environment, accountIndex: 42, apiKeyIndex: 4 }] : [],
    });
    mocks.client.getMarkets.mockResolvedValue({
      code: 200,
      order_books: [{ ...MARKET, market_id: 0, symbol: "ETH-USD", status: "active" }],
    });
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [DETAIL],
      spot_order_book_details: [],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200,
      total_asks: 1,
      asks: [order(1, "3500.50")],
      total_bids: 1,
      bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({ code: 200, accounts: [ACCOUNT] });
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    const data = await callJson("lighter.order.preview", {
      environment: "core",
      marketSymbol: "ETH",
      side: "buy",
      baseAmountIn: "0.004",
      price: "3000",
      orderExpiryOffsetMinutes: 30,
    });

    expect(mocks.client.getAccount).toHaveBeenCalledWith("core", {
      by: "index",
      value: 42,
      // `false`, since the preview now reasons over the position row's own
      // initial margin fraction and `activeOnly: true` hides a market the
      // account has leverage settings for but no OPEN POSITION on.
      activeOnly: false,
    }, { fresh: true });
    expect(data.previewId).toMatch(/^lop_[0-9a-f]{24}$/);
  });

  it("uses the saved Lighter trading credential scope instead of asking the user for an API-key index", async () => {
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) =>
        environment === "rhc" && accountIndex === 42
          ? { environment, accountIndex, apiKeyIndex: 9 }
          : null,
      findDefaultScope: async (environment) =>
        environment === "rhc"
          ? { environment, accountIndex: 42, apiKeyIndex: 9 }
          : null,
    });
    mocks.client.getMarkets.mockResolvedValue({
      code: 200,
      order_books: [
        { ...MARKET, market_id: 0, symbol: "ETH-USD", status: "active" },
      ],
    });
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [DETAIL],
      spot_order_book_details: [],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200,
      total_asks: 1,
      asks: [order(1, "3500.50")],
      total_bids: 1,
      bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({
      code: 200,
      accounts: [ACCOUNT],
    });
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    const data = await callJson("lighter.order.preview", {
      marketSymbol: "ETH",
      side: "buy",
      baseAmountIn: "0.25",
      price: "3000",
      orderExpiryOffsetMinutes: 30,
    });

    expect(mocks.client.getApiKeys).not.toHaveBeenCalled();
    const persisted = requireValue(mocks.previewsRepo.create.mock.calls[0])[0] as {
      readonly preview: {
        readonly identity: {
          readonly apiKeyIndex: string;
        };
      };
    };
    expect(persisted.preview.identity.apiKeyIndex).toBe("9");
    expect(data.approvalReady).toBe(true);
    expect(data.nextStep).toBe("review_approval");
    expect((data.provenance as Record<string, unknown>).apiKeyLookupStatus).toBe("saved_vault_scope");
    expect(JSON.stringify(data)).not.toContain("let me know which index");
  });

  it("creates a read-only conversational preview when no trading API-key index is published", async () => {
    mocks.client.getMarkets.mockResolvedValue({
      code: 200,
      order_books: [
        { ...MARKET, market_id: 0, symbol: "ETH-USD", status: "active" },
      ],
    });
    mocks.client.getApiKeys.mockResolvedValue({
      code: 200,
      api_keys: [
        { account_index: 42, api_key_index: 1, nonce: 10, public_key: "reserved", transaction_time: 1 },
        { account_index: 42, api_key_index: 2, nonce: 11, public_key: "reserved", transaction_time: 2 },
        { account_index: 42, api_key_index: 3, nonce: 12, public_key: "reserved", transaction_time: 3 },
      ],
    });
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [DETAIL],
      spot_order_book_details: [],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200,
      total_asks: 1,
      asks: [order(1, "3500.50")],
      total_bids: 1,
      bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({
      code: 200,
      accounts: [ACCOUNT],
    });
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    const data = await callJson("lighter.order.preview", {
      marketSymbol: "ETH",
      accountIndex: 42,
      side: "buy",
      baseAmountIn: "0.25",
      price: "3000",
      orderExpiryOffsetMinutes: 30,
    });

    const persisted = requireValue(mocks.previewsRepo.create.mock.calls[0])[0] as {
      readonly preview: {
        readonly identity: {
          readonly apiKeyIndex: string;
        };
        readonly preview: {
          readonly apiKeyIndex: number | null;
        };
      };
    };
    expect(persisted.preview.identity.apiKeyIndex).toBe("");
    expect(persisted.preview.preview.apiKeyIndex).toBeNull();
    expect(data.approvalReady).toBe(false);
    expect(data.nextStep).toBe("connect_trading_api_key_before_approval");
    expect(data.nextToolId).toBeNull();
    expect(data.userGuidance).toContain("read-only preview only");
    expect(data.userGuidance).toContain("not a simulation");
    expect(data.userGuidance).toContain("finish managed Lighter setup");
    expect(data.userGuidance).not.toContain("Settings/API keys");
    expect(data.userGuidance).not.toContain("<br>");
    expect(data.userGuidance).not.toMatch(/simulation only/i);
    expect(data.responseRules).toContain(
      "Describe this as a live-data-backed read-only preview, not as a simulation.",
    );
    expect(data.responseRules).toContain(
      "Do not emit raw HTML such as <br>; use Markdown bullets or sentences.",
    );
    expect(data.responseRules).toContain(
      "Render previewSummary as a Markdown table using its columns and rows. Do not use bullets for the main preview unless the user asks for a shorter summary.",
    );
    expect(data.responseRules).toContain(
      "Do not render raw preview internals such as integer, decimals, display wrappers, booleans, or JSON object fragments unless the user explicitly asks for technical details.",
    );
    expect(data.responseRules).toContain(
      "If the user wants to continue, start or continue managed Lighter onboarding for the selected wallet. Vex generates and stores the credential locally; never ask the user to paste a key, visit Settings, or choose an account/API-key index.",
    );
    expect(data.userGuidance).not.toContain("4 to 254");
    expect((data.provenance as Record<string, unknown>).apiKeyLookupStatus).toBe("not_found");
  });

  it("uses the saved Lighter trading credential scope as the default preview account", async () => {
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) =>
        environment === "rhc" && accountIndex === 42
          ? { environment, accountIndex, apiKeyIndex: 9 }
          : null,
      findDefaultScope: async (environment) =>
        environment === "rhc"
          ? { environment, accountIndex: 42, apiKeyIndex: 9 }
          : null,
    });
    mocks.client.getMarkets.mockResolvedValue({
      code: 200,
      order_books: [
        { ...MARKET, market_id: 0, symbol: "ETH-USD", status: "active" },
      ],
    });
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [DETAIL],
      spot_order_book_details: [],
    });
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200,
      total_asks: 1,
      asks: [order(1, "3500.50")],
      total_bids: 1,
      bids: [order(2, "3499.50")],
    });
    mocks.client.getAccount.mockResolvedValue({
      code: 200,
      accounts: [ACCOUNT],
    });
    mocks.previewsRepo.create.mockResolvedValue(undefined);

    await callJson("lighter.order.preview", {
      marketSymbol: "ETH",
      side: "buy",
      baseAmountIn: "0.25",
      price: "3000",
      orderExpiryOffsetMinutes: 30,
    });

    expect(mocks.client.getAccount).toHaveBeenCalledWith("rhc", {
      by: "index",
      value: 42,
      // `false`, since the preview now reasons over the position row's own
      // initial margin fraction and `activeOnly: true` hides a market the
      // account has leverage settings for but no OPEN POSITION on.
      activeOnly: false,
    });
  });

  it("asks for a plain buy or sell choice when conversational preview omits direction", async () => {
    const output = await callFail("lighter.order.preview", {
      marketSymbol: "ETH",
      baseAmountIn: "0.001",
      price: "3000",
      orderExpiryOffsetMinutes: 30,
    });

    expect(output).toContain("Please choose buy or sell");
    expect(mocks.client.getMarkets).not.toHaveBeenCalled();
  });

  it("refuses order preview without a host session id", async () => {
    const handler = LIGHTER_HANDLERS["lighter.order.preview"];
    expect(handler).toBeDefined();
    const result = await requireValue(handler)({
      environment: "rhc",
      accountIndex: 42,
      marketId: 0,
      side: "buy",
      baseAmountIn: "0.25",
      price: "3499.99",
      orderType: "market",
      timeInForce: "immediate-or-cancel",
      reduceOnly: false,
      orderExpiry: Date.now() + 10 * 60 * 1000,
      clientOrderIndexPolicy: "vex_assigned_uint48",
    }, { ...READ_CTX, sessionId: undefined });

    expect(result.success).toBe(false);
    expect(result.output).toContain("host session id");
    expect(mocks.client.getMarketDetails).not.toHaveBeenCalled();
    expect(mocks.previewsRepo.create).not.toHaveBeenCalled();
  });

  it("sorts order book orders into best price order before truncating", async () => {
    const asks = Object.freeze([
      order(1, "3503"),
      { ...order(2, "3501"), order_index: UNSAFE_INTEGER, order_id: String(UNSAFE_INTEGER) },
      order(3, "3502"),
    ]);
    const bids = Object.freeze([
      order(4, "3498"),
      { ...order(5, "3500"), order_index: UNSAFE_INTEGER_2, order_id: String(UNSAFE_INTEGER_2) },
      order(6, "3499"),
    ]);
    mocks.client.getOrderBookOrders.mockResolvedValue({
      code: 200,
      total_asks: 3,
      asks,
      total_bids: 3,
      bids,
    });

    const data = await callJson("lighter.orderbook", {
      environment: "rhc",
      marketId: 0,
      limit: 2,
    });

    expect(mocks.client.getOrderBookOrders).toHaveBeenCalledWith("rhc", { marketId: 0, limit: 2 });
    expect(data.shownAsks).toBe(2);
    expect(data.shownBids).toBe(2);
    expect(data.asksTruncated).toBe(true);
    expect(data.bidsTruncated).toBe(true);
    expect(data.sorting).toEqual({
      asks: "price_ascending",
      bids: "price_descending",
    });
    const projectedAsks = data.asks as Record<string, unknown>[];
    const projectedBids = data.bids as Record<string, unknown>[];
    expect(projectedAsks.map((row) => row.price)).toEqual(["3501", "3502"]);
    expect(projectedBids.map((row) => row.price)).toEqual(["3500", "3499"]);
    expect(projectedAsks[0]?.orderIndex).toBeNull();
    expect(projectedAsks[0]?.orderIndexPrecision).toBe("unsafe_provider_number_omitted");
    expect(projectedBids[0]?.orderIndex).toBeNull();
    expect(projectedBids[0]?.orderIndexPrecision).toBe("unsafe_provider_number_omitted");
    expect(projectedAsks[0]?.orderExpiryIso).toBe("2026-08-09T00:00:00.000Z");
    expect(projectedAsks[0]?.orderExpiryUnit).toBe("epoch_milliseconds");
    expect(data.responseRules).toEqual(expect.arrayContaining([
      expect.stringContaining("Prefer orderExpiryIso"),
    ]));
  });

  it("reads recent trades with bounded rows and next cursor disclosure", async () => {
    const unsafeTrade: LighterTrade = {
      ...trade(1),
      trade_id: UNSAFE_INTEGER,
      trade_id_str: String(UNSAFE_INTEGER),
      ask_id: UNSAFE_INTEGER,
      ask_id_str: String(UNSAFE_INTEGER),
      bid_id: UNSAFE_INTEGER_2,
      bid_id_str: String(UNSAFE_INTEGER_2),
    };
    mocks.client.getRecentTrades.mockResolvedValue({
      code: 200,
      next_cursor: "cursor-1",
      trades: [unsafeTrade, trade(2), trade(3)],
    });

    const data = await callJson("lighter.recentTrades", {
      environment: "core",
      marketId: 0,
      limit: 2,
    });

    expect(mocks.client.getRecentTrades).toHaveBeenCalledWith("core", { marketId: 0, limit: 2 });
    expect(data.count).toBe(2);
    expect(data.totalProviderRows).toBe(3);
    expect(data.truncated).toBe(true);
    expect(data.nextCursor).toBe("cursor-1");
    const first = requireValue((data.trades as Record<string, unknown>[])[0]);
    expect(first.tradeId).toBe(String(UNSAFE_INTEGER));
    expect(first.tradeIdPrecision).toBe("provider_string_canonical");
    expect(first.tradeIdNumeric).toBeNull();
    expect(first.tradeIdNumericPrecision).toBe("unsafe_provider_number_omitted");
    expect(first.askOrderId).toBe(String(UNSAFE_INTEGER));
    expect(first.askOrderIdNumeric).toBeNull();
    expect(first.askOrderIdNumericPrecision).toBe("unsafe_provider_number_omitted");
    expect(first.bidOrderId).toBe(String(UNSAFE_INTEGER_2));
    expect(first.bidOrderIdNumeric).toBeNull();
    expect(first.bidOrderIdNumericPrecision).toBe("unsafe_provider_number_omitted");
  });

  it("projects account order identifiers as exact provider strings", () => {
    const data = projectAccountOrders({
      code: 200,
      next_cursor: "cursor-1",
      orders: [accountOrder()],
    }, 1);

    expect(Array.isArray(data.orders)).toBe(true);
    if (!Array.isArray(data.orders)) throw new Error("projected orders should be an array");
    const first = data.orders[0];
    expect(data.nextCursor).toBe("cursor-1");
    expect(first.orderIndex).toBe(String(UNSAFE_INTEGER));
    expect(first.orderIndexPrecision).toBe("provider_string_canonical");
    expect(first.orderIndexNumeric).toBeNull();
    expect(first.orderIndexNumericPrecision).toBe("unsafe_provider_number_omitted");
    expect(first.clientOrderIndex).toBe(String(UNSAFE_INTEGER_2));
    expect(first.clientOrderIndexPrecision).toBe("provider_string_canonical");
    expect(first.clientOrderIndexNumeric).toBeNull();
    expect(first.clientOrderIndexNumericPrecision).toBe("unsafe_provider_number_omitted");
  });

  it("reads candles with millisecond timestamps and caps agent output to newest rows", async () => {
    mocks.client.getCandles.mockResolvedValue({
      code: 200,
      r: "1m",
      c: Array.from({ length: 105 }, (_, index) => candle(index)),
    });

    const data = await callJson("lighter.candles", {
      environment: "rhc",
      marketId: 0,
      resolution: "1m",
      startTimestamp: 1786147200000,
      endTimestamp: 1786153500000,
      countBack: 105,
      setTimestampToEnd: true,
    });

    expect(mocks.client.getCandles).toHaveBeenCalledWith("rhc", {
      marketId: 0,
      resolution: "1m",
      startTimestamp: 1786147200000,
      endTimestamp: 1786153500000,
      countBack: 105,
      setTimestampToEnd: true,
    });
    expect(data.count).toBe(100);
    expect(data.totalProviderRows).toBe(105);
    expect(data.truncated).toBe(true);
    expect((data.candles as Record<string, unknown>[])[0]?.index).toBe("5");
  });

  it("narrows a window wider than its row cap instead of spending the call on a rejection", async () => {
    mocks.client.getCandles.mockResolvedValue({
      code: 200,
      r: "5m",
      c: [candle(0)],
    });

    // A day of 5m candles is 288 rows against a cap of 100: the provider used
    // to reject this outright, costing one call and a recovery call.
    const end = 1_786_233_600_000;
    const data = await callJson("lighter.candles", {
      environment: "rhc",
      marketId: 0,
      resolution: "5m",
      startTimestamp: end - 24 * 60 * 60 * 1_000,
      endTimestamp: end,
      countBack: 100,
    });

    expect(mocks.client.getCandles).toHaveBeenCalledWith("rhc", {
      marketId: 0,
      resolution: "5m",
      startTimestamp: end - 100 * 5 * 60 * 1_000,
      endTimestamp: end,
      countBack: 100,
    });
    expect(data.windowNarrowed).toBe(true);
    expect(data.windowNote).toContain("newest 100");
    expect(data.requestedWindow).toEqual({ startTimestamp: end - 24 * 60 * 60 * 1_000, endTimestamp: end });
    expect(data.readWindow).toEqual({ startTimestamp: end - 100 * 5 * 60 * 1_000, endTimestamp: end });
  });

  it("takes the provider maximum when no row cap is given, and says nothing when the window fits", async () => {
    mocks.client.getCandles.mockResolvedValue({ code: 200, r: "5m", c: [candle(0)] });
    const end = 1_786_233_600_000;

    await callJson("lighter.candles", {
      environment: "rhc",
      marketId: 0,
      resolution: "5m",
      // A month of 5m candles: without a cap this was the same rejection.
      startTimestamp: end - 30 * 24 * 60 * 60 * 1_000,
      endTimestamp: end,
    });
    expect(mocks.client.getCandles).toHaveBeenLastCalledWith("rhc", {
      marketId: 0,
      resolution: "5m",
      startTimestamp: end - 500 * 5 * 60 * 1_000,
      endTimestamp: end,
      countBack: 500,
    });

    const fits = await callJson("lighter.candles", {
      environment: "rhc",
      marketId: 0,
      resolution: "5m",
      startTimestamp: end - 50 * 5 * 60 * 1_000,
      endTimestamp: end,
      countBack: 100,
    });
    expect(mocks.client.getCandles).toHaveBeenLastCalledWith("rhc", {
      marketId: 0,
      resolution: "5m",
      startTimestamp: end - 50 * 5 * 60 * 1_000,
      endTimestamp: end,
      countBack: 100,
    });
    expect(fits.windowNarrowed).toBe(false);
    expect(fits.windowNote).toBeNull();
  });

  it("runs a technical analysis on closed candles and returns the shared result contract", async () => {
    const hour = 60 * 60 * 1_000;
    const now = Date.now();
    const lastOpen = Math.floor(now / hour) * hour;
    // 221 rows ending with the bucket that is forming now: 220 closed, one not.
    mocks.client.getCandles.mockResolvedValue({
      code: 200,
      r: "1h",
      c: Array.from({ length: 221 }, (_, index) => {
        const close = 100 + index;
        return { t: lastOpen - (220 - index) * hour, o: close, h: close + 1, l: close - 1, c: close, v: 1, V: 100, i: String(index + 1) };
      }),
    });
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [{ symbol: "ETH", market_id: 0, market_type: "perp" }],
      spot_order_book_details: [],
    });

    const data = await callJson("lighter.technicalAnalysis", { environment: "rhc", marketId: 0, interval: "1h" });

    expect(mocks.client.getCandles).toHaveBeenLastCalledWith("rhc", expect.objectContaining({
      marketId: 0,
      resolution: "1h",
      countBack: 220,
      setTimestampToEnd: false,
    }));
    expect(lighterAnalysisResultSchema.safeParse(data).success).toBe(true);
    expect(data).toMatchObject({
      venue: "lighter",
      environment: "rhc",
      marketId: 0,
      symbol: "ETH",
      marketType: "perp",
      interval: "1h",
      bars: 100,
      price: 319,
      asOf: new Date(lastOpen).toISOString(),
      source: "live_lighter_public_api",
    });
    expect((data.closedCandles as Record<string, unknown>).droppedForming).toBe(1);
  });

  it("refuses a technical analysis with a sentence that carries its code", async () => {
    mocks.client.getCandles.mockResolvedValue({ code: 200, r: "1h", c: [] });
    mocks.client.getMarketDetails.mockResolvedValue({
      code: 200,
      order_book_details: [{ symbol: "ETH", market_id: 0, market_type: "perp" }],
      spot_order_book_details: [],
    });
    expect(await callFail("lighter.technicalAnalysis", { environment: "rhc", marketId: 0, interval: "1h" }))
      .toContain("(no_candles)");

    mocks.client.getMarketDetails.mockResolvedValue({ code: 200, order_book_details: [], spot_order_book_details: [] });
    expect(await callFail("lighter.technicalAnalysis", { environment: "rhc", marketId: 9, interval: "1h" }))
      .toContain("(market_not_found)");

    expect(await callFail("lighter.technicalAnalysis", { environment: "rhc", marketId: 0, interval: "2h" }))
      .toContain("interval must be 5m, 15m, 1h, 4h, 1d");
    expect(await callFail("lighter.technicalAnalysis", { environment: "rhc", marketId: 0, interval: "1h", bars: 10 }))
      .toContain("bars must be an integer from 30 to 200");
  });

  it("rejects missing or invalid params before reaching the client", async () => {
    const invalidEnv = await callFail("lighter.orderbook", { environment: "mainnet", marketId: 0 });
    expect(invalidEnv).toContain("environment must be core, rhc");

    const secondsTimestamp = await callFail("lighter.candles", {
      environment: "rhc",
      marketId: 0,
      resolution: "1m",
      startTimestamp: 1786147200,
      endTimestamp: 1786150800,
    });
    expect(secondsTimestamp).toContain("epoch milliseconds");

    expect(mocks.client.getOrderBookOrders).not.toHaveBeenCalled();
    expect(mocks.client.getCandles).not.toHaveBeenCalled();
  });

  it("enforces the production runtime parameter gate before handlers run", async () => {
    const unknownParam = await executeProtocolTool({
      toolId: "lighter.markets",
      params: { environment: "rhc", unexpected: true },
    }, READ_CTX);
    expect(unknownParam.success).toBe(false);
    expect(unknownParam.output).toContain('Unknown parameter "unexpected"');
    expect(unknownParam.output).toContain("Allowed parameters: environment, marketId, filter, limit, page");

    const badEnvironment = await executeProtocolTool({
      toolId: "lighter.markets",
      params: { environment: "robinhood" },
    }, READ_CTX);
    expect(badEnvironment.success).toBe(false);
    expect(badEnvironment.output).toContain('Allowed values for "environment"');
    expect(badEnvironment.output).toContain("core, rhc");

    expect(mocks.client.getMarkets).not.toHaveBeenCalled();
  });

  it("returns a scrubbed failure when the public client rejects", async () => {
    mocks.client.getMarkets.mockRejectedValue(new Error("provider timeout after 10000ms"));

    const output = await callFail("lighter.markets", { environment: "rhc" });

    expect(output).toContain("Lighter markets unavailable");
    expect(output).toContain("provider timeout");
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      "lighter.handler.error",
      expect.objectContaining({ toolId: "lighter.markets" }),
    );
  });
});

describe("Lighter lifecycle prepare: a live action already exists for the same target", () => {
  // MEASURED LIVE 2026-09-08: a cancel prepared again five minutes after its
  // first card was handed the SAME intent, whose two-minute consent had
  // expired, and the runtime rejected every later approval as expired_ttl.
  // The prepare must reuse only an unexpired intent and retire an expired
  // pre-submit one, the way the position-close prepare already does.
  function readyScope(): void {
    configureLighterTradingCredentialScopeResolver({
      findSavedScope: async (environment, accountIndex) => ({ environment, accountIndex, apiKeyIndex: 7 }),
      listScopes: async (environment) => [{ environment, accountIndex: 42, apiKeyIndex: 7 }],
    });
  }

  async function prepareCancel(providerOrderId: string) {
    return executeProtocolTool({
      toolId: "lighter.order.cancel.prepare",
      params: { environment: "rhc", accountIndex: 42, marketId: 0, orderId: providerOrderId },
    }, READ_CTX);
  }

  /** The exact row the first prepare would have written, as the repo hands it back. */
  async function firstPreparation(providerOrder: Record<string, unknown>): Promise<Record<string, unknown>> {
    mocks.lifecycleIntentsRepo.findLiveAccountWideCancel.mockResolvedValue(null);
    mocks.lifecycleIntentsRepo.findLiveOrderTarget.mockResolvedValueOnce(null);
    mocks.lifecycleIntentsRepo.createApprovalPendingWith.mockImplementationOnce(async (_db, input) => ({
      ...input, approvalStatus: "approval_pending", executionState: "approval_pending",
    }));
    const first = await prepareCancel(String(providerOrder["order_id"]));
    expect(first.success, first.output).toBe(true);
    const written = mocks.lifecycleIntentsRepo.createApprovalPendingWith.mock.calls.at(-1)?.[1] as Record<string, unknown>;
    return { ...written, approvalId: null, decidedAt: null, approvalStatus: "approval_pending", executionState: "approval_pending" };
  }

  it("reuses an UNEXPIRED pending cancel with the same match hash and writes nothing", async () => {
    readyScope();
    const providerOrder = { ...accountOrder(), type: "limit", time_in_force: "good-till-time" };
    mocks.client.getAccountActiveOrders.mockResolvedValue({ code: 200, orders: [providerOrder] });
    const existing: Record<string, unknown> = { ...(await firstPreparation(providerOrder)), expiresAt: new Date(Date.now() + 60_000).toISOString() };
    mocks.lifecycleIntentsRepo.findLiveOrderTarget.mockResolvedValueOnce(existing);

    const second = await prepareCancel(String(providerOrder["order_id"]));

    expect(second.success, second.output).toBe(true);
    expect(JSON.parse(second.output)).toMatchObject({ status: "approval_prepared_existing", intentId: existing["intentId"] });
    expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).toHaveBeenCalledOnce();
    expect(mocks.lifecycleIntentsRepo.expireStalePreSubmitWith).not.toHaveBeenCalled();
  });

  it("retires an EXPIRED pending cancel and prepares a fresh one under both sessions' locks", async () => {
    readyScope();
    const providerOrder = { ...accountOrder(), type: "limit", time_in_force: "good-till-time" };
    mocks.client.getAccountActiveOrders.mockResolvedValue({ code: 200, orders: [providerOrder] });
    const stale: Record<string, unknown> = {
      ...(await firstPreparation(providerOrder)),
      sessionId: "old-session",
      expiresAt: new Date(Date.now() - 1_000).toISOString(),
    };
    mocks.lifecycleIntentsRepo.findLiveOrderTarget.mockResolvedValueOnce(stale);
    mocks.lifecycleIntentsRepo.isSafelyExpirablePreSubmit.mockReturnValueOnce(true);
    mocks.lifecycleIntentsRepo.expireStalePreSubmitWith.mockResolvedValueOnce({ ...stale, executionState: "expired" });
    mocks.lifecycleIntentsRepo.createApprovalPendingWith.mockImplementationOnce(async (_db, input) => ({
      ...input, approvalStatus: "approval_pending", executionState: "approval_pending",
    }));

    const second = await prepareCancel(String(providerOrder["order_id"]));

    expect(second.success, second.output).toBe(true);
    const payload = JSON.parse(second.output) as Record<string, unknown>;
    expect(payload["status"]).toBe("approval_prepared");
    expect(payload["intentId"]).not.toBe(stale["intentId"]);
    expect(mocks.sessionLock.withSessionControlLocks).toHaveBeenCalledWith(["old-session", READ_CTX.sessionId], expect.any(Function));
    expect(mocks.lifecycleIntentsRepo.expireStalePreSubmitWith).toHaveBeenCalledOnce();
    // The fresh intent carries a fresh consent, never the expired one.
    const fresh = mocks.lifecycleIntentsRepo.createApprovalPendingWith.mock.calls.at(-1)?.[1] as Record<string, unknown>;
    expect(Date.parse(String(fresh["expiresAt"]))).toBeGreaterThan(Date.now());
  });

  it("refuses to touch an expired cancel that went past pre-submit", async () => {
    readyScope();
    const providerOrder = { ...accountOrder(), type: "limit", time_in_force: "good-till-time" };
    mocks.client.getAccountActiveOrders.mockResolvedValue({ code: 200, orders: [providerOrder] });
    const signed: Record<string, unknown> = {
      ...(await firstPreparation(providerOrder)),
      approvalStatus: "approved",
      executionState: "signed",
      expiresAt: new Date(Date.now() - 1_000).toISOString(),
    };
    mocks.lifecycleIntentsRepo.findLiveOrderTarget.mockResolvedValueOnce(signed);
    mocks.lifecycleIntentsRepo.isSafelyExpirablePreSubmit.mockReturnValueOnce(false);

    const second = await prepareCancel(String(providerOrder["order_id"]));

    expect(second.success).toBe(false);
    expect(second.output).toMatch(/already exists .* in state signed/);
    expect(mocks.lifecycleIntentsRepo.expireStalePreSubmitWith).not.toHaveBeenCalled();
    expect(mocks.lifecycleIntentsRepo.createApprovalPendingWith).toHaveBeenCalledOnce();
  });
});
