/**
 * Fixtures for the "Vex needs you" tests. HOSTILE on purpose: every field a
 * person or the model can write carries an amount, a token and an address
 * ("Swap 5 ETH to 0xabc"), so a test that finds none of it in a
 * notification proves the words never read those fields.
 */

import type { ApprovalPendingGlobalDto } from "@shared/schemas/approvals.js";
import type { AskUserRequestDto } from "@shared/schemas/ask-user.js";
import type { SessionListItem } from "@shared/schemas/sessions.js";
import type { VexCloudWithdrawalNotice } from "@shared/schemas/vex-cloud-funding.js";

export const HOSTILE_TITLE = "Swap 5 ETH to 0xabc";
export const HOSTILE_ADDRESS = "0xabc0000000000000000000000000000000000def";

/** Every string a notification must never contain. */
export const HOSTILE_FRAGMENTS: readonly string[] = [
  "Swap",
  "ETH",
  "0xabc",
  "0xABC",
  "USDC",
  "4012.5",
  "250000000000000000",
  "Treasury",
  "rebalance",
  "Which wallet",
];

let sequence = 0;

export function uuid(): string {
  sequence += 1;
  return `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
}

export function hostileSession(overrides: Partial<SessionListItem> = {}): SessionListItem {
  return {
    id: uuid(),
    mode: "mission",
    permission: "restricted",
    title: `${HOSTILE_TITLE} Treasury rebalance`,
    initialGoal: `Buy 4012.5 USDC of ETH and send to ${HOSTILE_ADDRESS}`,
    startedAt: "2026-12-13T10:00:00.000Z",
    endedAt: null,
    missionStatus: null,
    pinnedAt: null,
    ...overrides,
  };
}

export function hostileApproval(overrides: Partial<ApprovalPendingGlobalDto> = {}): ApprovalPendingGlobalDto {
  return {
    id: uuid(),
    sessionId: null,
    toolCallId: null,
    toolName: "wallet.swap",
    status: "pending",
    permissionAtEnqueue: "restricted",
    createdAt: "2026-12-13T12:00:00.000Z",
    resolvedAt: null,
    reasoningPreview: `${HOSTILE_TITLE} because ETH is at 4012.5 USDC`,
    actionKind: "user_wallet_broadcast",
    riskLevel: "high",
    preview: {
      toolName: "swap",
      criticalArgs: { amount: "5", tokenIn: "ETH", tokenOut: "USDC", to: HOSTILE_ADDRESS },
    },
    expiresAt: null,
    decision: null,
    decisionReason: null,
    executionStatus: null,
    origin: "agent",
    projectId: null,
    requestedByClient: null,
    sessionTitle: HOSTILE_TITLE,
    projectName: `${HOSTILE_TITLE} project`,
    ...overrides,
  };
}

export function hostileQuestion(overrides: Partial<AskUserRequestDto> = {}): AskUserRequestDto {
  return {
    id: uuid(),
    sessionId: uuid(),
    status: "pending",
    questions: [
      {
        header: HOSTILE_TITLE,
        question: `Which wallet should send 5 ETH to ${HOSTILE_ADDRESS}?`,
        multiSelect: false,
        options: [{ label: "Treasury", description: "4012.5 USDC" }],
      },
    ],
    answers: null,
    expiresAt: "2026-12-13T13:00:00.000Z",
    createdAt: "2026-12-13T12:00:00.000Z",
    updatedAt: "2026-12-13T12:00:00.000Z",
    ...overrides,
  };
}

export function hostileWithdrawal(overrides: Partial<VexCloudWithdrawalNotice> = {}): VexCloudWithdrawalNotice {
  return {
    withdrawalId: uuid(),
    amountWei: "250000000000000000",
    destination: HOSTILE_ADDRESS,
    releaseAt: "2026-12-14T12:00:00.000Z",
    cancellable: true,
    createdAt: "2026-12-13T12:00:00.000Z",
    ...overrides,
  };
}
