// @vitest-environment jsdom
/** "Continue in VEX Cloud": the key, the dialog, and what may and may not happen without a press. */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CloudSendChatResult,
  CloudSendContinueInput,
  CloudSendOpenResult,
  CloudSendOption,
  CloudSendProblem,
  CloudSendResult,
  CloudSendSummarizeInput,
  CloudSendSummaryResult,
} from "@shared/schemas/cloud-send.js";
import type { RuntimeActivity } from "@shared/schemas/runtime.js";
import type { SessionListItem } from "@shared/schemas/sessions.js";
import { useUiStore } from "../../../stores/uiStore.js";
import { CloudContinueControl } from "../CloudContinueControl.js";
import { accountLine, CONTINUE, CONTINUED, NOTE } from "../cloud-continue-copy.js";

const ID = "00000000-0000-4000-8000-0000000000e1";
const SESSION: SessionListItem = {
  id: ID, mode: "agent", permission: "full", title: "Funding", initialGoal: null,
  startedAt: "2026-12-26T10:00:00.000Z", endedAt: null, missionStatus: null, pinnedAt: null,
};
const CHAT: CloudSendOption = {
  id: ID, label: "Funding", detail: null, state: "edit", reason: "Read its summary first.", warning: null,
  text: null, maxText: 4_000, hasSummary: true, seal: "seal-1",
};
const SENT: CloudSendResult = { status: "sent", count: 1, expiresAt: "2027-01-03T12:00:00.000Z", opened: true };

type Good<T> = { ok: true; data: T };
const good = <T,>(data: T): Good<T> => ({ ok: true, data });
const no = (problem: CloudSendProblem, message: string, reason?: string) => ({
  status: "refused" as const, problem, message,
  items: reason === undefined ? [] : [{ kind: "chat" as const, id: ID, label: "Funding", reason }],
});

const calls = {
  session: SESSION,
  activity: { kind: "none" } as RuntimeActivity,
  stoppable: false,
  runtimeOk: true,
  chat: vi.fn(async (): Promise<Good<CloudSendChatResult>> => good({ status: "ready", chat: CHAT })),
  summary: vi.fn(async (_input: CloudSendSummarizeInput): Promise<Good<CloudSendSummaryResult>> => good({ status: "ready", summary: "Kept.", source: "stored" })),
  cancel: vi.fn(),
  go: vi.fn(async (_input: CloudSendContinueInput): Promise<Good<CloudSendResult>> => good(SENT)),
  again: vi.fn(async (): Promise<Good<CloudSendOpenResult>> => good({ status: "opened" })),
};

beforeEach(() => {
  calls.session = SESSION;
  calls.activity = { kind: "none" };
  calls.stoppable = false;
  calls.runtimeOk = true;
  calls.chat.mockReset().mockImplementation(async () => good({ status: "ready", chat: CHAT }));
  calls.summary.mockReset().mockImplementation(async () => good({ status: "ready", summary: "Kept.", source: "stored" }));
  calls.cancel.mockReset();
  calls.go.mockReset().mockImplementation(async () => good(SENT));
  calls.again.mockReset().mockImplementation(async () => good({ status: "opened" }));
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: {
      sessions: { get: async ({ id }: { id: string }) => good({ ...calls.session, id }) },
      cloudLink: { view: async () => good({ status: "connected", account: "ada@example.com", expiresAt: "2027-06-01T00:00:00.000Z" }) },
      runtime: {
        getState: async () =>
          calls.runtimeOk ? good({ sessionId: ID, activity: calls.activity, stoppable: calls.stoppable }) : { ok: false, error: {} },
      },
      cloudSend: {
        chat: calls.chat,
        summarizeChat: (input: CloudSendSummarizeInput) => ({ promise: calls.summary(input), cancel: calls.cancel }),
        continueChat: calls.go,
        openContinued: calls.again,
      },
    },
  });
});
afterEach(cleanup);

const key = (name: string): HTMLButtonElement => screen.getByRole("button", { name });
/** The dialog's own send key; the title bar's key has the same name. */
const sendKey = (): HTMLElement => {
  const found = document.querySelector<HTMLElement>('dialog [data-vex-button="primary"]');
  if (found === null) throw new Error("no primary key");
  return found;
};
const box = (): HTMLTextAreaElement => screen.getByRole("textbox");

async function open(): Promise<void> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CloudContinueControl activeSessionId={ID} />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: CONTINUE.name }));
}

describe("the key", () => {
  it("is not there for a mission", async () => {
    calls.session = { ...SESSION, mode: "mission" };
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <CloudContinueControl activeSessionId={ID} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("another chat coming up behind the dialog", () => {
  const OTHER = "00000000-0000-4000-8000-0000000000e2";

  it("leaves the dialog, its text and what it sends with the chat it was opened for", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const at = (id: string | null) => (
      <QueryClientProvider client={client}>
        <CloudContinueControl activeSessionId={id} />
      </QueryClientProvider>
    );
    const view = render(at(ID));
    fireEvent.click(await screen.findByRole("button", { name: CONTINUE.name }));
    await waitFor(() => expect(box().value).toBe("Kept."));
    expect(await screen.findByText(accountLine("ada@example.com"))).toBeTruthy();
    fireEvent.change(box(), { target: { value: "Edited." } });
    for (const id of [OTHER, null, OTHER]) view.rerender(at(id));
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(box().value).toBe("Edited.");
    fireEvent.click(sendKey());
    await screen.findByText(CONTINUED.title);
    expect(calls.go.mock.calls).toEqual([[{ sessionId: ID, seal: "seal-1", text: "Edited." }]]);
    fireEvent.click(screen.getByRole("button", { name: CONTINUED.done }));
    await waitFor(() => expect(document.querySelector("dialog")).toBeNull());
    // Closed is closed: the other chat does not open one by itself.
    view.rerender(at(ID));
    expect(document.querySelector("dialog")).toBeNull();
  });
});

describe("the dialog", () => {
  it("shows the stored summary without a model, and sends what the user made of it", async () => {
    await open();
    await waitFor(() => expect(box().value).toBe("Kept."));
    expect(calls.summary.mock.calls).toEqual([[{ sessionId: ID, useModel: false }]]);
    expect(calls.go).not.toHaveBeenCalled();
    for (const fact of CONTINUE.facts) expect(screen.getByText(fact)).toBeTruthy();
    fireEvent.change(box(), { target: { value: "Edited." } });
    fireEvent.click(sendKey());
    fireEvent.click(sendKey());
    await screen.findByText(CONTINUED.title);
    expect(calls.go.mock.calls).toEqual([[{ sessionId: ID, seal: "seal-1", text: "Edited." }]]);
    expect(document.activeElement?.textContent).toBe(CONTINUED.title);
    fireEvent.click(key(CONTINUED.again));
    await waitFor(() => expect(calls.again).toHaveBeenCalledWith({ sessionId: ID }));
    fireEvent.click(key(CONTINUED.done));
    expect(screen.queryByText(CONTINUED.title)).toBeNull();
  });

  it("has a new summary written only from the press that names its cost", async () => {
    await open();
    await waitFor(() => expect(box().value).toBe("Kept."));
    expect(screen.getByText(NOTE.stored)).toBeTruthy();
    calls.summary.mockResolvedValueOnce(good({ status: "ready", summary: "Newer.", source: "model" }));
    fireEvent.click(key(NOTE.renew));
    await waitFor(() => expect(box().value).toBe("Newer."));
    expect(calls.summary.mock.calls[1]).toEqual([{ sessionId: ID, useModel: true, renew: true }]);
  });

  it("spends nothing on a chat without a summary until asked, and a cancel keeps it so", async () => {
    calls.chat.mockResolvedValue(good({ status: "ready", chat: { ...CHAT, hasSummary: false } }));
    calls.summary.mockImplementation(() => new Promise(() => undefined));
    await open();
    await screen.findByText(NOTE.cost);
    expect(calls.summary).not.toHaveBeenCalled();
    expect(sendKey().hasAttribute("disabled")).toBe(true);
    fireEvent.click(key(NOTE.write));
    expect(calls.summary).toHaveBeenCalledWith({ sessionId: ID, useModel: true });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel the summary" }));
    expect(calls.cancel).toHaveBeenCalledOnce();
    fireEvent.click(key(NOTE.self));
    fireEvent.change(box(), { target: { value: "x".repeat(4_001) } });
    expect(sendKey().hasAttribute("disabled")).toBe(true);
    fireEvent.change(box(), { target: { value: "Mine." } });
    expect(sendKey().hasAttribute("disabled")).toBe(false);
  });

  it("stops the model when it closes", async () => {
    calls.summary.mockImplementation(() => new Promise(() => undefined));
    await open();
    await screen.findByText(NOTE.reading);
    fireEvent.click(key("Cancel"));
    expect(calls.cancel).toHaveBeenCalledOnce();
  });

  it("stays while it sends, so the answer can be read", async () => {
    let answer = (_result: Good<CloudSendResult>): void => undefined;
    calls.go.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await open();
    await waitFor(() => expect(box().value).toBe("Kept."));
    fireEvent.click(sendKey());
    fireEvent(document.querySelector("dialog") as Element, new Event("cancel", { cancelable: true }));
    await screen.findByText(CONTINUE.sending);
    await act(async () => answer(good({ ...SENT, opened: false } as CloudSendResult)));
    expect(screen.getByText(CONTINUED.notOpened)).toBeTruthy();
  });

  it("keeps the words after a refusal, says the reason, and goes on with the chat as it is now", async () => {
    calls.go.mockResolvedValueOnce(good(no("items_refused", "Some items cannot be sent.", "It changed since you saw it.")));
    await open();
    await waitFor(() => expect(box().value).toBe("Kept."));
    fireEvent.change(box(), { target: { value: "Edited." } });
    calls.chat.mockResolvedValue(good({ status: "ready", chat: { ...CHAT, seal: "seal-2" } }));
    fireEvent.click(sendKey());
    await waitFor(() => expect(document.querySelector("dialog")?.textContent).toContain("It changed since you saw it."));
    await waitFor(() => expect(calls.chat).toHaveBeenCalledTimes(2));
    expect(box().value).toBe("Edited.");
    fireEvent.click(sendKey());
    await screen.findByText(CONTINUED.title);
    expect(calls.go).toHaveBeenLastCalledWith({ sessionId: ID, seal: "seal-2", text: "Edited." });
  });

  it("leads to Settings when this computer is not connected", async () => {
    calls.chat.mockResolvedValue(good(no("not_connected", "This computer is not connected to VEX Cloud. Connect it first.")));
    await open();
    fireEvent.click(await screen.findByRole("button", { name: CONTINUE.settings }));
    expect(useUiStore.getState().shellRoute).toMatchObject({ kind: "settings", section: "cloudLink" });
    expect(calls.summary).not.toHaveBeenCalled();
  });

  it("offers nothing to send for an empty chat", async () => {
    calls.chat.mockResolvedValue(good({ status: "ready", chat: { ...CHAT, state: "blocked", reason: "There is nothing in this chat yet.", seal: null } }));
    await open();
    await waitFor(() => expect(document.querySelector("dialog")?.textContent).toContain("There is nothing in this chat yet."));
    expect(document.querySelector('dialog [data-vex-button="primary"]')).toBeNull();
  });
});

describe("a chat that still works here", () => {
  const said = (): string => document.querySelector("[data-vex-dialog-consequence]")?.textContent ?? "";

  it.each<[string, RuntimeActivity, boolean, RegExp]>([
    ["runs", { kind: "running" }, true, /still working in this chat.*press Stop/],
    ["wakes later", { kind: "sleeping", nextWakeAt: "2026-12-28T10:00:00.000Z" }, true, /wakes up in this chat later.*press Stop/],
    ["waits for an answer", { kind: "none" }, true, /not finished.*press Stop/],
  ])("says so, and how to stop it, when it %s", async (_what, activity, stoppable, words) => {
    calls.activity = activity;
    calls.stoppable = stoppable;
    await open();
    await waitFor(() => expect(said()).toMatch(words));
  });

  it("does not claim it is quiet when that cannot be read, and says nothing when it is", async () => {
    calls.runtimeOk = false;
    await open();
    await waitFor(() => expect(said()).toContain("could not tell"));
    cleanup();
    calls.runtimeOk = true;
    await open();
    await waitFor(() => expect(box().value).toBe("Kept."));
    expect(said()).toBe("");
  });
});
