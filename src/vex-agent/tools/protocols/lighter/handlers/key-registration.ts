import { getAddress } from "viem";

import { getLighterClient } from "@tools/lighter/client.js";
import { getLighterFeePolicy } from "@tools/lighter/fee-policy.js";
import { readLighterApiKeySlotObservation } from "@tools/lighter/wallet-funding/api-key-slots.js";
import { readUniqueLighterMasterAccount } from "@tools/lighter/wallet-funding/account-ownership.js";
import { getLighterFundingDeployment } from "@tools/lighter/wallet-funding/deployments.js";
import { buildLighterKeyRegistrationApprovalDisclosure } from "@tools/lighter/wallet-funding/key-registration-approval-disclosure.js";
import type { LighterEnvironment } from "@tools/lighter/constants.js";
import * as keyIntentsRepo from "@vex-agent/db/repos/lighter-key-registration-intents.js";
import { listUnresolvedDepositsForWallet } from "@vex-agent/db/repos/lighter-onboarding-intents.js";
import {
  isLighterIntegrationEnabled,
  setLighterIntegrationEnabled,
} from "@vex-agent/db/repos/lighter-integration-settings.js";
import {
  getLighterOnboardingWorkflow,
  restartFailedLighterKeyRegistrationWorkflowWith,
  transitionLighterOnboardingWorkflowWith,
  type LighterOnboardingWorkflowRow,
} from "@vex-agent/db/repos/lighter-onboarding-workflows.js";
import {
  withSessionControlLock,
  withSessionControlLocks,
} from "@vex-agent/engine/runtime/lease-and-status/session-control-lock.js";
import { resolveSelectedAddress, walletScopeErrorToResult } from "@vex-agent/tools/internal/wallet/resolve.js";
import {
  buildProductionLighterDepositRepairDeps,
  repairLighterDepositIntent,
} from "@vex-agent/sync/lighter-deposit-repair.js";
import logger from "@utils/logger.js";
import type { ApprovalPreviewScalar, PreparedActionFollowUp } from "../../../types.js";
import { fail, ok } from "../../handler-helpers.js";
import type { ProtocolHandler } from "../../types.js";
import { assertLighterKeyRegistrationApprovalBinding } from "../key-registration-approval-binding.js";
import {
  getConfiguredLighterKeyRegistrationExecutor,
  LIGHTER_KEY_REGISTRATION_EXPIRY_GRACE_MS,
  type LighterKeyRegistrationExecutor,
} from "../key-registration-execution.js";
import { getConfiguredLighterKeyRegistrationCredentialPreparer } from "../key-registration-preparation.js";
import { readEnvironment } from "../params.js";
import { lighterRunsWithoutCard } from "../full-access-approval.js";

const INTENT_TTL_MS = 15 * 60 * 1_000;

async function resolveOrAdoptExistingAccount(
  sessionId: string,
  environment: LighterEnvironment,
  walletAddress: string,
): Promise<LighterOnboardingWorkflowRow | null> {
  let workflow = await getLighterOnboardingWorkflow(environment, walletAddress);
  if (workflow?.workflowState !== "integration_enabled") return workflow;

  const accountIndex = await readUniqueLighterMasterAccount(
    getLighterClient(),
    environment,
    walletAddress,
  );
  const adopted = await withSessionControlLock(sessionId, (client) =>
    transitionLighterOnboardingWorkflowWith(client, {
      environment,
      walletAddress,
      expectedStates: ["integration_enabled"],
      nextState: "account_resolved",
      resolvedAccountIndex: accountIndex,
    }));
  if (adopted !== null) return adopted;

  workflow = await getLighterOnboardingWorkflow(environment, walletAddress);
  if (
    workflow?.workflowState === "account_resolved"
    && workflow.resolvedAccountIndex === accountIndex
  ) {
    return workflow;
  }
  throw new Error("The Lighter onboarding workflow changed while adopting the owned account.");
}

/**
 * The deposit that precedes this key, reconciled ON DEMAND rather than waited
 * for.
 *
 * `account_resolved` - the state this handler requires - is written only when
 * a deposit is PROVEN credited, and that proof is produced by the 30-second
 * background repair sweep. Lighter itself credits the L2 account in seconds,
 * so anything watching the live account (the setup modal polls its collateral)
 * legitimately sees the deposit land and moves on to the key while the local
 * proof is still up to half a minute away. That window refused a key
 * registration for an account that plainly exists.
 *
 * So the same evidence-only repair runs here, for this wallet's own unresolved
 * deposits, exactly as `lighter.deposit.status` runs it. It signs nothing,
 * sends nothing and invents nothing: a deposit that is not provably credited
 * stays unresolved and the refusal below still stands.
 */
async function reconcileDepositsBehindKeyRegistration(
  environment: LighterEnvironment,
  walletAddress: string,
): Promise<boolean> {
  let pending;
  try {
    pending = await listUnresolvedDepositsForWallet(environment, walletAddress);
  } catch {
    return false;
  }
  if (pending.length === 0) return false;
  let advanced = false;
  const deps = buildProductionLighterDepositRepairDeps();
  for (const intent of pending) {
    try {
      const report = await repairLighterDepositIntent(intent, deps);
      if (report.resolution === "credited") advanced = true;
    } catch (cause) {
      // A read that will not answer leaves the deposit exactly as it was; the
      // sweep owns the retry. Key registration then refuses as before.
      logger.warn("lighter.key_registration.deposit_reconcile_failed", {
        environment,
        intentId: intent.intentId,
        errorKind: cause instanceof Error ? cause.name : "UnknownError",
      });
    }
  }
  return advanced;
}

export function buildKeyRegistrationApprovalFollowUp(
  intent: keyIntentsRepo.LighterKeyRegistrationReservationRow,
): PreparedActionFollowUp {
  const disclosure = buildLighterKeyRegistrationApprovalDisclosure(intent);
  const criticalArgs: Record<string, ApprovalPreviewScalar> = {
    toolId: "lighter.key.register",
    intentId: intent.intentId,
    environment: intent.environment,
    walletAddress: disclosure.walletAddress,
    ethereumChainId: disclosure.ethereumChainId,
    lighterChainId: disclosure.lighterChainId,
    accountIndex: disclosure.accountIndex,
    apiKeyIndex: disclosure.apiKeyIndex,
    registrationNonce: disclosure.registrationNonce,
    publicKey: disclosure.publicKey,
    publicKeyFingerprint: disclosure.publicKeyFingerprint,
    vaultCredentialId: disclosure.vaultCredentialId,
    summary: disclosure.summary,
    authorityNote: disclosure.authorityNote,
    signatureNote: disclosure.signatureNote,
    scopeNote: disclosure.scopeNote,
  };
  return {
    toolName: "execute_tool",
    args: {
      toolId: "lighter.key.register",
      params: { intentId: intent.intentId },
    },
    expiresAt: intent.expiresAt.toISOString(),
    approvalPreview: {
      toolName: "key.register",
      namespace: "lighter",
      criticalArgs,
    },
  };
}

function approvalPreparedPayload(
  intent: keyIntentsRepo.LighterKeyRegistrationReservationRow,
  reissued = false,
): Record<string, unknown> {
  const disclosure = buildLighterKeyRegistrationApprovalDisclosure(intent);
  return {
    source: "vex_lighter_key_registration_intent",
    status: reissued ? "approval_reissued" : "approval_prepared",
    message: reissued
      ? "The unchanged Lighter key registration is safe to retry; Vex will request a fresh approval for the exact same account, slot, public key, and nonce."
      : "Lighter key registration prepared; Vex will request approval for this exact account, slot, public key, and nonce.",
    intentId: intent.intentId,
    environment: intent.environment,
    walletAddress: disclosure.walletAddress,
    accountIndex: disclosure.accountIndex,
    apiKeyIndex: disclosure.apiKeyIndex,
    registrationNonce: disclosure.registrationNonce,
    publicKeyFingerprint: disclosure.publicKeyFingerprint,
    publicKeyFingerprintDisplay: disclosure.publicKeyFingerprintDisplay,
    summary: disclosure.summary,
    authorityNote: disclosure.authorityNote,
    signatureNote: disclosure.signatureNote,
    scopeNote: disclosure.scopeNote,
    expiresAt: intent.expiresAt.toISOString(),
    approvalUi: {
      surface: "approval_card",
      approveLabel: "Approve key registration",
      rejectLabel: "Reject",
    },
    userGuidance:
      "Vex prepared the remaining secure trading setup and an approval card is available in the app. Tell the user to review and approve that setup if they want to continue. Do not ask them for or require them to validate account indexes, API-key indexes, nonces, fingerprints, or key material unless they explicitly request technical details.",
  };
}

/** Registration states whose signed transaction may have been sent. */
const POSSIBLY_SENT_REGISTRATION_STATES: ReadonlySet<string> = new Set([
  "key_registration_tx_staged",
  "change_pub_key_submitted",
  "ambiguous",
]);

/**
 * Clear what a stranded registration left behind before this prepare decides
 * anything, so setup's "Continue" can start a fresh registration instead of
 * refusing forever.
 *
 *  - A live registration whose signed transaction may have been sent, and
 *    whose signed expiry plus the grace has passed, is handed to the
 *    evidence-only reconcile. It either finishes (the key landed) or, when
 *    Lighter never used its nonce, is marked failed. It never signs or sends.
 *  - A workflow left `failed` by a registration that provably never executed
 *    is returned to `account_resolved` so a fresh slot can be reserved.
 *
 * Anything else is returned untouched and the checks that follow still apply.
 */
async function recoverStrandedKeyRegistration(input: {
  readonly sessionId: string;
  readonly environment: LighterEnvironment;
  readonly walletAddress: string;
  readonly accountIndex: number;
  readonly workflow: LighterOnboardingWorkflowRow;
  readonly walletResolution: Parameters<LighterKeyRegistrationExecutor["reconcile"]>[0]["walletResolution"];
  readonly walletPolicy: Parameters<LighterKeyRegistrationExecutor["reconcile"]>[0]["walletPolicy"];
}): Promise<LighterOnboardingWorkflowRow> {
  let workflow = input.workflow;
  const live = await keyIntentsRepo.findLiveLighterKeyRegistrationIntentForAccount(
    input.environment,
    input.accountIndex,
  );
  const expiredAtMs = live?.registrationTxExpiredAt == null ? Number.NaN : Number(live.registrationTxExpiredAt);
  const executor = getConfiguredLighterKeyRegistrationExecutor();
  if (
    live !== null
    && executor !== null
    && live.walletAddress.toLowerCase() === input.walletAddress.toLowerCase()
    && POSSIBLY_SENT_REGISTRATION_STATES.has(live.executionState)
    && Number.isSafeInteger(expiredAtMs)
    && Date.now() > expiredAtMs + LIGHTER_KEY_REGISTRATION_EXPIRY_GRACE_MS
  ) {
    try {
      await executor.reconcile({
        sessionId: input.sessionId,
        intentId: live.intentId,
        walletResolution: input.walletResolution,
        walletPolicy: input.walletPolicy,
      });
    } catch (error) {
      logger.warn("lighter.key_registration.stranded_reconcile_failed", {
        environment: input.environment,
        error: error instanceof Error ? error.message : String(error),
      });
    }
    workflow = (await getLighterOnboardingWorkflow(input.environment, input.walletAddress)) ?? workflow;
  }
  if (workflow.workflowState === "failed") {
    const restarted = await withSessionControlLock(input.sessionId, (client) =>
      restartFailedLighterKeyRegistrationWorkflowWith(client, {
        environment: input.environment,
        walletAddress: input.walletAddress,
        accountIndex: input.accountIndex,
      }));
    if (restarted !== null) workflow = restarted;
  }
  return workflow;
}

async function resolveOrReserveIntent(input: {
  readonly sessionId: string;
  readonly environment: LighterEnvironment;
  readonly walletAddress: string;
  readonly accountIndex: number;
}): Promise<keyIntentsRepo.LighterKeyRegistrationReservationRow> {
  const existing = await keyIntentsRepo.findLiveLighterKeyRegistrationIntentForAccount(
    input.environment,
    input.accountIndex,
  );
  if (existing !== null) return existing;

  const observation = await readLighterApiKeySlotObservation({
    client: getLighterClient(),
    environment: input.environment,
    accountIndex: input.accountIndex,
  });
  const reservation = await withSessionControlLock(input.sessionId, (client) =>
    keyIntentsRepo.reserveLighterApiKeySlotWith(client, {
      sessionId: input.sessionId,
      environment: input.environment,
      walletAddress: input.walletAddress,
      chainId: getLighterFundingDeployment(input.environment).settlementChainId,
      accountIndex: input.accountIndex,
      observation,
      expiresAt: new Date(Date.now() + INTENT_TTL_MS),
    }));
  return reservation.reservation;
}

async function prepareApprovalPendingIntent(
  intent: keyIntentsRepo.LighterKeyRegistrationReservationRow,
  sessionId: string,
): Promise<keyIntentsRepo.LighterKeyRegistrationReservationRow> {
  if (intent.sessionId !== sessionId) {
    throw new Error(
      `Lighter key-registration intent ${intent.intentId} belongs to another session and cannot be reused.`,
    );
  }
  let current = intent;
  if (current.executionState === "slot_reserved") {
    const preparer = getConfiguredLighterKeyRegistrationCredentialPreparer();
    if (preparer === null) {
      throw new Error(
        "The privileged Lighter key-registration credential preparer is unavailable. No key was generated.",
      );
    }
    const prepared = await preparer.prepare({ sessionId, intentId: current.intentId });
    current = await keyIntentsRepo.findLighterKeyRegistrationIntent(current.intentId)
      ?? (() => { throw new Error("Encrypted Lighter key metadata was not durably readable."); })();
    if (
      prepared.intentId !== current.intentId
      || prepared.environment !== current.environment
      || prepared.accountIndex !== current.accountIndex
      || prepared.apiKeyIndex !== current.apiKeyIndex
      || prepared.vaultCredentialId !== current.vaultCredentialId
      || prepared.publicKey !== current.publicKey
      || prepared.publicKeyFingerprint !== current.publicKeyFingerprint
    ) {
      throw new Error("Privileged Lighter key preparation did not match durable public metadata.");
    }
  }
  if (current.executionState === "key_generated_encrypted") {
    const observedAt = new Date();
    const nonce = await getLighterClient().getNextNonce(current.environment, {
      accountIndex: current.accountIndex,
      apiKeyIndex: current.apiKeyIndex,
    });
    if (
      nonce.code !== 200
      || !Number.isSafeInteger(nonce.nonce)
      || nonce.nonce < 0
      || nonce.nonce > Number((1n << 48n) - 1n)
    ) {
      throw new Error(
        "Lighter did not return a valid public next nonce for the reserved API-key slot.",
      );
    }
    const approvalPending = await withSessionControlLock(sessionId, (client) =>
      keyIntentsRepo.markLighterKeyRegistrationApprovalPendingWith(client, {
        intentId: current.intentId,
        sessionId,
        registrationNonce: String(nonce.nonce),
        observedAt,
      }));
    if (approvalPending === null) {
      throw new Error("Lighter key registration lost its approval-preparation lifecycle transition.");
    }
    current = approvalPending;
  }
  if (isPristineApprovedIntent(current)) {
    const renewed = await withSessionControlLock(sessionId, (client) =>
      keyIntentsRepo.renewPristineApprovedLighterKeyRegistrationIntentWith(client, {
        intentId: current.intentId,
        sessionId,
        expiresAt: new Date(Date.now() + INTENT_TTL_MS),
      }));
    if (renewed === null) {
      throw new Error(
        "Lighter key registration could not renew the pristine approved intent for retry.",
      );
    }
    current = renewed;
  }
  if (
    current.executionState !== "approval_pending"
    && !isPristineApprovedIntent(current)
  ) {
    throw new Error(
      `Lighter key-registration intent ${current.intentId} is already in ${current.executionState}.`,
    );
  }
  return current;
}

function isPristineApprovedIntent(
  intent: keyIntentsRepo.LighterKeyRegistrationReservationRow,
): boolean {
  return intent.executionState === "approved"
    && intent.approvalStatus === "approved"
    && intent.registrationTxType === null
    && intent.registrationTxHash === null
    && intent.registrationTxExpiredAt === null
    && intent.registrationTxStagedAt === null
    && intent.registrationSubmittedTxHash === null
    && intent.registrationSubmitCode === null
    && intent.registrationPredictedExecutionTimeMs === null
    && intent.registrationSubmitAcceptedAt === null
    && intent.registrationAmbiguityReason === null
    && intent.registrationKeyVerifiedAt === null
    && intent.registrationClientCheckedAt === null
    && intent.postRegistrationNonce === null
    && intent.registrationNonceSynchronizedAt === null
    && intent.registrationActivatedAt === null;
}

export const LIGHTER_KEY_REGISTRATION_HANDLERS: Record<string, ProtocolHandler> = {
  "lighter.key.register.prepare": async (params, context) => {
    const sessionId = context.sessionId;
    if (!sessionId) return fail("Lighter key-registration preparation requires a host session id.");
    const environment = readEnvironment(params);
    if (!environment.ok) return fail(environment.reason);
    let walletAddress: string;
    try {
      walletAddress = getAddress(
        resolveSelectedAddress(context.walletResolution, context.walletPolicy, "eip155"),
      );
    } catch (error) {
      return walletScopeErrorToResult(error);
    }
    if (!(await isLighterIntegrationEnabled(environment.value, walletAddress))) {
      try {
        await setLighterIntegrationEnabled({
          environment: environment.value,
          walletAddress,
          enabled: true,
        });
      } catch (error) {
        return fail(
          `Vex could not start managed Lighter setup for the selected wallet: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    let workflow: LighterOnboardingWorkflowRow | null;
    try {
      workflow = await resolveOrAdoptExistingAccount(
        sessionId,
        environment.value,
        walletAddress,
      );
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
    // No resolved account yet: a deposit of this wallet's may already be
    // credited on Lighter and simply not proven locally (see
    // `reconcileDepositsBehindKeyRegistration`). Prove it now, then ask again.
    if (workflow === null || workflow.resolvedAccountIndex === null) {
      if (await reconcileDepositsBehindKeyRegistration(environment.value, walletAddress)) {
        try {
          workflow = await resolveOrAdoptExistingAccount(
            sessionId,
            environment.value,
            walletAddress,
          );
        } catch (error) {
          return fail(error instanceof Error ? error.message : String(error));
        }
      }
    }
    if (workflow === null || workflow.resolvedAccountIndex === null) {
      return fail(
        "Lighter key registration requires a Phase 2-resolved account owned by the selected wallet.",
      );
    }
    const resolvedAccountIndex = workflow.resolvedAccountIndex;
    workflow = await recoverStrandedKeyRegistration({
      sessionId,
      environment: environment.value,
      walletAddress,
      accountIndex: resolvedAccountIndex,
      workflow,
      walletResolution: context.walletResolution,
      walletPolicy: context.walletPolicy,
    });
    if (
      workflow.workflowState !== "account_resolved"
      && workflow.workflowState !== "key_generated_encrypted"
      && workflow.workflowState !== "key_registration_approval_pending"
    ) {
      return fail(
        `Lighter onboarding workflow is in ${workflow.workflowState}; key registration cannot be prepared from this state.`,
      );
    }
    if (getConfiguredLighterKeyRegistrationCredentialPreparer() === null) {
      return fail(
        "The privileged Lighter key-registration credential preparer is unavailable. No slot was reserved and no key was generated.",
      );
    }
    try {
      let reserved = await resolveOrReserveIntent({
        sessionId,
        environment: environment.value,
        walletAddress,
        accountIndex: resolvedAccountIndex,
      });
      if (reserved.walletAddress.toLowerCase() !== walletAddress.toLowerCase()) {
        return fail("The durable key-registration reservation belongs to a different wallet.");
      }
      if (reserved.sessionId !== sessionId) {
        // The intent is owned by another (usually closed) session. Ownership is
        // by WALLET, not session: this session's selected wallet already matched
        // above, so adopt the never-signed intent here and reset it to
        // approval_pending for a fresh approval. A registration that ever staged
        // or submitted a transaction is refused - it may be live on-chain and
        // must be reconciled from provider evidence, not re-driven blindly.
        const adopted = await withSessionControlLocks(
          [reserved.sessionId, sessionId],
          (client) => keyIntentsRepo.adoptResumableLighterKeyRegistrationPreparationWith(client, {
            intentId: reserved.intentId,
            sessionId,
            environment: reserved.environment,
            walletAddress: reserved.walletAddress,
            accountIndex: reserved.accountIndex,
            expiresAt: new Date(Date.now() + INTENT_TTL_MS),
          }),
        );
        if (adopted === null) {
          return fail(
            `Lighter key-registration intent ${reserved.intentId} has already staged or submitted a registration and cannot be resumed from preparation. `
            + "Reconcile it from provider evidence before starting a new registration for this wallet.",
          );
        }
        reserved = adopted;
      }
      const reissuingApproval = isPristineApprovedIntent(reserved);
      const approvalPending = await prepareApprovalPendingIntent(reserved, sessionId);
      return {
        ...ok(approvalPreparedPayload(approvalPending, reissuingApproval)),
        preparedActionFollowUp: buildKeyRegistrationApprovalFollowUp(approvalPending),
      };
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
  },

  "lighter.key.register": async (params, context) => {
    const sessionId = context.sessionId;
    if (!sessionId) return fail("Lighter key registration requires a host session id.");
    const intentId = params.intentId;
    if (typeof intentId !== "string" || intentId.trim().length === 0) {
      return fail("Missing required: intentId.");
    }
    const fullAccess = lighterRunsWithoutCard(context);
    if (!fullAccess && (!context.approved || !context.approvalId)) {
      return {
        success: false,
        output:
          "Lighter key registration requires an approved Vex approval card for a prepared registration intent.",
        pendingApproval: true,
      };
    }
    const intent = await keyIntentsRepo.findLighterKeyRegistrationIntent(intentId.trim());
    if (intent === null || intent.sessionId !== sessionId) {
      return fail(`No Lighter key-registration intent ${intentId} exists in this session.`);
    }
    if (!(await isLighterIntegrationEnabled(intent.environment, intent.walletAddress))) {
      return fail(
        "Lighter was disabled for this wallet before key registration. Nothing was signed or submitted.",
      );
    }
    if (
      (intent.executionState === "approval_pending" || intent.executionState === "approved")
      && intent.expiresAt.getTime() <= Date.now()
    ) {
      return fail(`Lighter key-registration intent ${intent.intentId} expired before approval resume.`);
    }
    if (!fullAccess) {
      if (!context.approvalId) return fail("Lighter key registration requires an approval id to bind against.");
      try {
        await assertLighterKeyRegistrationApprovalBinding({
          approvalId: context.approvalId,
          sessionId,
          intent,
        });
      } catch (error) {
        return fail(error instanceof Error ? error.message : String(error));
      }
    }
    const approved = intent.executionState === "approval_pending"
      ? await withSessionControlLock(sessionId, (client) =>
        keyIntentsRepo.markLighterKeyRegistrationApprovedWith(client, {
          intentId: intent.intentId,
          sessionId,
          approvalId: context.approvalId ?? null,
          reason: fullAccess
            ? "auto-approved: session permission is full access"
            : "user approved exact Lighter key registration intent",
        }))
      : intent.approvalStatus === "approved" ? intent : null;
    if (approved === null) {
      return fail(`Lighter key-registration intent ${intent.intentId} is not approval-authorized.`);
    }
    const executor = getConfiguredLighterKeyRegistrationExecutor();
    if (executor === null) {
      return ok({
        source: "vex_lighter_key_registration",
        status: "approval_recorded_execution_closed",
        intentId: approved.intentId,
        executionState: approved.executionState,
        message:
          "Lighter key-registration approval was recorded, but the privileged execution boundary is unavailable. Nothing was signed or submitted.",
      });
    }
    try {
      const result = await executor.execute({
        sessionId,
        intentId: approved.intentId,
        walletResolution: context.walletResolution,
        walletPolicy: context.walletPolicy,
        abortSignal: context.abortSignal,
      });
      return ok(result.status === "active" && getLighterFeePolicy(approved.environment) !== null
        ? { ...result,
            message: "The local trading key is active. Continue Lighter fee authorization before preparing a new fee-bearing trade.",
            nextToolId: "lighter.fees.approve.prepare",
            nextParams: { environment: approved.environment },
            userGuidance: "Prepare the VEX fee approval now in this chat. The host card is consent; do not ask for another chat confirmation or account details.",
          }
        : result);
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
  },
};
