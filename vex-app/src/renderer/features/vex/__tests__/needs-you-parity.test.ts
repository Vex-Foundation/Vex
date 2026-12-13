/**
 * ONE SOURCE OF TRUTH: the in-app Needs you model and main's notifier read
 * what waits by the same rules (`@shared/needs-you-entries.ts`). Over the
 * same reads, the in-app list's items and the entries the notification and
 * the app icon's count are built from are the same items, in the same order,
 * so the count on the icon is the count in the app.
 */

import { describe, expect, it } from "vitest";
import { needsYouEntriesOf } from "@shared/needs-you-entries.js";
import type { AskUserRequestDto } from "@shared/schemas/ask-user.js";
import type { VexCloudWithdrawalNotice } from "@shared/schemas/vex-cloud-funding.js";
import { needsYouModelOf } from "../needs-you.js";
import { approval, session, testId } from "./fixtures.js";

function question(overrides: Partial<AskUserRequestDto> = {}): AskUserRequestDto {
  return {
    id: testId(),
    sessionId: testId(),
    status: "pending",
    questions: [{ header: "Pick", question: "Which one?", multiSelect: false, options: [{ label: "A" }] }],
    answers: null,
    expiresAt: "2026-10-17T13:00:00.000Z",
    createdAt: "2026-10-17T12:00:00.000Z",
    updatedAt: "2026-10-17T12:00:00.000Z",
    ...overrides,
  };
}

const notice: VexCloudWithdrawalNotice = {
  withdrawalId: "wd_1",
  amountWei: "1000",
  destination: "0x1111111111111111111111111111111111111111",
  releaseAt: "2026-10-18T12:00:00.000Z",
  cancellable: true,
  createdAt: "2026-10-17T12:00:00.000Z",
};

describe("the in-app Needs you list and the notifier count the same items", () => {
  it("every kind, every status that does or does not count, in the same order", () => {
    const sessions = [
      session({ missionStatus: "paused_error" }),
      session({ missionStatus: "paused_plan_acceptance" }),
      session({ missionStatus: "paused_user_form" }),
      session({ missionStatus: "paused_user" }),
      session({ missionStatus: "paused_wake" }),
      session({ missionStatus: "running" }),
      session({ mode: "agent", missionStatus: null }),
    ];
    const approvals = [
      approval({ createdAt: "2026-10-17T12:00:00.000Z" }),
      approval({ createdAt: "2026-10-17T12:05:00.000Z", projectId: "4f0c8a52-1d7e-4c1b-9b8e-1f2a3b4c5d6e" }),
      approval({ createdAt: "2026-10-17T11:00:00.000Z", sessionId: null }),
    ];
    const questions = [question(), question({ status: "answered" }), question({ status: "expired" })];
    const model = needsYouModelOf({
      approvals: { ok: true, data: approvals },
      approvalsErrored: false,
      sessions,
      withdrawals: { state: "ready", notices: [notice], complete: true },
      questions,
      nowMs: Date.parse("2026-10-17T12:30:00.000Z"),
    });
    const entries = needsYouEntriesOf({ approvals, sessions, questions, withdrawals: [notice] });
    expect(model.count).toBe(entries.length);
    expect(entries.map((entry) => [entry.key, entry.kind])).toEqual(model.items.map((item) => [item.key, item.kind]));
    // Three approvals, the withdrawal, the one pending question, three missions.
    expect(entries).toHaveLength(8);
  });
});
