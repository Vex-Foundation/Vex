/**
 * A14/A18 — the fork/edit hover keys and their behavior hook. The pinned
 * laws: history is never rewritten (edit only writes a composer draft,
 * branch only creates a NEW session); a user row's branch key anchors at
 * the PRECEDING message; blocked outcomes surface actionable copy and
 * change nothing; a branch call never fires twice while one is minting.
 */

import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JSX } from "react";
import { TranscriptMessage } from "../../TranscriptMessage.js";
import { useMessageForkActions } from "../../SessionTranscript/useMessageForkActions.js";
import type { TranscriptEntry } from "../../transcriptRowModel.js";
import {
  draftKeyFor,
  readDraft,
  resetDraftsForTest,
} from "../../../../lib/composer-drafts.js";
import { notifications } from "../../../../lib/notifications/index.js";
import { FullAccessConfirmationAfterRefusal } from "../../../spend/FullAccessSpendGate.js";
import { installSpendBridge, LIMITS, TOUCH_OFF } from "../../../spend/__tests__/spend-bridge.js";

/**
 * The transient toast is a notification-model entry since B2.2: the store that
 * held one message and forgot it is gone, so the assertions read the model's
 * newest retained item instead of a slot.
 */
function latestToastText(): string | null {
  return notifications.getSnapshot().items[0]?.message ?? null;
}

import { useUiStore } from "../../../../stores/uiStore.js";

const SESSION_ID = "00000000-0000-4000-8000-00000000000a";
const BRANCH_ID = "00000000-0000-4000-8000-00000000000b";

const branchInvoke = vi.fn();

function branchedSession(): Record<string, unknown> {
  return {
    id: BRANCH_ID,
    mode: "agent",
    permission: "restricted",
    title: "Branch",
    initialGoal: null,
    startedAt: new Date().toISOString(),
    endedAt: null,
    missionStatus: null,
    pinnedAt: null,
  };
}

function row(
  id: number,
  variant: "assistant" | "user",
  content: string,
): TranscriptEntry {
  return {
    id,
    variant,
    label: null,
    content,
    createdAt: "2026-08-20T10:00:00.000Z",
    reasoning: null,
  };
}

/** Mounts the hook against real rows and renders the actionable messages. */
function Harness({ rows }: { readonly rows: readonly TranscriptEntry[] }): JSX.Element {
  const forkActions = useMessageForkActions({ sessionId: SESSION_ID, rows });
  return (
    <>
      {rows.map((r) => (
        <TranscriptMessage
          key={r.id}
          row={r}
          onEditMessage={forkActions.onEditMessage}
          onEditInNewBranch={forkActions.onEditInNewBranch}
          onBranchFrom={forkActions.onBranchFrom}
        />
      ))}
    </>
  );
}

function mount(rows: readonly TranscriptEntry[]) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <Harness rows={rows} />
    </QueryClientProvider>,
  );
}

const CONVERSATION: readonly TranscriptEntry[] = [
  row(10, "user", "first ask"),
  row(11, "assistant", "first answer"),
  row(12, "user", "second ask"),
  row(13, "assistant", "second answer"),
];

beforeEach(() => {
  vi.clearAllMocks();
  resetDraftsForTest();
  useUiStore.getState().setActiveSessionId(SESSION_ID);
  branchInvoke.mockResolvedValue({
    ok: true,
    data: { outcome: "created", session: branchedSession() },
  });
  (window as unknown as { vex: unknown }).vex = {
    sessions: { branch: branchInvoke, list: vi.fn(), get: vi.fn() },
  };
});
afterEach(() => {
  cleanup();
  notifications.reset();
});

describe("edit message (A18)", () => {
  it("edit writes the message text into THIS session's composer draft and rewrites no history", () => {
    const { getAllByLabelText } = mount(CONVERSATION);
    fireEvent.click(getAllByLabelText("Edit message")[1]!);
    expect(readDraft(draftKeyFor(SESSION_ID))).toBe("second ask");
    // No IPC fired: editing is a local draft, the tape is untouched.
    expect(branchInvoke).not.toHaveBeenCalled();
  });
});

describe("branch from an assistant reply (A14)", () => {
  it("anchors at the reply itself, switches to the created session, and seeds no draft", async () => {
    const { getAllByLabelText } = mount(CONVERSATION);
    fireEvent.click(getAllByLabelText("Branch from here")[0]!);
    await waitFor(() =>
      expect(branchInvoke).toHaveBeenCalledWith({
        sourceId: SESSION_ID,
        messageId: 11,
      }),
    );
    await waitFor(() =>
      expect(useUiStore.getState().activeSessionId).toBe(BRANCH_ID),
    );
    expect(readDraft(draftKeyFor(BRANCH_ID))).toBe("");
  });
});

describe("edit in a new branch (A18 one-gesture)", () => {
  it("anchors at the message PRECEDING the edited user message and seeds the branch composer with the text", async () => {
    const { getAllByLabelText } = mount(CONVERSATION);
    // Second user message (id 12): its predecessor on the tape is id 11.
    fireEvent.click(getAllByLabelText("Edit in a new branch")[1]!);
    await waitFor(() =>
      expect(branchInvoke).toHaveBeenCalledWith({
        sourceId: SESSION_ID,
        messageId: 11,
      }),
    );
    await waitFor(() =>
      expect(useUiStore.getState().activeSessionId).toBe(BRANCH_ID),
    );
    expect(readDraft(draftKeyFor(BRANCH_ID))).toBe("second ask");
  });

  it("the FIRST message has nothing before it: no IPC fires and the toast says so", async () => {
    const { getAllByLabelText } = mount(CONVERSATION);
    fireEvent.click(getAllByLabelText("Edit in a new branch")[0]!);
    await waitFor(() =>
      expect(latestToastText()).toBe(
        "Nothing before this message to branch from.",
      ),
    );
    expect(branchInvoke).not.toHaveBeenCalled();
  });
});

describe("blocked outcomes and failures", () => {
  it("a blocked outcome surfaces actionable copy and never switches the active session", async () => {
    branchInvoke.mockResolvedValue({
      ok: true,
      data: { outcome: "open_tool_batch" },
    });
    const { getAllByLabelText } = mount(CONVERSATION);
    fireEvent.click(getAllByLabelText("Branch from here")[0]!);
    await waitFor(() =>
      expect(latestToastText()).toContain("hasn't finished"),
    );
    expect(useUiStore.getState().activeSessionId).toBe(SESSION_ID);
  });

  it("a transport error surfaces as a toast and the mutation is never auto-retried", async () => {
    branchInvoke.mockRejectedValue(new Error("boom"));
    const { getAllByLabelText } = mount(CONVERSATION);
    fireEvent.click(getAllByLabelText("Branch from here")[0]!);
    await waitFor(() =>
      expect(latestToastText()).toBe(
        "Branching failed - nothing was created.",
      ),
    );
    expect(branchInvoke).toHaveBeenCalledTimes(1);
  });

  it("single-flight: a second click while a branch is minting fires no second IPC call", async () => {
    let release: (value: unknown) => void = () => undefined;
    branchInvoke.mockImplementation(
      () => new Promise((resolve) => (release = resolve)),
    );
    const { getAllByLabelText } = mount(CONVERSATION);
    const key = getAllByLabelText("Branch from here")[0]!;
    fireEvent.click(key);
    // isPending flips asynchronously; wait for the first call to be in flight.
    await waitFor(() => expect(branchInvoke).toHaveBeenCalledTimes(1));
    fireEvent.click(key);
    expect(branchInvoke).toHaveBeenCalledTimes(1);
    release({ ok: true, data: { outcome: "created", session: branchedSession() } });
  });
});

/**
 * A branch copies its source's permission, so a Full-access session's branch
 * is Full access, and main refuses to make one before the spending limits
 * were confirmed once (`spend.confirmation_required`, owner decision
 * 2026-12-14). That refusal is not a toast: the confirmation opens, and the
 * same branch goes again only once the person confirmed. Cancel creates
 * nothing.
 */
describe("a Full-access branch and the spending limits", () => {
  const CONFIRMATION_REQUIRED = {
    ok: false,
    error: {
      code: "spend.confirmation_required",
      domain: "internal",
      message: "Confirm your spending limits before choosing Full access. Nothing was changed.",
      retryable: false,
      userActionable: true,
      redacted: true,
      correlationId: "corr",
      details: { reason: "unconfirmed" },
    },
  };

  function HostHarness({ rows }: { readonly rows: readonly TranscriptEntry[] }): JSX.Element {
    const forkActions = useMessageForkActions({ sessionId: SESSION_ID, rows });
    return (
      <>
        {forkActions.spendConfirmation !== null ? (
          <FullAccessConfirmationAfterRefusal
            key={forkActions.spendConfirmation.key}
            retry={forkActions.spendConfirmation.retry}
          />
        ) : null}
        {rows.map((r) => (
          <TranscriptMessage
            key={r.id}
            row={r}
            onEditMessage={forkActions.onEditMessage}
            onEditInNewBranch={forkActions.onEditInNewBranch}
            onBranchFrom={forkActions.onBranchFrom}
          />
        ))}
      </>
    );
  }

  function mountHost(): ReturnType<typeof render> {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    return render(
      <QueryClientProvider client={queryClient}>
        <HostHarness rows={CONVERSATION} />
      </QueryClientProvider>,
    );
  }

  function pressBranch(view: ReturnType<typeof render>): void {
    const key = view.getAllByLabelText("Branch from here").at(0);
    if (key === undefined) throw new Error("no Branch key drawn");
    fireEvent.click(key);
  }

  async function openConfirmation(): Promise<HTMLElement> {
    return waitFor(() => {
      const dialog = document.querySelector<HTMLElement>('[data-vex-spend-full-access="open"][open]');
      if (dialog === null) throw new Error("the confirmation is not open");
      return dialog;
    });
  }

  function key(dialog: HTMLElement, attribute: string): HTMLButtonElement {
    const found = dialog.querySelector<HTMLButtonElement>(`[${attribute}]`);
    if (found === null) throw new Error(`${attribute} not drawn`);
    return found;
  }

  it("opens the confirmation instead of a toast, and branches again once it is written", async () => {
    const bridge = installSpendBridge({ ...LIMITS, confirmedAt: null }, TOUCH_OFF, {
      sessions: { branch: branchInvoke, list: vi.fn(), get: vi.fn() },
    });
    bridge.updateSpendLimits.mockImplementation(async () => {
      const confirmed = { ...LIMITS, confirmedAt: "2026-12-14T10:00:00.000Z", revision: 4 };
      bridge.setView(confirmed);
      return { ok: true, data: confirmed };
    });
    branchInvoke.mockResolvedValueOnce(CONFIRMATION_REQUIRED);
    const view = mountHost();
    pressBranch(view);

    const dialog = await openConfirmation();
    expect(latestToastText()).toBeNull();
    expect(useUiStore.getState().activeSessionId).toBe(SESSION_ID);
    fireEvent.click(key(dialog, "data-vex-spend-full-access-use"));

    await waitFor(() => expect(branchInvoke).toHaveBeenCalledTimes(2));
    expect(bridge.updateSpendLimits).toHaveBeenCalledWith(expect.objectContaining({ confirm: true }));
    expect(branchInvoke.mock.calls[1]).toEqual(branchInvoke.mock.calls[0]);
    await waitFor(() => expect(useUiStore.getState().activeSessionId).toBe(BRANCH_ID));
  });

  it("Cancel creates nothing and sends nothing again", async () => {
    const bridge = installSpendBridge({ ...LIMITS, confirmedAt: null }, TOUCH_OFF, {
      sessions: { branch: branchInvoke, list: vi.fn(), get: vi.fn() },
    });
    branchInvoke.mockResolvedValueOnce(CONFIRMATION_REQUIRED);
    const view = mountHost();
    pressBranch(view);

    const dialog = await openConfirmation();
    fireEvent.click(key(dialog, "data-vex-spend-full-access-cancel"));
    await waitFor(() => expect(document.querySelector('[data-vex-spend-full-access="open"]')).toBeNull());
    expect(branchInvoke).toHaveBeenCalledTimes(1);
    expect(bridge.updateSpendLimits).not.toHaveBeenCalled();
    expect(useUiStore.getState().activeSessionId).toBe(SESSION_ID);
  });

  it("a Restricted branch never reads the limits", async () => {
    const bridge = installSpendBridge(LIMITS, TOUCH_OFF, {
      sessions: { branch: branchInvoke, list: vi.fn(), get: vi.fn() },
    });
    const view = mountHost();
    pressBranch(view);
    await waitFor(() => expect(useUiStore.getState().activeSessionId).toBe(BRANCH_ID));
    expect(bridge.getSpendLimits).not.toHaveBeenCalled();
  });
});
