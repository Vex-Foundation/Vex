import { lighterOrderFeeCriticalArgs } from "@tools/lighter/order-fee-terms.js";
import { randomUUID } from "node:crypto";

import {
  defaultLighterTradingVaultCredentialId,
  evaluateLighterTradingCredentialReadiness,
} from "@tools/lighter/trading-credentials.js";
import * as lighterOrderExecutionIntentsRepo from "@vex-agent/db/repos/lighter-order-execution-intents.js";
import type { LighterOrderExecutionIntentRow } from "@vex-agent/db/repos/lighter-order-execution-intents.js";
import * as lighterOrderPreviewsRepo from "@vex-agent/db/repos/lighter-order-previews.js";
import { withSessionControlLock } from "@vex-agent/engine/runtime/lease-and-status/session-control-lock.js";
import type { ApprovalPreviewScalar, PreparedActionFollowUp } from "../../../types.js";
import type { ProtocolHandler } from "../../types.js";
import { fail, ok } from "../../handler-helpers.js";
import { readEnvironment } from "../params.js";
import { buildLighterOrderReadyForSignerPlan } from "../execution-plan.js";
import {
  executeApprovedLighterCreateOrder,
  getConfiguredLighterCreateOrderExecutionDeps,
  type ExecuteApprovedLighterCreateOrderResult,
} from "../order-create-execution.js";
import {
  admitLighterOrderCapitalCommitmentForPreview,
  retireLighterOrderCapitalCommitment,
} from "../capital-share-policy.js";
import {
  lighterPreviewAdmissionSnapshotFits,
  type LighterPreviewAdmissionSnapshot,
} from "../preview-snapshot.js";
import { resolveLighterSigningOwnershipWallet } from "../signing-ownership.js";
import { describeFailureForAgent } from "../../runtime/errors.js";
import { assertLighterOrderCreateApprovalBinding } from "../approval-binding.js";
import { buildLighterOrderApprovalDisclosure } from "../approval-disclosure.js";
import { lighterPhaseOneOrderPolicyFailure } from "@tools/lighter/order-policy.js";
import * as lighterOcoExecutionIntentsRepo from "@vex-agent/db/repos/lighter-oco-execution-intents.js";
import { executePreparedLighterOco } from "./oco.js";
import { lighterRunsWithoutCard } from "../full-access-approval.js";

function readRequiredString(
  params: Record<string, unknown>,
  key: "previewId" | "vaultCredentialId" | "intentId",
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: string } {
  const value = params[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    return { ok: false, reason: `Missing required: ${key}.` };
  }
  return { ok: true, value: value.trim() };
}

function readOptionalString(
  params: Record<string, unknown>,
  key: "previewId" | "vaultCredentialId",
): string | null {
  const value = params[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function executionIntentExpiresAt(previewExpiresAt: string): string {
  const previewMs = Date.parse(previewExpiresAt);
  return new Date(Number.isFinite(previewMs) ? previewMs : Date.now()).toISOString();
}

function scalarApprovalPreview(
  values: Record<string, ApprovalPreviewScalar>,
): Record<string, ApprovalPreviewScalar> {
  return values;
}

export function buildCreateApprovalFollowUp(
  intent: LighterOrderExecutionIntentRow,
  preview: Parameters<typeof buildLighterOrderApprovalDisclosure>[1],
): PreparedActionFollowUp {
  const disclosure = buildLighterOrderApprovalDisclosure(intent, preview);
  const criticalArgs = scalarApprovalPreview({
    ...lighterOrderFeeCriticalArgs(intent.integratorFees),
    orderSummary: disclosure.orderSummary,
    marketSymbol: disclosure.marketSymbol,
    marketType: disclosure.marketType,
    baseAmountDisplay: disclosure.baseAmountDisplay,
    priceDisplay: disclosure.priceDisplay,
    triggerPriceDisplay: disclosure.triggerPriceDisplay,
    notionalDisplay: disclosure.notionalDisplay,
    orderExpiryIso: disclosure.orderExpiryIso,
    toolId: "lighter.order.create",
    intentId: intent.intentId,
    environment: intent.environment,
    accountIndex: intent.accountIndex,
    apiKeyIndex: intent.apiKeyIndex,
    marketIndex: intent.marketIndex,
    side: intent.side,
    baseAmountInteger: intent.baseAmountInteger,
    priceInteger: intent.priceInteger,
    triggerPriceInteger: intent.triggerPriceInteger,
    orderType: intent.orderType,
    timeInForce: intent.timeInForce,
    reduceOnly: intent.reduceOnly,
    previewId: intent.previewId,
    matchHash: intent.matchHash,
  });
  return {
    toolName: "execute_tool",
    args: {
      toolId: "lighter.order.create",
      params: { intentId: intent.intentId },
    },
    expiresAt: intent.expiresAt,
    approvalPreview: {
      toolName: "order.create",
      namespace: "lighter",
      criticalArgs,
    },
  };
}

function approvalPreparedPayload(
  intent: LighterOrderExecutionIntentRow,
  input: {
    readonly status: "approval_prepared" | "approval_prepared_existing";
    readonly message: string;
  },
): Record<string, unknown> {
  return {
    source: "vex_lighter_local_execution_intent",
    status: input.status,
    message: input.message,
    intentId: intent.intentId,
    previewId: intent.previewId,
    matchHash: intent.matchHash,
    environment: intent.environment,
    accountIndex: intent.accountIndex,
    apiKeyIndex: intent.apiKeyIndex,
    executionState: intent.executionState,
    approvalStatus: intent.approvalStatus,
    expiresAt: intent.expiresAt,
    approvalUi: {
      surface: "approval_card",
      approveLabel: "Approve and execute trade",
      rejectLabel: "Reject",
    },
    userGuidance:
      "An approval card is now available in the app. Tell the user to review the card and click Approve and execute trade only if the exact order details are correct; do not ask them to type another approval command.",
  };
}

// Tells the assistant how to report an executed create outcome. Without this the
// model can fall back to the stale "nothing has been placed yet" preparation
// framing that is still in context, even after a real on-chain fill.
export function lighterLiveOrderCreateUserGuidance(
  execution: ExecuteApprovedLighterCreateOrderResult,
): string {
  switch (execution.status) {
    case "provider_confirmed":
      if (execution.evidenceSource === "account_trade") {
        return "The approved order was submitted and a matching trade confirms a fill occurred. Report the observed trade size and price from providerEvidence, but check lighter.order.status for the final order status and total filled amount. A trade alone does not prove a partial or full fill. Do not describe this as a preview, request another approval, or resubmit.";
      }
      if (execution.executionState === "filled") {
        return "The approved order fully filled on Lighter. Report filledBaseAmount, filledQuoteAmount, remainingBaseAmount and averageExecutionPrice from providerEvidence. The order price is a limit or execution bound, not the average fill price. Do not describe this as a preview, ask for approval again, or resubmit.";
      }
      if (execution.executionState === "canceled" || execution.executionState === "rejected") {
        return `Lighter ${execution.executionState} the order after submission, so no position was opened and no funds are committed. Tell the user the order was ${execution.executionState} by the provider. Do not describe this as a preview or a preparation step, and do not tell the user to approve again.`;
      }
      if (execution.executionState === "open") {
        return "The order is live on Lighter with confirmed state \"open\". Tell the user their order was placed and is an open/resting order that has not filled; do not report a resulting position without fill evidence. Do not describe this as a preview or preparation step, and do not say that nothing was placed - the order is on-chain.";
      }
      return `The order is live on Lighter with confirmed state "${execution.executionState}". Tell the user their order was placed and report only the fill evidence and resulting exposure supported by that state. Do not describe this as a preview or preparation step, and do not say that nothing was placed - the order is on-chain.`;
    case "sequencer_pending":
      return "Lighter accepted the signed submission and the final order/fill classification is still settling. Tell the user the order was submitted and accepted, and that its final state is confirming shortly; offer to check it with lighter.order.status. Do not describe this as a preview or say that nothing was placed.";
    case "ambiguous":
      return "The order submission outcome could not be confirmed. Tell the user the state is uncertain and that you will reconcile it with lighter.order.status before any retry. Do not say the order succeeded, do not say it failed, and do not ask the user to approve again.";
  }
}

export const prepareLighterOrderCreateApproval: ProtocolHandler = async (params, context) =>
  prepareLighterOrderCreateApprovalWith(params, context);

/**
 * {@link prepareLighterOrderCreateApproval}, optionally handed the reads the
 * same prepare's preview already made (`LIGHTER_PREVIEW_SINGLE_SNAPSHOT`). The
 * snapshot is used only for the exact preview id and scope it was read for;
 * any other preview is admitted with its own reads, exactly as without it.
 */
export async function prepareLighterOrderCreateApprovalWith(
  params: Parameters<ProtocolHandler>[0],
  context: Parameters<ProtocolHandler>[1],
  snapshot?: LighterPreviewAdmissionSnapshot,
): ReturnType<ProtocolHandler> {
    const sessionId = context.sessionId;
    if (!sessionId) return fail("Lighter order create preparation requires a host session id.");

    const environment = readEnvironment(params);
    if (!environment.ok) return fail(environment.reason);
    const previewId = readOptionalString(params, "previewId");
    const preview = previewId
      ? await lighterOrderPreviewsRepo.findFreshById(
          sessionId,
          environment.value,
          previewId,
        )
      : await lighterOrderPreviewsRepo.findLatestFresh(sessionId, environment.value);
    if (!preview) {
      return fail(
        previewId
          ? `No fresh Lighter order preview ${previewId} found for ${environment.value} in this session. Run lighter.order.preview again.`
          : `No fresh Lighter order preview found for ${environment.value} in this session. Run lighter.order.preview first.`,
      );
    }
    const policyFailure = lighterPhaseOneOrderPolicyFailure(
      preview.orderType,
      preview.timeInForce,
    );
    if (policyFailure !== null) {
      return fail(
        `${policyFailure} Run a fresh preview with the exact supported order type and time in force the user selected.`,
      );
    }
    if (preview.apiKeyIndex === null) {
      return fail(
        "Managed Lighter trading access is not active for this account. Continue managed Lighter onboarding for the selected wallet, then run a fresh preview; do not ask the user to paste a key or choose an index.",
      );
    }

    const vaultCredentialId =
      readOptionalString(params, "vaultCredentialId")
      ?? defaultLighterTradingVaultCredentialId({
        environment: preview.environment,
        accountIndex: preview.accountIndex,
        apiKeyIndex: preview.apiKeyIndex,
      });
    const readiness = evaluateLighterTradingCredentialReadiness({
      environment: preview.environment,
      accountIndex: preview.accountIndex,
      apiKeyIndex: preview.apiKeyIndex,
      vaultCredentialId,
    });
    if (!readiness.ready) {
      if (readiness.code === "unsafe_vault_reference") {
        return fail(
          "Vex rejected an unsafe credential reference. Trading credentials must use an opaque local vault reference; never paste or expose a private key.",
        );
      }
      return fail(
        "Managed Lighter trading access is not ready. Continue the secure onboarding flow for the selected wallet; do not ask the user for account, key, or vault identifiers.",
      );
    }

    const existing = await lighterOrderExecutionIntentsRepo.findLiveByPreview(
      sessionId,
      preview.previewId,
    );
    if (existing !== null) {
      if (
        existing.approvalStatus === "approval_pending"
        && existing.executionState === "approval_pending"
        && Date.parse(existing.expiresAt) > Date.now()
      ) {
        let existingFollowUp: PreparedActionFollowUp;
        try {
          existingFollowUp = buildCreateApprovalFollowUp(existing, preview);
        } catch (err) {
          return fail(err instanceof Error ? err.message : String(err));
        }
        return {
          ...ok(approvalPreparedPayload(existing, {
            status: "approval_prepared_existing",
            message:
              "Lighter order create was already prepared; Vex will request approval for the existing pending intent.",
          })),
          preparedActionFollowUp: existingFollowUp,
        };
      }
      return fail(
        `Lighter preview ${preview.previewId} already has a live order execution intent (${existing.intentId}) in state ${existing.executionState}. It cannot be prepared again from the same preview.`,
      );
    }

    const intentId = `lighter-exec-${randomUUID()}`;
    // THE ENFORCEMENT POINT for the user's capital share, after credential
    // readiness and BEFORE the intent row exists. Admission and commitment are
    // one transaction under an account-scoped advisory lock, so two sessions
    // preparing at once serialize and only the budget-fitting total proceeds. A
    // breach throws `LIGHTER_CAPITAL_SHARE_EXCEEDED` naming both numbers; the
    // order is never resized to fit.
    const admissionReads = snapshot !== undefined && lighterPreviewAdmissionSnapshotFits(snapshot, preview)
      ? snapshot.reads
      : undefined;
    try {
      await admitLighterOrderCapitalCommitmentForPreview({
        intentId,
        preview,
        ...(admissionReads === undefined ? {} : { snapshot: admissionReads }),
      });
    } catch (error) {
      return fail(describeFailureForAgent(error));
    }
    const expiresAt = executionIntentExpiresAt(preview.expiresAt);
    const created = await withSessionControlLock(sessionId, (client) =>
      lighterOrderExecutionIntentsRepo.createApprovalPendingWith(client, {
        intentId,
        preview,
        credentialReadiness: readiness,
        expiresAt,
      }),
    );
    if (created === null) {
      return fail(`Lighter order execution intent ${intentId} already exists. Retry preparation.`);
    }

    let followUp: PreparedActionFollowUp;
    try {
      followUp = buildCreateApprovalFollowUp(created, preview);
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
    return {
      ...ok(approvalPreparedPayload(created, {
        status: "approval_prepared",
        message: "Lighter order create prepared; Vex will request approval before any signer path can run.",
      })),
      preparedActionFollowUp: followUp,
    };
}

export const LIGHTER_WRITE_HANDLERS: Record<string, ProtocolHandler> = {
  "lighter.order.create.prepare": prepareLighterOrderCreateApproval,

  "lighter.order.create": async (params, context) => {
    const sessionId = context.sessionId;
    if (!sessionId) return fail("Lighter order create requires a host session id.");
    const intentId = readRequiredString(params, "intentId");
    if (!intentId.ok) return fail(intentId.reason);
    // Full access is the platform-wide default for mutating tools
    // (`tools/dispatcher/protocol-route.ts` only blocks a RESTRICTED session
    // without approval); Lighter used to re-impose approval unconditionally on
    // top of that. An UNAPPROVED full-access dispatch has passed the spending
    // limits in `executeProtocolTool` and has no approval_queue row to bind
    // against - freshness (expiry) guards it instead. A full-access dispatch
    // RESUMING a card a spending limit raised is approved, and binds below
    // exactly as Restricted does (`../full-access-approval.ts`).
    const fullAccess = lighterRunsWithoutCard(context);
    if (!fullAccess && (!context.approved || !context.approvalId)) {
      return {
        success: false,
        output:
          "Lighter order create requires an approved Vex approval card for a prepared execution intent.",
        pendingApproval: true,
      };
    }

    const intent = await lighterOrderExecutionIntentsRepo.findByIntentId(sessionId, intentId.value);
    if (!intent) {
      const ocoIntent = await lighterOcoExecutionIntentsRepo.findByIntentId(
        sessionId,
        intentId.value,
      );
      if (ocoIntent !== null) {
        return executePreparedLighterOco(ocoIntent, context.approvalId ?? null, fullAccess, context.abortSignal, resolveLighterSigningOwnershipWallet(context));
      }
      return fail(`No Lighter order execution intent ${intentId.value} found in this session.`);
    }
    if (!fullAccess) {
      // Unreachable given the guard above (restricted + unapproved already
      // returned), but narrows `approvalId` to `string` for the binding call
      // instead of asserting past what the type actually proves here.
      if (!context.approvalId) return fail("Lighter order create requires an approval id to bind against.");
      try {
        await assertLighterOrderCreateApprovalBinding({
          approvalId: context.approvalId,
          sessionId,
          intent,
        });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    }
    if (Date.parse(intent.expiresAt) <= Date.now()) {
      await lighterOrderExecutionIntentsRepo.markApprovalDecision({
        intentId: intent.intentId,
        decision: "expired",
        approvalId: context.approvalId ?? null,
        reason: "approval resume observed an expired Lighter execution intent",
      });
      // This intent can never be approved now, so the capital it reserved at
      // prepare is released here instead of waiting for the next admission to
      // notice. Nothing was signed or sent.
      await retireLighterOrderCapitalCommitment({
        intentId: intent.intentId,
        reason: "approval_expired",
      });
      return fail(`Lighter order execution intent ${intent.intentId} expired before approval resume.`);
    }

    const approved = await lighterOrderExecutionIntentsRepo.markApprovalDecision({
      intentId: intent.intentId,
      decision: "approved",
      approvalId: context.approvalId ?? null,
      reason: fullAccess
        ? "auto-approved: session permission is full access"
        : "user approved exact Lighter order create intent",
    });
    if (approved === null) {
      return fail(`Lighter order execution intent ${intent.intentId} has already left approval_pending.`);
    }

    try {
      const plan = buildLighterOrderReadyForSignerPlan(approved);
      const deps = getConfiguredLighterCreateOrderExecutionDeps();
      if (deps === null) {
        return fail(
          "Lighter live order create dependencies are unavailable. No order was signed or submitted.",
        );
      }
      const execution = await executeApprovedLighterCreateOrder({
        abortSignal: context?.abortSignal,
        plan,
        deps,
        // `LIGHTER_SIGNING_OWNERSHIP_RECHECK`: this call's own session wallet,
        // resolved as the preview resolved it, re-checked before signing.
        sessionWallet: resolveLighterSigningOwnershipWallet(context),
      });
      return ok({
        source: "vex_lighter_live_order_create",
        ...execution,
        userGuidance: lighterLiveOrderCreateUserGuidance(execution),
      });
    } catch (err) {
      return fail(err instanceof Error ? err.message : String(err));
    }
  },
};
