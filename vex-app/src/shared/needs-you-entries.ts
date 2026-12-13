/**
 * WHAT COUNTS AS NEEDS YOU: the membership rules of the Needs you list, kept
 * where main and the renderer can both read them.
 *
 * The renderer's model (`renderer/features/vex/needs-you.ts`) words every row
 * for the title bar panel, the Vex sidebar and the Needs you page. Main's
 * notifier (`main/notifications/needs-you-notifier.ts`) raises the system
 * notification and sets the app icon's count. Both decide WHAT waits from the
 * rules here, from the same four reads, so the in-app count, the notification
 * and the badge can never disagree about what is waiting:
 *
 *   - every pending approval, app-wide (`approvals.listPendingAll`);
 *   - a withdrawal this app did not start (the withdrawal check);
 *   - a question the agent is waiting on (`askUser.listPending`), status
 *     `pending` only;
 *   - a mission session paused on a decision: `paused_error` (recover),
 *     `paused_plan_acceptance` (contract), `paused_user_form` (form).
 *     `paused_user` and `paused_wake` never count.
 *
 * An entry carries ids, a kind and an expiry, never a title, an amount, a
 * token or an address: main's notifier is built from entries alone, so the
 * words it shows cannot carry anything the user or the model wrote.
 *
 * Pure, and a leaf: types only from the shared schemas.
 */

import type { ApprovalPendingGlobalDto } from "./schemas/approvals.js";
import type { AskUserRequestDto } from "./schemas/ask-user.js";
import type { MissionRunStatus, SessionListItem } from "./schemas/sessions.js";
import type { VexCloudWithdrawalNotice } from "./schemas/vex-cloud-funding.js";

export type NeedsYouKind = "approval" | "recover" | "contract" | "form" | "withdrawal" | "question";

/** The mission kinds: a mission session paused on the user's decision. */
export type NeedsYouMissionKind = Extract<NeedsYouKind, "recover" | "contract" | "form">;

/**
 * Where an item was raised, as the notification may name it: a mission, a
 * chat, or neither (a Studio project, a session-less approval, Vex Inference).
 */
export type NeedsYouPlace = "mission" | "chat" | "elsewhere";

export interface NeedsYouEntry {
  /** `approval:{id}`, `mission:{sessionId}`, `withdrawal:{id}` or `question:{id}`. */
  readonly key: string;
  readonly kind: NeedsYouKind;
  readonly place: NeedsYouPlace;
  readonly sessionId: string | null;
  readonly projectId: string | null;
  /** The approval's id, for an approval entry. */
  readonly approvalId: string | null;
  /** When it stops waiting on its own (an approval's or a question's expiry, a withdrawal's release). */
  readonly expiresAt: string | null;
}

export const approvalNeedsYouKey = (approvalId: string): string => `approval:${approvalId}`;
export const missionNeedsYouKey = (sessionId: string): string => `mission:${sessionId}`;
export const questionNeedsYouKey = (requestId: string): string => `question:${requestId}`;
export const withdrawalNeedsYouKey = (withdrawalId: string): string => `withdrawal:${withdrawalId}`;

/** The decision a mission status waits on, or `null` when it waits on none. */
export function missionNeedsYouKindOf(status: MissionRunStatus | null): NeedsYouMissionKind | null {
  switch (status) {
    case "paused_error":
      return "recover";
    case "paused_plan_acceptance":
      return "contract";
    case "paused_user_form":
      return "form";
    default:
      return null;
  }
}

/** A question counts while the agent still waits on it. */
export function questionWaits(request: Pick<AskUserRequestDto, "status">): boolean {
  return request.status === "pending";
}

/** Approvals in Needs you's reading order: newest first. */
export function approvalsNewestFirst<T extends Pick<ApprovalPendingGlobalDto, "createdAt">>(
  rows: readonly T[],
): T[] {
  return [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export type NeedsYouApprovalRow = Pick<
  ApprovalPendingGlobalDto,
  "id" | "sessionId" | "projectId" | "createdAt" | "expiresAt"
>;
export type NeedsYouSessionRow = Pick<SessionListItem, "id" | "mode" | "missionStatus">;
export type NeedsYouQuestionRow = Pick<AskUserRequestDto, "id" | "sessionId" | "status" | "expiresAt">;
export type NeedsYouWithdrawalRow = Pick<VexCloudWithdrawalNotice, "withdrawalId" | "releaseAt">;

export interface NeedsYouEntriesInput {
  readonly approvals: readonly NeedsYouApprovalRow[];
  readonly sessions: readonly NeedsYouSessionRow[];
  readonly questions: readonly NeedsYouQuestionRow[];
  readonly withdrawals: readonly NeedsYouWithdrawalRow[];
}

function placeOfSession(sessionId: string | null, sessions: readonly NeedsYouSessionRow[]): NeedsYouPlace {
  if (sessionId === null) return "elsewhere";
  const session = sessions.find((row) => row.id === sessionId);
  if (session === undefined) return "elsewhere";
  return session.mode === "mission" ? "mission" : "chat";
}

/**
 * Everything waiting, in the Needs you list's own order: approvals newest
 * first, then withdrawals, then questions, then missions.
 */
export function needsYouEntriesOf(input: NeedsYouEntriesInput): readonly NeedsYouEntry[] {
  const approvals = approvalsNewestFirst(input.approvals).map(
    (row): NeedsYouEntry => ({
      key: approvalNeedsYouKey(row.id),
      kind: "approval",
      // A Studio project's approval is raised in its project, not a chat:
      // its session is the project's backing session.
      place: row.projectId !== null ? "elsewhere" : placeOfSession(row.sessionId, input.sessions),
      sessionId: row.sessionId,
      projectId: row.projectId,
      approvalId: row.id,
      expiresAt: row.expiresAt,
    }),
  );
  const withdrawals = input.withdrawals.map(
    (notice): NeedsYouEntry => ({
      key: withdrawalNeedsYouKey(notice.withdrawalId),
      kind: "withdrawal",
      place: "elsewhere",
      sessionId: null,
      projectId: null,
      approvalId: null,
      expiresAt: notice.releaseAt,
    }),
  );
  const questions = input.questions.filter(questionWaits).map(
    (request): NeedsYouEntry => ({
      key: questionNeedsYouKey(request.id),
      kind: "question",
      place: placeOfSession(request.sessionId, input.sessions),
      sessionId: request.sessionId,
      projectId: null,
      approvalId: null,
      expiresAt: request.expiresAt,
    }),
  );
  const missions: NeedsYouEntry[] = [];
  for (const session of input.sessions) {
    const kind = missionNeedsYouKindOf(session.missionStatus);
    if (kind === null) continue;
    missions.push({
      key: missionNeedsYouKey(session.id),
      kind,
      place: "mission",
      sessionId: session.id,
      projectId: null,
      approvalId: null,
      expiresAt: null,
    });
  }
  return [...approvals, ...withdrawals, ...questions, ...missions];
}
