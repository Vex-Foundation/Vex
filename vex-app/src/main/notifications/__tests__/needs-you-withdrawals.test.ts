/**
 * The withdrawal check as the notifier sees it: the last answer of the read
 * the app already makes, by the in-app list's rules, ids and times only.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  knownWithdrawalNotices,
  onWithdrawalNoticesChanged,
  recordWithdrawalNoticesRead,
  resetWithdrawalNoticesForTests,
} from "../needs-you-withdrawals.js";
import { hostileWithdrawal } from "./needs-you-fixtures.js";

afterEach(() => {
  resetWithdrawalNoticesForTests();
});

describe("the withdrawal notices the notifier counts", () => {
  it("keeps a signed-in read's ids, keeps them through a failed read, and clears on signed out or locked", () => {
    const changed = vi.fn();
    onWithdrawalNoticesChanged(changed);
    const notice = hostileWithdrawal();
    recordWithdrawalNoticesRead({
      ok: true,
      value: { state: "signed_in", notices: [notice], complete: true, checkedAt: "2026-12-13T12:00:00.000Z" },
    });
    expect(knownWithdrawalNotices()).toEqual([{ withdrawalId: notice.withdrawalId, releaseAt: notice.releaseAt }]);
    recordWithdrawalNoticesRead({ ok: false });
    expect(knownWithdrawalNotices()).toHaveLength(1);
    recordWithdrawalNoticesRead({ ok: true, value: { state: "locked" } });
    expect(knownWithdrawalNotices()).toEqual([]);
    recordWithdrawalNoticesRead({ ok: true, value: { state: "signed_out" } });
    expect(changed).toHaveBeenCalledTimes(2);
  });
});
