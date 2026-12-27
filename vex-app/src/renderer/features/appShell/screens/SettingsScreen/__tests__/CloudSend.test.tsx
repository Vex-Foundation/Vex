// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CloudLinkView } from "@shared/schemas/cloud-link.js";
import {
  CLOUD_SEND_KINDS,
  CLOUD_SEND_LIMITS,
  type CloudSendInput,
  type CloudSendKind,
  type CloudSendOption,
  type CloudSendOptionsResult,
  type CloudSendProblem,
  type CloudSendRefused,
  type CloudSendResult,
  type CloudSendSummaryResult,
} from "@shared/schemas/cloud-send.js";
import { CloudLinkSection } from "../CloudLinkSection.js";

const CONNECTED: CloudLinkView = { status: "connected", account: "me@example.com", expiresAt: "2027-12-26T12:00:00.000Z" };
const SENT: CloudSendResult = { status: "sent", count: 2, expiresAt: "2027-01-03T12:00:00.000Z", opened: true };

function item(id: string, label: string, over: Partial<CloudSendOption> = {}): CloudSendOption {
  return { id, label, detail: null, state: "ready", reason: null, warning: null, text: null, maxText: null, hasSummary: null, seal: `seal-${id}`, ...over };
}
const refusal = (problem: CloudSendProblem, message: string, items: CloudSendRefused["items"] = []): CloudSendRefused => ({
  status: "refused",
  problem,
  message,
  items,
});

const SAVED: Partial<Record<CloudSendKind, CloudSendOption[]>> = {
  watchlist: Array.from({ length: 32 }, (_, index) => item(`w${index}`, `Market ${index}`, { detail: "base, 0x1" })),
  wallet: [item("f1", "Desk"), item("f2", "Fund")],
  alert: [item("a1", "ETH"), item("a2", "SOL", { state: "blocked", reason: "This alert already fired." })],
  memory: [
    item("m1", "Orders", { text: "Prefers limit orders.", maxText: 280 }),
    item("m2", "Long one", { state: "edit", reason: "It is too long. Shorten it to 280 characters.", text: "x".repeat(300), maxText: 280 }),
  ],
  chat: [
    item("c1", "Kept chat", { state: "edit", reason: "Read its summary first.", maxText: 4_000, hasSummary: true }),
    item("c2", "New chat", { state: "edit", reason: "Make or write a summary first.", maxText: 4_000, hasSummary: false }),
  ],
  mission: [item("g1", "Rebalance", { text: "Every Monday.", maxText: 4_000, warning: "This mission still runs in Vex." })],
};

const optionsOf = (saved = SAVED): CloudSendOptionsResult => ({
  status: "ready",
  groups: CLOUD_SEND_KINDS.map((kind) => ({ kind, max: CLOUD_SEND_LIMITS[kind], items: saved[kind] ?? [], more: false })),
});

type Outcome<T> = { ok: true; data: T };
const good = <T,>(data: T): Outcome<T> => ({ ok: true, data });

async function open(first: CloudSendOptionsResult = optionsOf()) {
  let view: CloudLinkView = CONNECTED;
  let options = first;
  const read = vi.fn(async () => good(view));
  const sendItems = vi.fn(async (_input: CloudSendInput): Promise<Outcome<CloudSendResult>> => good(SENT));
  const cancel = vi.fn();
  const summarizeChat = vi.fn((_input: { sessionId: string; useModel: boolean }) => ({
    promise: Promise.resolve(good<CloudSendSummaryResult>({ status: "ready", summary: "We chose to wait.", source: "stored" })),
    cancel,
  }));
  const openReview = vi.fn(async () => good({ status: "opened" as const }));
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: {
      cloudLink: { view: read, refresh: read, disconnect: read },
      cloudSend: { options: vi.fn(async () => good(options)), sendItems, summarizeChat, openReview },
    },
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CloudLinkSection />
    </QueryClientProvider>,
  );
  await press("Choose items");
  return {
    sendItems,
    summarizeChat,
    cancel,
    openReview,
    link: (next: CloudLinkView) => (view = next),
    saved: (next: CloudSendOptionsResult) => (options = next),
  };
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole("button", { name }));
const flip = async (name: string) => fireEvent.click(await screen.findByRole("switch", { name }));
const box = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name });
const ticked = () => screen.queryAllByRole<HTMLInputElement>("checkbox").filter((one) => one.checked).length;
const preview = (kind: CloudSendKind) => document.querySelector<HTMLElement>(`[data-vex-send-preview="${kind}"]`);

afterEach(cleanup);

describe("Send to VEX Cloud: choosing", () => {
  it("starts with all eight off, nothing picked, and says why it cannot go on", async () => {
    await open();
    const switches = await screen.findAllByRole("switch");
    expect(switches.map((one) => one.getAttribute("aria-checked"))).toEqual(Array(8).fill("false"));
    expect(ticked()).toBe(0);
    expect(button("Preview").disabled).toBe(true);
    expect(screen.getByText("Pick at least one item to send.")).toBeTruthy();
    // A kind with nothing saved cannot be turned on.
    expect(screen.getByRole<HTMLButtonElement>("switch", { name: "Connected tools" }).disabled).toBe(true);
    expect(document.activeElement?.textContent).toBe("Choose what to send");
  });

  it("picks every sendable item up to the limit, and lets one be swapped for another", async () => {
    await open();
    await flip("Watchlist");
    expect(ticked()).toBe(30);
    expect(screen.getByText(/You can send 30 at once, and 30 are picked/)).toBeTruthy();
    expect(box("Market 31").disabled).toBe(true);
    fireEvent.click(box("Market 0"));
    fireEvent.click(box("Market 31"));
    expect(ticked()).toBe(30);
    await flip("Watchlist");
    expect(ticked()).toBe(0);
  });

  it("opens memories, chats and missions with nothing ticked", async () => {
    await open();
    for (const name of ["Memories", "Chats", "Missions"]) await flip(name);
    expect(screen.getAllByRole("checkbox")).toHaveLength(5);
    expect(ticked()).toBe(0);
    expect(screen.getByText("This mission still runs in Vex.")).toBeTruthy();
  });

  it("shows a blocked item with its reason and never picks it", async () => {
    await open();
    await flip("Price alerts");
    expect(ticked()).toBe(1);
    expect(box("SOL").disabled).toBe(true);
    fireEvent.click(box("SOL"));
    expect(box("SOL").checked).toBe(false);
    expect(screen.getByText("This alert already fired.")).toBeTruthy();
  });

  it("holds a text that is too long until it is shortened", async () => {
    await open();
    await flip("Memories");
    fireEvent.click(box("Long one"));
    expect(screen.getByText("300 of 280 characters, 20 too many")).toBeTruthy();
    expect(button("Preview").disabled).toBe(true);
    expect(screen.getByText("Not ready yet: 1 text is too long.")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Shorter memory, Long one" }), { target: { value: "Short now." } });
    expect(button("Preview").disabled).toBe(false);
  });
});

describe("Send to VEX Cloud: a chat's summary", () => {
  it("asks only on a press, names the cost only when a model is used, and lets the words be changed", async () => {
    const main = await open();
    await flip("Chats");
    fireEvent.click(box("Kept chat"));
    expect(screen.queryByText(/may cost a little/)).toBeNull();
    fireEvent.click(box("New chat"));
    expect(screen.getByText("This uses your own AI model and may cost a little.")).toBeTruthy();
    expect(screen.getByText("Not ready yet: 2 chats need a summary.")).toBeTruthy();
    expect(main.summarizeChat).not.toHaveBeenCalled();
    await press("Show summary, Kept chat");
    const words = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Summary to send, Kept chat" });
    expect(words.value).toBe("We chose to wait.");
    expect(main.summarizeChat).toHaveBeenCalledExactlyOnceWith({ sessionId: "c1", useModel: false });
    fireEvent.click(box("New chat"));
    fireEvent.change(words, { target: { value: "We wait." } });
    await press("Preview");
    await press("Send 1 item");
    expect(main.sendItems).toHaveBeenCalledWith({ picks: [{ kind: "chat", id: "c1", seal: "seal-c1", text: "We wait." }] });
  });

  it("can be cancelled, and an answer that comes later changes nothing", async () => {
    const main = await open();
    let answer = (_: Outcome<CloudSendSummaryResult>): void => undefined;
    main.summarizeChat.mockReturnValueOnce({ promise: new Promise((done) => (answer = done)), cancel: main.cancel });
    await flip("Chats");
    fireEvent.click(box("New chat"));
    await press("Write summary, New chat");
    await press("Cancel the summary, New chat");
    expect(main.cancel).toHaveBeenCalledOnce();
    await act(async () => answer(good({ status: "ready", summary: "Late.", source: "model" })));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(button("Write summary, New chat"));
  });

  it("stops the model when the chat is unticked", async () => {
    const main = await open();
    main.summarizeChat.mockReturnValueOnce({ promise: new Promise(() => undefined), cancel: main.cancel });
    await flip("Chats");
    fireEvent.click(box("New chat"));
    await press("Write summary, New chat");
    fireEvent.click(box("New chat"));
    expect(main.cancel).toHaveBeenCalledOnce();
  });

  it("shows why it failed and lets the user write it", async () => {
    const main = await open();
    main.summarizeChat.mockReturnValueOnce({ promise: Promise.resolve(good(refusal("no_model", "Set up a model first."))), cancel: main.cancel });
    await flip("Chats");
    fireEvent.click(box("New chat"));
    await press("Write summary, New chat");
    expect((await screen.findAllByText(/Set up a model first/)).length).toBeGreaterThan(0);
    await press("Write it myself, New chat");
    expect(screen.getByText("Not ready yet: 1 text is empty.")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Mine." } });
    expect(button("Preview").disabled).toBe(false);
  });
});

describe("Send to VEX Cloud: preview and sending", () => {
  it("previews exactly what is sent, in full", async () => {
    const main = await open();
    await flip("Followed wallets");
    fireEvent.click(box("Fund"));
    for (const name of ["Memories", "Missions"]) await flip(name);
    for (const name of ["Orders", "Long one", "Rebalance"]) fireEvent.click(box(name));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "  Two\nlin\u200B\u3164es. " } });
    await press("Preview");
    expect(document.activeElement?.textContent).toBe("Check what will be sent");
    expect(within(preview("wallet") as HTMLElement).getAllByRole("listitem").map((one) => one.textContent)).toEqual(["Desk"]);
    expect(within(preview("memory") as HTMLElement).getAllByRole("listitem").map((one) => one.textContent)).toEqual([
      "Prefers limit orders.",
      "Two lines.",
    ]);
    expect(preview("mission")?.textContent).toContain("Every Monday.");
    expect(preview("watchlist")).toBeNull();
    await press("Send 4 items");
    expect(main.sendItems).toHaveBeenCalledExactlyOnceWith({
      picks: [
        { kind: "wallet", id: "f1", seal: "seal-f1" },
        { kind: "memory", id: "m1", seal: "seal-m1", text: "Prefers limit orders." },
        { kind: "memory", id: "m2", seal: "seal-m2", text: "Two lines." },
        { kind: "mission", id: "g1", seal: "seal-g1", text: "Every Monday." },
      ],
    });
  });

  it("says VEX can read memories, chats and missions, and only then", async () => {
    await open();
    await flip("Followed wallets");
    await press("Preview");
    expect(screen.queryByText(/VEX can read them/)).toBeNull();
    expect(screen.getByText("Vex looks for keys and passwords and holds back what it finds. Check the text yourself.")).toBeTruthy();
    await press("Back");
    for (const name of ["Memories", "Missions"]) await flip(name);
    for (const name of ["Orders", "Rebalance"]) fireEvent.click(box(name));
    await press("Preview");
    expect(
      screen.getByText("VEX Cloud stores these memories and missions as readable text, and VEX can read them."),
    ).toBeTruthy();
  });

  it("sends once however often it is pressed, then says so and offers the review", async () => {
    const main = await open();
    let answer = (_: Outcome<CloudSendResult>): void => undefined;
    main.sendItems.mockReturnValueOnce(new Promise((done) => (answer = done)));
    await flip("Followed wallets");
    await press("Preview");
    const send = button("Send 2 items");
    fireEvent.click(send);
    fireEvent.click(send);
    fireEvent.click(await screen.findByRole("button", { name: "Sending..." }));
    expect(main.sendItems).toHaveBeenCalledOnce();
    expect(button("Back").disabled).toBe(true);
    await act(async () => answer(good({ ...SENT, opened: false })));
    expect(document.activeElement?.textContent).toBe("Sent to VEX Cloud");
    expect(screen.getByText("2 items were sent.")).toBeTruthy();
    expect(screen.getByText(/Your browser did not open/)).toBeTruthy();
    await press("Review in VEX Cloud");
    await screen.findByText("The review page is open in your browser.");
    await press("Done");
    expect(document.activeElement).toBe(button("Choose items"));
  });

  it("keeps the picks and the words after a refusal, and marks the item at fault", async () => {
    const main = await open();
    main.sendItems.mockResolvedValueOnce(
      good(refusal("items_refused", "Some items cannot be sent. Nothing was sent.", [{ kind: "memory", id: "m2", label: "Long one", reason: "It seems to hold a password." }])),
    );
    await flip("Memories");
    for (const name of ["Orders", "Long one"]) fireEvent.click(box(name));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "My words." } });
    await press("Preview");
    await press("Send 2 items");
    await screen.findByText("Choose what to send");
    expect(document.querySelector("[data-vex-send-refused]")?.textContent).toContain("Some items cannot be sent. Nothing was sent.");
    const marked = (): Element[] => [...document.querySelectorAll("[data-refused]")];
    expect(marked().map((one) => one.getAttribute("data-vex-send-item"))).toEqual(["memory:m2"]);
    expect(ticked()).toBe(2);
    const words = screen.getByRole<HTMLTextAreaElement>("textbox");
    expect(words.value).toBe("My words.");
    fireEvent.change(words, { target: { value: "Better words." } });
    expect(marked()).toEqual([]);
  });

  it("drops an item that is gone from the picks, so the rest can still go", async () => {
    const main = await open();
    main.sendItems.mockImplementationOnce(async () => {
      main.saved(optionsOf({ wallet: [item("f2", "Fund")] }));
      return good(refusal("items_refused", "Some items cannot be sent.", [{ kind: "wallet", id: "f1", label: null, reason: "It is no longer saved in Vex." }]));
    });
    await flip("Followed wallets");
    await press("Preview");
    await press("Send 2 items");
    await waitFor(() => expect(screen.getAllByRole("checkbox")).toHaveLength(1));
    expect(screen.getByText("Followed wallets: It is no longer saved in Vex.")).toBeTruthy();
    await press("Preview");
    await press("Send 1 item");
    expect(main.sendItems).toHaveBeenLastCalledWith({ picks: [{ kind: "wallet", id: "f2", seal: "seal-f2" }] });
  });

  it("stays on the preview when trying again is all there is to do", async () => {
    const main = await open();
    main.sendItems.mockResolvedValueOnce(good(refusal("unavailable", "VEX Cloud gave no clear answer.")));
    main.sendItems.mockRejectedValueOnce(new Error("bridge"));
    await flip("Followed wallets");
    await press("Preview");
    await press("Send 2 items");
    await waitFor(() => expect(document.querySelector("[data-vex-send-refused]")?.textContent).toContain("no clear answer"));
    await press("Send 2 items");
    await waitFor(() => expect(document.querySelector("[data-vex-send-refused]")?.textContent).toContain("could not tell"));
    expect(main.sendItems).toHaveBeenCalledTimes(2);
  });
});

describe("Send to VEX Cloud: when it cannot be shown", () => {
  it("offers another try when the items could not be read", async () => {
    const main = await open(refusal("data_unavailable", "Vex could not read your saved items."));
    await screen.findByText("Vex could not read your saved items.");
    main.saved(optionsOf());
    await press("Try again");
    expect(await screen.findAllByRole("switch")).toHaveLength(8);
  });

  it("says when nothing is saved", async () => {
    await open(optionsOf({}));
    await screen.findByText("You have nothing saved to send yet.");
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("goes back to the link's own view when the link ends, and says what became of a sending", async () => {
    const main = await open();
    main.sendItems.mockImplementationOnce(async () => {
      main.link({ status: "none", problem: null });
      return good(refusal("stopped", "Sending was stopped. Look in VEX Cloud."));
    });
    await flip("Followed wallets");
    await press("Preview");
    await press("Send 2 items");
    await screen.findByText("Connect your account");
    await screen.findByText("Sending was stopped. Look in VEX Cloud.");
    expect(document.querySelector("[data-vex-cloud-send]")).toBeNull();
  });

  it("closes when Vex locks, and forgets the picks", async () => {
    const main = await open();
    await flip("Followed wallets");
    main.link({ status: "locked" });
    fireEvent.focus(window);
    await screen.findByText("Vex is locked");
    main.link(CONNECTED);
    fireEvent.focus(window);
    await press("Choose items");
    await screen.findAllByRole("switch");
    expect(ticked()).toBe(0);
  });

  it("takes one step back on Escape, and never from a text box", async () => {
    await open();
    await flip("Memories");
    fireEvent.click(box("Long one"));
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });
    expect(screen.getByText("Choose what to send")).toBeTruthy();
    fireEvent.click(box("Long one"));
    fireEvent.click(box("Orders"));
    await press("Preview");
    fireEvent.keyDown(screen.getByRole("heading", { name: "Check what will be sent" }), { key: "Escape" });
    fireEvent.keyDown(await screen.findByRole("heading", { name: "Choose what to send" }), { key: "Escape" });
    await screen.findByRole("button", { name: "Choose items" });
  });
});
