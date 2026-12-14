import { lighterOrderFeeCriticalArgs } from "@tools/lighter/order-fee-terms.js";
import { decimalToLighterInteger } from "@tools/lighter/order-preview.js";
import { randomUUID } from "node:crypto";

import {
  defaultLighterTradingVaultCredentialId,
  evaluateLighterTradingCredentialReadiness,
} from "@tools/lighter/trading-credentials.js";
import * as intentsRepo from "@vex-agent/db/repos/lighter-order-lifecycle-intents.js";
import type { LighterOrderLifecycleIntentRow } from "@vex-agent/db/repos/lighter-order-lifecycle-intents.js";
import {
  withSessionControlLock,
  withSessionControlLocks,
} from "@vex-agent/engine/runtime/lease-and-status/session-control-lock.js";
import type { ApprovalPreviewScalar, PreparedActionFollowUp } from "../../../types.js";
import type { ProtocolExecutionContext, ProtocolHandler } from "../../types.js";
import { fail, ok } from "../../handler-helpers.js";
import { getLighterClient } from "@tools/lighter/client.js";
import { readUniqueLighterMasterAccount } from "@tools/lighter/wallet-funding/account-ownership.js";
import { resolveSelectedAddress } from "@vex-agent/tools/internal/wallet/resolve.js";
import { VexError } from "../../../../../errors.js";
import { readEnvironment } from "../params.js";
import { resolveLighterReadOnlyAccountAuth } from "../read-account-auth.js";
import {
  listLighterTradingCredentialScopes,
  resolveSavedLighterTradingCredentialScope,
  type LighterSavedTradingCredentialScope,
} from "../trading-credential-scope.js";
import {
  executeApprovedLighterCancelAll,
  executeApprovedLighterCancelOne,
  executeApprovedLighterClosePosition,
  executeApprovedLighterModifyOrder,
  getConfiguredLighterOrderLifecycleExecutionDeps,
  prepareLighterCancelAll,
  prepareLighterCancelOne,
  prepareLighterClosePosition,
  prepareLighterModifyOrder,
  type LighterClosePercent,
} from "../order-lifecycle.js";
import { admitLighterModifyCapitalCommitment } from "../capital-share-policy.js";
import { resolveLighterSigningOwnershipWallet } from "../signing-ownership.js";
import { describeFailureForAgent } from "../../runtime/errors.js";
import { beginLighterDeskPreparationFees } from "../desk-preparation-fees.js";
import {
  assertLighterCancelAllApprovalBinding,
  assertLighterCancelOneApprovalBinding,
  assertLighterClosePositionApprovalBinding,
  assertLighterModifyOrderApprovalBinding,
} from "../order-lifecycle-approval-binding.js";
import { lighterRunsWithoutCard } from "../full-access-approval.js";

const PREPARE_TTL_MS = 2 * 60_000;

export const LIGHTER_ORDER_LIFECYCLE_HANDLERS: Record<string, ProtocolHandler> = {
  "lighter.order.cancel.prepare": async (params, context) => {
    if (!context.sessionId) return fail("Lighter order cancellation preparation requires a host session id.");
    const environment = readEnvironment(params);
    if (!environment.ok) return fail(environment.reason);
    const marketId = readMarketId(params.marketId);
    if (!marketId.ok) return fail(marketId.reason);
    const orderId = readProviderOrderId(params.orderId);
    if (!orderId.ok) return fail(orderId.reason);
    const accountIndex = readOptionalAccountIndex(params.accountIndex);
    if (!accountIndex.ok) return fail(accountIndex.reason);
    const scope = await resolveScope(environment.value, accountIndex.value, context);
    if (!scope.ok) return fail(scope.reason);
    const readiness = evaluateLighterTradingCredentialReadiness({
      ...scope.value,
      vaultCredentialId: defaultLighterTradingVaultCredentialId(scope.value),
    });
    if (!readiness.ready) return fail("Managed Lighter trading access is not ready for this account.");
    const auth = await resolveLighterReadOnlyAccountAuth(environment.value, scope.value.accountIndex);
    let prepared;
    try {
      prepared = await prepareLighterCancelOne({
        environment: environment.value,
        accountIndex: scope.value.accountIndex,
        apiKeyIndex: scope.value.apiKeyIndex,
        marketIndex: marketId.value,
        providerOrderId: orderId.value,
        ...(auth === null ? {} : { auth }),
        client: getLighterClient(),
      });
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
    const accountWide = await intentsRepo.findLiveAccountWideCancel({
      environment: environment.value,
      accountIndex: scope.value.accountIndex,
    });
    if (accountWide !== null) {
      return fail(`An account-wide Lighter cancellation already exists in state ${accountWide.executionState}.`);
    }
    const createInput: intentsRepo.CreateLighterOrderLifecycleIntentInput = {
      intentId: `lighter-lifecycle-${randomUUID()}`,
      sessionId: context.sessionId,
      matchHash: prepared.matchHash,
      environment: prepared.environment,
      accountIndex: prepared.accountIndex,
      apiKeyIndex: prepared.apiKeyIndex,
      actionType: "cancel_one",
      marketIndex: prepared.marketIndex,
      providerOrderId: prepared.providerOrderId,
      providerSnapshotJson: { ...prepared.snapshot },
      credentialRefJson: readiness.reference,
      expiresAt: new Date(Date.now() + PREPARE_TTL_MS).toISOString(),
    };
    const existing = await intentsRepo.findLiveOrderTarget({
      environment: environment.value,
      accountIndex: scope.value.accountIndex,
      marketIndex: marketId.value,
      providerOrderId: orderId.value,
    });
    if (existing !== null) {
      return settleExistingLifecyclePreparation({
        existing,
        actionType: "cancel_one",
        matchHash: prepared.matchHash,
        sessionId: context.sessionId,
        createInput,
        followUp: cancelFollowUp,
        target: `provider order ${orderId.value}`,
      });
    }
    const created = await withSessionControlLock(context.sessionId, (client) =>
      intentsRepo.createApprovalPendingWith(client, createInput),
    );
    if (created === null) return fail("The exact Lighter cancellation intent could not be persisted.");
    return {
      ...ok(preparedPayload(created, "approval_prepared")),
      preparedActionFollowUp: cancelFollowUp(created),
    };
  },

  "lighter.order.cancel": async (params, context) => {
    if (!context.sessionId) return fail("Lighter order cancellation requires a host session id.");
    const intentId = readIntentId(params.intentId);
    if (!intentId.ok) return fail(intentId.reason);
    const fullAccess = lighterRunsWithoutCard(context);
    if (!fullAccess && (!context.approved || !context.approvalId)) {
      return { success: false, output: "Lighter order cancellation requires its exact approved Vex approval card.", pendingApproval: true };
    }
    const intent = await intentsRepo.findByIntentId(context.sessionId, intentId.value);
    if (intent === null) return fail(`No Lighter lifecycle intent ${intentId.value} exists in this session.`);
    if (!fullAccess) {
      if (!context.approvalId) return fail("Lighter order cancellation requires an approval id to bind against.");
      try {
        await assertLighterCancelOneApprovalBinding({
          approvalId: context.approvalId,
          sessionId: context.sessionId,
          intent,
        });
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error));
      }
    }
    if (Date.parse(intent.expiresAt) <= Date.now()) {
      await intentsRepo.markApprovalDecision({
        intentId: intent.intentId,
        decision: "expired",
        approvalId: context.approvalId ?? null,
        reason: "approved cancellation resumed after expiry",
      });
      return fail("The exact Lighter cancellation approval expired. Prepare it again from fresh provider state.");
    }
    const approved = await intentsRepo.markApprovalDecision({
      intentId: intent.intentId,
      decision: "approved",
      approvalId: context.approvalId ?? null,
      reason: fullAccess
        ? "auto-approved: session permission is full access"
        : "user approved exact Lighter provider order cancellation",
    });
    if (approved === null) return fail("The Lighter cancellation intent has already left approval-pending state.");
    const deps = getConfiguredLighterOrderLifecycleExecutionDeps();
    if (deps === null) return fail("Privileged Lighter cancellation dependencies are unavailable. Nothing was signed or submitted.");
    try {
      const result = await executeApprovedLighterCancelOne(approved, deps, context?.abortSignal, resolveLighterSigningOwnershipWallet(context));
      return ok({
        source: "vex_lighter_order_cancel",
        ...result,
        userGuidance: result.status === "canceled"
          ? "Tell the user the exact provider order was canceled and report any executed amount, remaining amount, and average fill."
          : "Tell the user cancellation was submitted but is not yet proven final; reconcile before any retry.",
      });
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
  },

  "lighter.order.modify.prepare": async (params, context) => {
    if (!context.sessionId) return fail("Lighter order modification preparation requires a host session id.");
    const environment = readEnvironment(params);
    if (!environment.ok) return fail(environment.reason);
    const marketId = readMarketId(params.marketId);
    if (!marketId.ok) return fail(marketId.reason);
    const orderId = readProviderOrderId(params.orderId);
    if (!orderId.ok) return fail(orderId.reason);
    const totalBaseAmount = readPositiveDecimal(params.totalBaseAmountIn, "totalBaseAmountIn");
    if (!totalBaseAmount.ok) return fail(totalBaseAmount.reason);
    const price = readPositiveDecimal(params.price, "price");
    if (!price.ok) return fail(price.reason);
    const accountIndex = readOptionalAccountIndex(params.accountIndex);
    if (!accountIndex.ok) return fail(accountIndex.reason);
    const scope = await resolveScope(environment.value, accountIndex.value, context);
    if (!scope.ok) return fail(scope.reason);
    const readiness = evaluateLighterTradingCredentialReadiness({
      ...scope.value,
      vaultCredentialId: defaultLighterTradingVaultCredentialId(scope.value),
    });
    if (!readiness.ready) return fail("Managed Lighter trading access is not ready for this account.");
    const client = getLighterClient();
    const auth = await resolveLighterReadOnlyAccountAuth(environment.value, scope.value.accountIndex);
    let prepared;
    try {
      const markets = await client.getMarkets(environment.value, { filter: "all" });
      const market = markets.order_books.find((candidate) => candidate.market_id === marketId.value);
      if (market === undefined || market.status !== "active") {
        return fail("The exact Lighter market is not active in this environment.");
      }
      prepared = await prepareLighterModifyOrder({
        environment: environment.value,
        accountIndex: scope.value.accountIndex,
        apiKeyIndex: scope.value.apiKeyIndex,
        marketIndex: marketId.value,
        providerOrderId: orderId.value,
        requestedBaseAmount: totalBaseAmount.value,
        requestedPrice: price.value,
        sizeDecimals: market.supported_size_decimals,
        priceDecimals: market.supported_price_decimals,
        ...(auth === null ? {} : { auth }),
        client,
      });
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
    const accountWide = await intentsRepo.findLiveAccountWideCancel({
      environment: environment.value,
      accountIndex: scope.value.accountIndex,
    });
    if (accountWide !== null) {
      return fail(`An account-wide Lighter cancellation already exists in state ${accountWide.executionState}.`);
    }
    const modifyIntentId = `lighter-lifecycle-${randomUUID()}`;
    // The capital share governs a modification by its DELTA: an increase in
    // required margin must fit what remains, a decrease always passes. Admitted
    // atomically, exactly as a create is, so two concurrent preparations cannot
    // both pass the same remaining budget.
    try {
      await admitLighterModifyCapitalCommitment({
        environment: environment.value,
        accountIndex: scope.value.accountIndex,
        marketIndex: marketId.value,
        intentId: modifyIntentId,
        side: prepared.snapshot.side === "sell" ? "sell" : "buy",
        reduceOnly: prepared.snapshot.reduceOnly,
        filledBaseAmount: prepared.snapshot.filledBaseAmount,
        currentBaseAmount: prepared.snapshot.initialBaseAmount,
        currentPrice: prepared.snapshot.price,
        requestedBaseAmount: prepared.requestedBaseAmount,
        requestedPrice: prepared.requestedPrice,
        sizeDecimals: prepared.sizeDecimals,
        priceDecimals: prepared.priceDecimals,
        integratorFees: prepared.integratorFees ?? null,
        client,
      });
    } catch (error) {
      return fail(describeFailureForAgent(error));
    }
    const createInput: intentsRepo.CreateLighterOrderLifecycleIntentInput = {
      intentId: modifyIntentId,
      sessionId: context.sessionId,
      matchHash: prepared.matchHash,
      environment: prepared.environment,
      accountIndex: prepared.accountIndex,
      apiKeyIndex: prepared.apiKeyIndex,
      actionType: "modify",
      marketIndex: prepared.marketIndex,
      providerOrderId: prepared.providerOrderId,
      requestedBaseAmountInteger: prepared.requestedBaseAmountInteger,
      requestedPriceInteger: prepared.requestedPriceInteger,
      providerSnapshotJson: {
        ...prepared.snapshot,
        integratorFees: prepared.integratorFees ?? null,
        marketSizeDecimals: prepared.sizeDecimals,
        marketPriceDecimals: prepared.priceDecimals,
        requestedBaseAmount: prepared.requestedBaseAmount,
        requestedPrice: prepared.requestedPrice,
      },
      credentialRefJson: readiness.reference,
      expiresAt: new Date(Date.now() + PREPARE_TTL_MS).toISOString(),
    };
    const existing = await intentsRepo.findLiveOrderTarget({
      environment: environment.value,
      accountIndex: scope.value.accountIndex,
      marketIndex: marketId.value,
      providerOrderId: orderId.value,
    });
    if (existing !== null) {
      return settleExistingLifecyclePreparation({
        existing,
        actionType: "modify",
        matchHash: prepared.matchHash,
        sessionId: context.sessionId,
        createInput,
        followUp: modifyFollowUp,
        target: `provider order ${orderId.value}`,
      });
    }
    const created = await withSessionControlLock(context.sessionId, (dbClient) =>
      intentsRepo.createApprovalPendingWith(dbClient, createInput),
    );
    if (created === null) return fail("The exact Lighter modification intent could not be persisted.");
    return {
      ...ok(preparedPayload(created, "approval_prepared")),
      preparedActionFollowUp: modifyFollowUp(created),
    };
  },

  "lighter.order.modify": async (params, context) => {
    if (!context.sessionId) return fail("Lighter order modification requires a host session id.");
    const intentId = readIntentId(params.intentId);
    if (!intentId.ok) return fail(intentId.reason);
    const fullAccess = lighterRunsWithoutCard(context);
    if (!fullAccess && (!context.approved || !context.approvalId)) {
      return { success: false, output: "Lighter order modification requires its exact approved Vex approval card.", pendingApproval: true };
    }
    const intent = await intentsRepo.findByIntentId(context.sessionId, intentId.value);
    if (intent === null) return fail(`No Lighter lifecycle intent ${intentId.value} exists in this session.`);
    if (!fullAccess) {
      if (!context.approvalId) return fail("Lighter order modification requires an approval id to bind against.");
      try {
        await assertLighterModifyOrderApprovalBinding({
          approvalId: context.approvalId,
          sessionId: context.sessionId,
          intent,
        });
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error));
      }
    }
    if (Date.parse(intent.expiresAt) <= Date.now()) {
      await intentsRepo.markApprovalDecision({
        intentId: intent.intentId,
        decision: "expired",
        approvalId: context.approvalId ?? null,
        reason: "approved modification resumed after expiry",
      });
      return fail("The exact Lighter modification approval expired. Prepare it again from fresh provider state.");
    }
    const approved = await intentsRepo.markApprovalDecision({
      intentId: intent.intentId,
      decision: "approved",
      approvalId: context.approvalId ?? null,
      reason: fullAccess
        ? "auto-approved: session permission is full access"
        : "user approved exact Lighter provider order modification",
    });
    if (approved === null) return fail("The Lighter modification intent has already left approval-pending state.");
    const deps = getConfiguredLighterOrderLifecycleExecutionDeps();
    if (deps === null) return fail("Privileged Lighter modification dependencies are unavailable. Nothing was signed or submitted.");
    try {
      const result = await executeApprovedLighterModifyOrder(approved, deps, context?.abortSignal, resolveLighterSigningOwnershipWallet(context));
      return ok({
        source: "vex_lighter_order_modify",
        ...result,
        userGuidance: result.status === "modified" || result.status === "modified_then_terminal"
          ? "Tell the user the exact provider order was modified and report effective amount, price, executed amount, remaining amount, average fill, and provider status."
          : "Tell the user modification was submitted but is not yet proven final; reconcile before any retry.",
      });
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
  },

  "lighter.order.cancelAll.prepare": async (params, context) => {
    if (!context.sessionId) return fail("Lighter account-wide cancellation preparation requires a host session id.");
    const environment = readEnvironment(params);
    if (!environment.ok) return fail(environment.reason);
    const accountIndex = readOptionalAccountIndex(params.accountIndex);
    if (!accountIndex.ok) return fail(accountIndex.reason);
    const scope = await resolveScope(environment.value, accountIndex.value, context);
    if (!scope.ok) return fail(scope.reason);
    const readiness = evaluateLighterTradingCredentialReadiness({
      ...scope.value,
      vaultCredentialId: defaultLighterTradingVaultCredentialId(scope.value),
    });
    if (!readiness.ready) return fail("Managed Lighter trading access is not ready for this account.");
    const auth = await resolveLighterReadOnlyAccountAuth(environment.value, scope.value.accountIndex);
    let prepared;
    try {
      prepared = await prepareLighterCancelAll({
        environment: environment.value,
        accountIndex: scope.value.accountIndex,
        apiKeyIndex: scope.value.apiKeyIndex,
        ...(auth === null ? {} : { auth }),
        client: getLighterClient(),
      });
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
    const createInput: intentsRepo.CreateLighterOrderLifecycleIntentInput = {
      intentId: `lighter-lifecycle-${randomUUID()}`,
      sessionId: context.sessionId,
      matchHash: prepared.matchHash,
      environment: prepared.environment,
      accountIndex: prepared.accountIndex,
      apiKeyIndex: prepared.apiKeyIndex,
      actionType: "cancel_all",
      marketIndex: null,
      providerOrderId: null,
      providerSnapshotJson: {
        orders: prepared.orders,
        orderCount: prepared.orders.length,
        timeInForce: 0,
        cancelAtMs: "0",
      },
      credentialRefJson: readiness.reference,
      expiresAt: new Date(Date.now() + PREPARE_TTL_MS).toISOString(),
    };
    const existing = await intentsRepo.findAnyLiveOrderMutation({
      environment: environment.value,
      accountIndex: scope.value.accountIndex,
    });
    if (existing !== null) {
      return settleExistingLifecyclePreparation({
        existing,
        actionType: "cancel_all",
        matchHash: prepared.matchHash,
        sessionId: context.sessionId,
        createInput,
        followUp: cancelAllFollowUp,
        target: "this account",
      });
    }
    const created = await withSessionControlLock(context.sessionId, (dbClient) =>
      intentsRepo.createApprovalPendingWith(dbClient, createInput),
    );
    if (created === null) return fail("The exact Lighter cancel-all intent could not be persisted.");
    return {
      ...ok(preparedPayload(created, "approval_prepared")),
      preparedActionFollowUp: cancelAllFollowUp(created),
    };
  },

  "lighter.order.cancelAll": async (params, context) => {
    if (!context.sessionId) return fail("Lighter account-wide cancellation requires a host session id.");
    const intentId = readIntentId(params.intentId);
    if (!intentId.ok) return fail(intentId.reason);
    const fullAccess = lighterRunsWithoutCard(context);
    if (!fullAccess && (!context.approved || !context.approvalId)) {
      return { success: false, output: "Lighter cancel-all requires its exact approved Vex approval card.", pendingApproval: true };
    }
    const intent = await intentsRepo.findByIntentId(context.sessionId, intentId.value);
    if (intent === null) return fail(`No Lighter lifecycle intent ${intentId.value} exists in this session.`);
    if (!fullAccess) {
      if (!context.approvalId) return fail("Lighter cancel-all requires an approval id to bind against.");
      try {
        await assertLighterCancelAllApprovalBinding({
          approvalId: context.approvalId,
          sessionId: context.sessionId,
          intent,
        });
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error));
      }
    }
    if (Date.parse(intent.expiresAt) <= Date.now()) {
      await intentsRepo.markApprovalDecision({
        intentId: intent.intentId,
        decision: "expired",
        approvalId: context.approvalId ?? null,
        reason: "approved cancel-all resumed after expiry",
      });
      return fail("The exact Lighter cancel-all approval expired. Prepare it again from fresh provider state.");
    }
    const approved = await intentsRepo.markApprovalDecision({
      intentId: intent.intentId,
      decision: "approved",
      approvalId: context.approvalId ?? null,
      reason: fullAccess
        ? "auto-approved: session permission is full access"
        : "user approved exact account-wide Lighter order cancellation",
    });
    if (approved === null) return fail("The Lighter cancel-all intent has already left approval-pending state.");
    const deps = getConfiguredLighterOrderLifecycleExecutionDeps();
    if (deps === null) return fail("Privileged Lighter cancel-all dependencies are unavailable. Nothing was signed or submitted.");
    try {
      const result = await executeApprovedLighterCancelAll(approved, deps, context?.abortSignal, resolveLighterSigningOwnershipWallet(context));
      return ok({
        source: "vex_lighter_order_cancel_all",
        ...result,
        userGuidance: result.status === "cancel_all_completed"
          ? "Tell the user the account has no active orders and report each exact order's final status, executed amount, remaining amount, and average fill. Distinguish orders that filled before cancellation."
          : "Tell the user cancel-all was submitted but the exact approved order set is not yet proven terminal; reconcile before any retry.",
      });
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
  },

  "lighter.position.close.prepare": async (params, context) => {
    if (!context.sessionId) return fail("Lighter position-close preparation requires a host session id.");
    const environment = readEnvironment(params);
    if (!environment.ok) return fail(environment.reason);
    const marketId = readMarketId(params.marketId);
    if (!marketId.ok) return fail(marketId.reason);
    const maxSlippageBps = readSlippageBps(params.slippageBps);
    if (!maxSlippageBps.ok) return fail(maxSlippageBps.reason);
    const closePercent = readClosePercent(params.closePercent);
    if (!closePercent.ok) return fail(closePercent.reason);
    const accountIndex = readOptionalAccountIndex(params.accountIndex);
    if (!accountIndex.ok) return fail(accountIndex.reason);
    const scope = await resolveScope(environment.value, accountIndex.value, context);
    if (!scope.ok) return fail(scope.reason);
    const readiness = evaluateLighterTradingCredentialReadiness({
      ...scope.value,
      vaultCredentialId: defaultLighterTradingVaultCredentialId(scope.value),
    });
    if (!readiness.ready) return fail("Managed Lighter trading access is not ready for this account.");
    const client = getLighterClient();
    const feeSnapshot = beginLighterDeskPreparationFees({
      deskPreparation: context.deskPreparation, client,
      environment: environment.value, accountIndex: scope.value.accountIndex,
    });
    let prepared;
    try {
      prepared = await prepareLighterClosePosition({
        environment: environment.value,
        accountIndex: scope.value.accountIndex,
        apiKeyIndex: scope.value.apiKeyIndex,
        marketIndex: marketId.value,
        maxSlippageBps: maxSlippageBps.value,
        closePercent: closePercent.value,
        client,
        ...(feeSnapshot === undefined ? {} : { feeSnapshot }),
      });
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    } finally {
      feeSnapshot?.log("close_position");
    }
    const createInput: intentsRepo.CreateLighterOrderLifecycleIntentInput = {
      intentId: `lighter-lifecycle-${randomUUID()}`,
      sessionId: context.sessionId,
      matchHash: prepared.matchHash,
      environment: prepared.environment,
      accountIndex: prepared.accountIndex,
      apiKeyIndex: prepared.apiKeyIndex,
      actionType: "close_position",
      marketIndex: prepared.marketIndex,
      providerOrderId: null,
      requestedBaseAmountInteger: prepared.baseAmountInteger,
      requestedPriceInteger: prepared.priceInteger,
      requestedSide: prepared.closingSide,
      reduceOnly: true,
      providerSnapshotJson: {
        integratorFees: prepared.integratorFees ?? null,
        position: prepared.position,
        closingSide: prepared.closingSide,
        baseAmount: prepared.baseAmount,
        worstAcceptablePrice: prepared.worstAcceptablePrice,
        maxSlippageBps: prepared.maxSlippageBps,
        marketSizeDecimals: prepared.sizeDecimals,
        marketPriceDecimals: prepared.priceDecimals,
        bookEvidence: prepared.bookEvidence,
        orderType: "market",
        timeInForce: "immediate-or-cancel",
        reduceOnly: true,
      },
      credentialRefJson: readiness.reference,
      expiresAt: new Date(Date.now() + PREPARE_TTL_MS).toISOString(),
    };
    const existing = await intentsRepo.findAnyLiveOrderMutation({
      environment: environment.value,
      accountIndex: scope.value.accountIndex,
    });
    if (existing !== null) {
      return settleExistingLifecyclePreparation({
        existing,
        actionType: "close_position",
        matchHash: prepared.matchHash,
        sessionId: context.sessionId,
        createInput,
        followUp: closePositionFollowUp,
        target: "this account",
      });
    }
    const created = await withSessionControlLock(context.sessionId, (dbClient) =>
      intentsRepo.createApprovalPendingWith(dbClient, createInput),
    );
    if (created === null) return fail("The exact Lighter position-close intent could not be persisted.");
    return {
      ...ok(preparedPayload(created, "approval_prepared")),
      preparedActionFollowUp: closePositionFollowUp(created),
    };
  },

  "lighter.position.close": async (params, context) => {
    if (!context.sessionId) return fail("Lighter position close requires a host session id.");
    const intentId = readIntentId(params.intentId);
    if (!intentId.ok) return fail(intentId.reason);
    const fullAccess = lighterRunsWithoutCard(context);
    if (!fullAccess && (!context.approved || !context.approvalId)) {
      return { success: false, output: "Lighter position close requires its exact approved Vex approval card.", pendingApproval: true };
    }
    const intent = await intentsRepo.findByIntentId(context.sessionId, intentId.value);
    if (intent === null) return fail(`No Lighter lifecycle intent ${intentId.value} exists in this session.`);
    if (!fullAccess) {
      if (!context.approvalId) return fail("Lighter position close requires an approval id to bind against.");
      try {
        await assertLighterClosePositionApprovalBinding({
          approvalId: context.approvalId,
          sessionId: context.sessionId,
          intent,
        });
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error));
      }
    }
    if (Date.parse(intent.expiresAt) <= Date.now()) {
      if (intent.approvalStatus === "approval_pending") {
        await intentsRepo.markApprovalDecision({
          intentId: intent.intentId,
          decision: "expired",
          approvalId: context.approvalId ?? null,
          reason: "approved position close resumed after expiry",
        });
      } else if (intentsRepo.isSafelyExpirablePreSubmit(intent)) {
        await withSessionControlLock(context.sessionId, (dbClient) =>
          intentsRepo.expireStalePreSubmitWith(dbClient, intentsRepo.lighterLifecycleRetirementIdentity(intent)));
      }
      return fail("The exact Lighter position-close approval expired. Prepare it again from fresh position and book state.");
    }
    const approved = await intentsRepo.markApprovalDecision({
      intentId: intent.intentId,
      decision: "approved",
      approvalId: context.approvalId ?? null,
      reason: fullAccess
        ? "auto-approved: session permission is full access"
        : "user approved exact reduce-only Lighter position close",
    });
    if (approved === null) return fail("The Lighter position-close intent has already left approval-pending state.");
    const deps = getConfiguredLighterOrderLifecycleExecutionDeps();
    if (deps === null) return fail("Privileged Lighter close-position dependencies are unavailable. Nothing was signed or submitted.");
    const approvalNarration = fullAccess
      ? "This is an execution result from a full-access session; no Vex approval card was shown. A Studio prepare call can wait for that approval and return this result; it is not an unapproved preview."
      : "This is an execution result after the user approved in Vex. A Studio prepare call can wait for that approval and return this result; it is not an unapproved preview.";
    const guidanceApprovalClause = fullAccess
      ? "This full-access session auto-approved the action."
      : "The user approved this action in Vex.";
    try {
      const result = await executeApprovedLighterClosePosition(approved, deps, context?.abortSignal, resolveLighterSigningOwnershipWallet(context));
      return ok({
        source: "vex_lighter_position_close",
        approval: {
          status: fullAccess ? "auto_approved_full_access" : "approved_in_vex",
          approvalId: context.approvalId ?? null,
        },
        workflow: approvalNarration,
        ...result,
        userGuidance: result.status === "closed" || result.status === "partially_closed" || result.status === "not_closed"
          ? `${guidanceApprovalClause} Report the exact fill, average fill price, provider status and confirmed position. not_closed means the order ended with no fill. No automatic retry occurred.`
          : `${guidanceApprovalClause} Report any observed order fill separately from position confirmation, which is still pending. Do not claim a partial close from an unchanged position. Reconcile before any retry.`,
      });
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
  },
};

/**
 * What a prepare does with a LIVE action that already exists for its target.
 *
 * It is REUSED only while its consent is unexpired. The card a prepare hands
 * back inherits the intent's `expires_at`, so handing back an expired intent
 * produces a card the runtime rejects as `expired_ttl` the moment the user
 * approves it - and every later prepare hands back the same intent, so the
 * order can never be cancelled from the app. Measured live on 2026-09-08 on a
 * cancel prepared five minutes after its first card.
 *
 * An EXPIRED row that never reached a nonce, a signature or a submission is
 * retired and replaced in one transaction under both sessions' locks
 * (`expireStalePreSubmitWith` refuses anything that went further, and its
 * `expires_at <= NOW()` predicate is what keeps an unexpired row of another
 * hash alive). A row that went further is reported by name and never touched:
 * money may be in flight behind it.
 */
async function settleExistingLifecyclePreparation(input: {
  readonly existing: LighterOrderLifecycleIntentRow;
  readonly actionType: LighterOrderLifecycleIntentRow["actionType"];
  readonly matchHash: string;
  readonly sessionId: string;
  readonly createInput: intentsRepo.CreateLighterOrderLifecycleIntentInput;
  readonly followUp: (intent: LighterOrderLifecycleIntentRow) => PreparedActionFollowUp;
  readonly target: string;
}): Promise<Awaited<ReturnType<ProtocolHandler>>> {
  const { existing } = input;
  const nowMs = Date.now();
  const expiresAtMs = Date.parse(existing.expiresAt);
  const unexpired = Number.isFinite(expiresAtMs) && expiresAtMs > nowMs;
  if (
    existing.actionType === input.actionType
    && existing.approvalStatus === "approval_pending"
    && existing.matchHash === input.matchHash
    && unexpired
  ) {
    return {
      ...ok(preparedPayload(existing, "approval_prepared_existing")),
      preparedActionFollowUp: input.followUp(existing),
    };
  }
  if (intentsRepo.isSafelyExpirablePreSubmit(existing, nowMs)) {
    try {
      const replacement = await withSessionControlLocks(
        [existing.sessionId, input.sessionId],
        async (dbClient) => {
          const retired = await intentsRepo.expireStalePreSubmitWith(dbClient, intentsRepo.lighterLifecycleRetirementIdentity(existing));
          if (retired === null) return null;
          const created = await intentsRepo.createApprovalPendingWith(dbClient, input.createInput);
          if (created === null) throw new Error(`Replacement ${input.actionType} intent was not created.`);
          return created;
        },
      );
      if (replacement !== null) {
        return {
          ...ok(preparedPayload(replacement, "approval_prepared")),
          preparedActionFollowUp: input.followUp(replacement),
        };
      }
    } catch {
      return fail(
        "The expired Lighter lifecycle action could not be safely retired. "
        + `Check lighter.order.status with environment ${existing.environment} and intentId ${existing.intentId}; do not retry or invent a replacement intent id.`,
      );
    }
  }
  return fail(
    `A live Lighter ${existing.actionType} action already exists for ${input.target} in state ${existing.executionState}. `
    + `Check lighter.order.status with environment ${existing.environment} and intentId ${existing.intentId}; do not retry or invent a replacement intent id.`,
  );
}

export function cancelFollowUp(intent: LighterOrderLifecycleIntentRow): PreparedActionFollowUp {
  const snapshot = intent.providerSnapshotJson;
  const criticalArgs: Record<string, ApprovalPreviewScalar> = {
    toolId: "lighter.order.cancel",
    intentId: intent.intentId,
    actionType: "cancel_one",
    environment: intent.environment,
    accountIndex: intent.accountIndex,
    apiKeyIndex: intent.apiKeyIndex,
    marketIndex: intent.marketIndex,
    providerOrderId: intent.providerOrderId,
    clientOrderId: scalarString(snapshot.clientOrderId),
    side: scalarString(snapshot.side),
    orderType: scalarString(snapshot.type),
    timeInForce: scalarString(snapshot.timeInForce),
    price: scalarString(snapshot.price),
    initialBaseAmount: scalarString(snapshot.initialBaseAmount),
    remainingBaseAmount: scalarString(snapshot.remainingBaseAmount),
    filledBaseAmount: scalarString(snapshot.filledBaseAmount),
    matchHash: intent.matchHash,
    summary: `Cancel exact Lighter order ${intent.providerOrderId} on market ${intent.marketIndex}; ${scalarString(snapshot.remainingBaseAmount)} remains open and ${scalarString(snapshot.filledBaseAmount)} has filled.`,
  };
  return {
    toolName: "execute_tool",
    args: { toolId: "lighter.order.cancel", params: { intentId: intent.intentId } },
    expiresAt: intent.expiresAt,
    approvalPreview: { toolName: "order.cancel", namespace: "lighter", criticalArgs },
  };
}

export function modifyFollowUp(intent: LighterOrderLifecycleIntentRow): PreparedActionFollowUp {
  const snapshot = intent.providerSnapshotJson;
  const requestedBaseAmount = scalarString(snapshot.requestedBaseAmount);
  const requestedPrice = scalarString(snapshot.requestedPrice);
  const criticalArgs: Record<string, ApprovalPreviewScalar> = {
    ...lighterOrderFeeCriticalArgs(intent.integratorFees),
    toolId: "lighter.order.modify",
    intentId: intent.intentId,
    actionType: "modify",
    environment: intent.environment,
    accountIndex: intent.accountIndex,
    apiKeyIndex: intent.apiKeyIndex,
    marketIndex: intent.marketIndex,
    providerOrderId: intent.providerOrderId,
    clientOrderId: scalarString(snapshot.clientOrderId),
    side: scalarString(snapshot.side),
    orderType: scalarString(snapshot.type),
    timeInForce: scalarString(snapshot.timeInForce),
    price: scalarString(snapshot.price),
    initialBaseAmount: scalarString(snapshot.initialBaseAmount),
    remainingBaseAmount: scalarString(snapshot.remainingBaseAmount),
    filledBaseAmount: scalarString(snapshot.filledBaseAmount),
    requestedBaseAmount,
    requestedBaseAmountInteger: intent.requestedBaseAmountInteger,
    requestedPrice,
    requestedPriceInteger: intent.requestedPriceInteger,
    matchHash: intent.matchHash,
    summary: `Modify exact Lighter order ${intent.providerOrderId} on market ${intent.marketIndex} from total ${scalarString(snapshot.initialBaseAmount)} at ${scalarString(snapshot.price)} to total ${requestedBaseAmount} at ${requestedPrice}; ${scalarString(snapshot.filledBaseAmount)} has already filled.`,
  };
  return {
    toolName: "execute_tool",
    args: { toolId: "lighter.order.modify", params: { intentId: intent.intentId } },
    expiresAt: intent.expiresAt,
    approvalPreview: { toolName: "order.modify", namespace: "lighter", criticalArgs },
  };
}

export function cancelAllFollowUp(intent: LighterOrderLifecycleIntentRow): PreparedActionFollowUp {
  const orders = Array.isArray(intent.providerSnapshotJson.orders)
    ? intent.providerSnapshotJson.orders as Record<string, unknown>[] : [];
  const orderIdentities = orders.map((order) => `${order.marketIndex}:${order.orderId}`).join(",");
  const criticalArgs: Record<string, ApprovalPreviewScalar> = {
    toolId: "lighter.order.cancelAll",
    intentId: intent.intentId,
    actionType: "cancel_all",
    environment: intent.environment,
    accountIndex: intent.accountIndex,
    apiKeyIndex: intent.apiKeyIndex,
    orderCount: orders.length,
    orderIdentities,
    timeInForce: 0,
    cancelAtMs: "0",
    matchHash: intent.matchHash,
    summary: `Immediately cancel every active Lighter order in account ${intent.accountIndex} on ${intent.environment}. This approval covers exactly ${orders.length} active order${orders.length === 1 ? "" : "s"}; it will be refused if that set changes.`,
  };
  return {
    toolName: "execute_tool",
    args: { toolId: "lighter.order.cancelAll", params: { intentId: intent.intentId } },
    expiresAt: intent.expiresAt,
    approvalPreview: { toolName: "order.cancelAll", namespace: "lighter", criticalArgs },
  };
}

export function closePositionFollowUp(intent: LighterOrderLifecycleIntentRow): PreparedActionFollowUp {
  const snapshot = intent.providerSnapshotJson;
  const position = snapshot.position !== null && typeof snapshot.position === "object" && !Array.isArray(snapshot.position)
    ? snapshot.position as Record<string, unknown> : {};
  const fullClose = decimalToLighterInteger(scalarString(snapshot.baseAmount), 18, "close amount")
    === decimalToLighterInteger(scalarString(position.position), 18, "position amount");
  const closeDescription = fullClose
    ? `Close the entire ${scalarString(position.position)} ${scalarString(position.symbol)} ${scalarString(position.side)} position`
    : `Close ${scalarString(snapshot.baseAmount)} ${scalarString(position.symbol)} from the ${scalarString(position.position)} ${scalarString(position.symbol)} ${scalarString(position.side)} position`;
  const criticalArgs: Record<string, ApprovalPreviewScalar> = {
    ...lighterOrderFeeCriticalArgs(intent.integratorFees),
    toolId: "lighter.position.close",
    intentId: intent.intentId,
    actionType: "close_position",
    environment: intent.environment,
    accountIndex: intent.accountIndex,
    apiKeyIndex: intent.apiKeyIndex,
    marketIndex: intent.marketIndex,
    symbol: scalarString(position.symbol),
    positionSide: scalarString(position.side),
    positionAmount: scalarString(position.position),
    averageEntryPrice: scalarString(position.averageEntryPrice),
    closingSide: intent.requestedSide,
    baseAmount: scalarString(snapshot.baseAmount),
    baseAmountInteger: intent.requestedBaseAmountInteger,
    worstAcceptablePrice: scalarString(snapshot.worstAcceptablePrice),
    priceInteger: intent.requestedPriceInteger,
    maxSlippageBps: typeof snapshot.maxSlippageBps === "number" ? snapshot.maxSlippageBps : -1,
    reduceOnly: true,
    orderType: "market",
    timeInForce: "immediate-or-cancel",
    matchHash: intent.matchHash,
    summary: `${closeDescription} with one reduce-only market IOC ${intent.requestedSide} order. Worst acceptable price ${scalarString(snapshot.worstAcceptablePrice)}; maximum slippage ${String(snapshot.maxSlippageBps)} bps. No automatic retry.`,
  };
  return {
    toolName: "execute_tool",
    args: { toolId: "lighter.position.close", params: { intentId: intent.intentId } },
    expiresAt: intent.expiresAt,
    approvalPreview: { toolName: "position.close", namespace: "lighter", criticalArgs },
  };
}

function preparedPayload(intent: LighterOrderLifecycleIntentRow, status: string): Record<string, unknown> {
  return {
    source: "vex_lighter_order_lifecycle_intent",
    status,
    intentId: intent.intentId,
    actionType: intent.actionType,
    environment: intent.environment,
    accountIndex: intent.accountIndex,
    marketIndex: intent.marketIndex,
    providerOrderId: intent.providerOrderId,
    approvalStatus: intent.approvalStatus,
    executionState: intent.executionState,
    expiresAt: intent.expiresAt,
    message: `Exact Lighter ${intent.actionType === "modify" ? "order modification" : intent.actionType === "cancel_all" ? "account-wide cancellation" : intent.actionType === "close_position" ? "reduce-only position close" : "order cancellation"} prepared; approve the trusted card before anything is signed or submitted.`,
  };
}

async function resolveScope(
  environment: "core" | "rhc",
  accountIndex: number | null,
  context: ProtocolExecutionContext,
): Promise<
  | { readonly ok: true; readonly value: LighterSavedTradingCredentialScope }
  | { readonly ok: false; readonly reason: string }
> {
  if (context.walletResolution.source === "session") {
    let ownedAccount: number;
    try {
      const walletAddress = resolveSelectedAddress(
        context.walletResolution,
        context.walletPolicy,
        "eip155",
      );
      ownedAccount = await readUniqueLighterMasterAccount(
        getLighterClient(), environment, walletAddress,
      );
    } catch (error) {
      return { ok: false, reason: error instanceof VexError
        ? error.message
        : "Unable to verify the selected wallet's Lighter account. Check the connection and try again." };
    }
    if (accountIndex !== null && accountIndex !== ownedAccount) {
      return { ok: false, reason: `This session's selected wallet owns Lighter ${environment} account ${ownedAccount}, not the requested account ${accountIndex}.` };
    }
    const scope = await resolveSavedLighterTradingCredentialScope(environment, ownedAccount);
    return scope === null
      ? { ok: false, reason: "No managed Lighter trading credential exists for this session's selected wallet." }
      : { ok: true, value: scope };
  }
  if (accountIndex !== null) {
    const scope = await resolveSavedLighterTradingCredentialScope(environment, accountIndex);
    return scope === null
      ? { ok: false, reason: "No managed Lighter trading credential exists for that account." }
      : { ok: true, value: scope };
  }
  const scopes = await listLighterTradingCredentialScopes(environment);
  const accountCount = new Set(scopes.map((scope) => scope.accountIndex)).size;
  if (accountCount !== 1) {
    return { ok: false, reason: accountCount === 0
      ? "No managed Lighter account exists in this environment."
      : "More than one managed Lighter account exists; specify accountIndex." };
  }
  return { ok: true, value: scopes[0]! };
}

function readMarketId(value: unknown): { ok: true; value: number } | { ok: false; reason: string } {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 65_535
    ? { ok: true, value }
    : { ok: false, reason: "marketId must be an integer from 0 through 65535." };
}

function readOptionalAccountIndex(value: unknown): { ok: true; value: number | null } | { ok: false; reason: string } {
  if (value === undefined) return { ok: true, value: null };
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? { ok: true, value }
    : { ok: false, reason: "accountIndex must be a safe non-negative integer." };
}

function readProviderOrderId(value: unknown): { ok: true; value: string } | { ok: false; reason: string } {
  if (typeof value !== "string" || !/^[1-9][0-9]*$/.test(value) || BigInt(value) > (1n << 60n) - 1n) {
    return { ok: false, reason: "orderId must be the exact positive decimal provider order_id string." };
  }
  return { ok: true, value };
}

function readIntentId(value: unknown): { ok: true; value: string } | { ok: false; reason: string } {
  return typeof value === "string" && /^lighter-lifecycle-[0-9a-f-]{36}$/i.test(value)
    ? { ok: true, value }
    : { ok: false, reason: "intentId must be the exact prepared Lighter lifecycle intent id." };
}

function readPositiveDecimal(value: unknown, field: string): { ok: true; value: string } | { ok: false; reason: string } {
  if (typeof value !== "string") return { ok: false, reason: `${field} must be a positive decimal string.` };
  const trimmed = value.trim();
  if (!/^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/.test(trimmed) || /^0(?:\.0+)?$/.test(trimmed)) {
    return { ok: false, reason: `${field} must be a positive decimal string.` };
  }
  return { ok: true, value: trimmed };
}

function readSlippageBps(value: unknown): { ok: true; value: number } | { ok: false; reason: string } {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 500
    ? { ok: true, value }
    : { ok: false, reason: "maxSlippageBps must be an explicit integer from 1 through 500." };
}

function readClosePercent(value: unknown): { ok: true; value: LighterClosePercent } | { ok: false; reason: string } {
  if (value === undefined) return { ok: true, value: 100 };
  if (value === 25 || value === 50 || value === 75 || value === 100) return { ok: true, value };
  return { ok: false, reason: "closePercent must be one of 25, 50, 75, or 100." };
}

function scalarString(value: unknown): string { return typeof value === "string" ? value : ""; }
