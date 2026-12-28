import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CloudSendKind, CloudSendPick } from "@shared/schemas/cloud-send.js";

const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock("../../logger/index.js", () => ({ log }));

import type { CloudImportFailure, CloudLinkApi, CloudLinkCall } from "../../cloud-link/api-client.js";
import { createCloudLink } from "../../cloud-link/link.js";
import type { CloudLinkRead, StoredCloudLink } from "../../secrets/cloud-link-credential.js";
import { chatDraft, type Draft, memoryDraft, missionDraft, watchlistDraft } from "../items.js";
import { createSeal } from "../seal.js";
import { createCloudSend } from "../send.js";
import type { CloudImportRequest } from "../wire.js";
import { REASONS } from "../words.js";

const PASS = `vxd_${"p".repeat(43)}`;
const KEY = `sk-ant-${"a1B2".repeat(8)}`;
type Receipt = { importId: string; items: number; expiresAt: string };
type Answer = CloudLinkCall<Receipt, CloudImportFailure>;
const got = (request: CloudImportRequest): Answer => ({
  ok: true,
  value: { importId: "8d6c1a52-0f4e-4a57-9d1a-6f0f3f3a1b11", items: request.items.length, expiresAt: "2027-01-03T00:00:00.000Z" },
});
const no = (failure: CloudImportFailure): Answer => ({ ok: false, failure });
/** A pick as a test writes it: the seal is what the list said, unless the test gives another. */
type Pick = Omit<CloudSendPick, "seal"> & { readonly text?: string; readonly seal?: string };
const memory = (id: string, text = `Memory ${id}.`): Pick => ({ kind: "memory", id, text });

/** This computer, connected, over the real link, with a Cloud that answers what the test says. */
function computer(answer: (request: CloudImportRequest, signal: AbortSignal) => Promise<Answer> = async (request) => got(request)) {
  let vault: StoredCloudLink | null = { linkId: "link-1", pass: PASS, account: "me@example.com", expiresAt: "2027-12-26T00:00:00.000Z", status: "active" };
  let locked = false;
  const stores: Partial<Record<CloudSendKind, Draft[]>> = {
    memory: Array.from({ length: 101 }, (_, n) => memoryDraft({ id: n + 1, title: "M", summary: `Memory ${n + 1}.`, active: true })),
    chat: [chatDraft({ id: "c1", title: "Funding", startedAt: "2026-12-01", hasSummary: true, hasText: true })],
    mission: [missionDraft({ id: "m1", title: null, goal: "Watch ETH.", running: false })],
  };
  const sendImport = vi.fn(async (_pass: string, request: CloudImportRequest, signal: AbortSignal) => answer(request, signal));
  const opened: string[] = [];
  const openBrowser = vi.fn(async (url: string) => {
    opened.push(url);
  });
  const read = vi.fn(async (kind: CloudSendKind) => ({ drafts: stores[kind] ?? [], more: false }));
  const whenReadable = vi.fn(async (_signal: AbortSignal) => undefined);
  const linkApi: Omit<CloudLinkApi, "sendImport"> = {
    exchange: async () => ({ ok: false, failure: "unavailable" }),
    confirm: async () => ({ ok: false, failure: "unavailable" }),
    status: async () => ({ ok: false, failure: "unavailable" }),
    end: async () => ({ ok: true, value: { status: "revoked" } }),
    withdrawImport: async () => ({ ok: false, failure: "unavailable" }),
  };
  const link = createCloudLink({
    api: linkApi,
    read: async (): Promise<CloudLinkRead> => (locked ? { kind: "locked" } : vault === null ? { kind: "none" } : { kind: "link", link: vault }),
    write: async (next) => {
      vault = next;
    },
    end: async () => {
      vault = null;
    },
    hasEnded: async () => false,
    listen: async () => {
      throw new Error("not here");
    },
    openBrowser,
    comeForward: () => undefined,
    origin: () => "https://cloud.test",
    computer: { platform: "macos", appVersion: "0.5.0" },
    wait: async () => undefined,
  });
  const seal = createSeal();
  const sealed = (picks: readonly Pick[]): CloudSendPick[] =>
    picks.map((pick): CloudSendPick => {
      const draft = stores[pick.kind]?.find(({ option }) => option.id === pick.id);
      const mark = pick.seal ?? (draft === undefined ? null : seal(pick.kind, draft)) ?? "none";
      const { id, text = "" } = pick;
      return pick.kind === "chat" || pick.kind === "memory" || pick.kind === "mission"
        ? { kind: pick.kind, id, text, seal: mark }
        : { kind: pick.kind, id, seal: mark };
    });
  const sender = createCloudSend({ seal, link, api: { sendImport }, whenReadable, read, openBrowser, origin: () => "https://cloud.test" });
  const keys = () => sendImport.mock.calls.map(([, request]) => request.requestKey);
  return {
    sender, link, sendImport, opened, openBrowser, read, whenReadable, stores, keys,
    sealed,
    send: (...picks: Pick[]) => sender.send({ picks: sealed(picks) }),
    vault: () => vault,
    relink: (linkId: string) => {
      if (vault !== null) vault = { ...vault, linkId };
    },
    lock: () => {
      locked = true;
      link.stop();
    },
  };
}

beforeEach(() => vi.clearAllMocks());

describe("sending", () => {
  it("reads the picks again, sends them once and opens the one fixed page", async () => {
    const pc = computer();
    expect(await pc.send({ kind: "chat", id: "c1", text: "We compared." }, memory("2", "Edited."), memory("1"))).toEqual({
      status: "sent", count: 3, expiresAt: "2027-01-03T00:00:00.000Z", opened: true,
    });
    const [pass, request] = pc.sendImport.mock.calls[0] ?? [];
    expect(pass).toBe(PASS);
    expect(request?.items).toEqual([
      { kind: "memory", text: "Memory 1." },
      { kind: "memory", text: "Edited." },
      { kind: "chat", title: "Funding", summary: "We compared." },
    ]);
    expect(pc.opened).toEqual(["https://cloud.test/app/from-desktop"]);
  });

  it("logs kinds and counts, never the words or the pass", async () => {
    await computer().send(memory("1"), memory("2", "Private words."));
    const logged = JSON.stringify([log.info.mock.calls, log.warn.mock.calls]);
    expect(logged).toContain("memory:2");
    expect(logged).not.toMatch(/Private words|Memory 1|vxd_/);
  });

  it("is still sent when the browser does not open", async () => {
    const pc = computer();
    pc.openBrowser.mockRejectedValueOnce(new Error("no browser"));
    expect(await pc.send(memory("1"))).toMatchObject({ status: "sent", opened: false });
    expect(await pc.sender.openReview()).toEqual({ status: "opened" });
  });

  it("sends nothing at all when one pick may not go", async () => {
    const pc = computer();
    pc.stores.memory = [
      memoryDraft({ id: 1, title: "A", summary: "Fine.", active: true }),
      memoryDraft({ id: 2, title: "B", summary: "Old.", active: false }),
    ];
    const result = await pc.send(memory("1", `My key is ${KEY}`), memory("2"), memory("999"), { kind: "tool", id: "../../etc" });
    expect(result).toMatchObject({
      status: "refused",
      problem: "items_refused",
      items: [
        { kind: "memory", id: "1", label: "A", reason: REASONS.secret },
        { kind: "memory", id: "2", label: "B", reason: REASONS.memoryInactive },
        { kind: "memory", id: "999", label: null, reason: REASONS.gone },
        { kind: "tool", id: "../../etc", label: null, reason: REASONS.gone },
      ],
    });
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(pc.sendImport).not.toHaveBeenCalled();
    expect(pc.opened).toEqual([]);
  });

  it("refuses too many of a kind before it reads anything", async () => {
    const pc = computer();
    const picks = Array.from({ length: 101 }, (_, n) => memory(String(n + 1)));
    expect(await pc.send(...picks)).toMatchObject({ problem: "too_many", message: "Send at most 100 memories at once." });
    expect(pc.read).not.toHaveBeenCalled();
    expect(await pc.send(...picks.slice(1))).toMatchObject({ status: "sent", count: 100 });
    expect(await pc.send()).toMatchObject({ problem: "nothing_picked" });
  });

  it("refuses more than Cloud reads at once", async () => {
    const pc = computer();
    const wide = "\u6f22".repeat(4_000);
    pc.stores.chat = Array.from({ length: 10 }, (_, n) => chatDraft({ id: `c${n}`, title: "A", startedAt: "2026-12-01", hasSummary: true, hasText: true }));
    pc.stores.mission = Array.from({ length: 10 }, (_, n) => missionDraft({ id: `m${n}`, title: null, goal: wide, running: false }));
    pc.stores.memory = Array.from({ length: 100 }, (_, n) => memoryDraft({ id: n, title: "A", summary: "\u6f22".repeat(280), active: true }));
    const picks: Pick[] = [
      ...Array.from({ length: 10 }, (_, n) => ({ kind: "chat" as const, id: `c${n}`, text: wide })),
      ...Array.from({ length: 10 }, (_, n) => ({ kind: "mission" as const, id: `m${n}`, text: wide })),
      ...Array.from({ length: 100 }, (_, n) => memory(String(n), "\u6f22".repeat(280))),
    ];
    expect(await pc.send(...picks)).toMatchObject({ problem: "too_large" });
    expect(pc.sendImport).not.toHaveBeenCalled();
  });

  it("says so when the saved items cannot be read", async () => {
    const pc = computer();
    pc.read.mockRejectedValue(new Error(`Memory 1 ${KEY}`));
    expect(await pc.send(memory("1"))).toMatchObject({ problem: "data_unavailable" });
    expect(await pc.sender.options(new AbortController().signal)).toMatchObject({ problem: "data_unavailable" });
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain("Memory 1");
  });
});

describe("the same sending again", () => {
  it("keeps its key until there is a clear answer, whatever the order of the picks", async () => {
    const answers: Answer[] = [no("unavailable"), no("rate_limited")];
    const pc = computer(async (request) => answers.shift() ?? got(request));
    expect(await pc.send(memory("1"), memory("2"))).toMatchObject({ problem: "unavailable" });
    expect(await pc.send(memory("2"), memory("1"))).toMatchObject({ problem: "rate_limited" });
    expect(await pc.send(memory("1"), memory("2"))).toMatchObject({ status: "sent" });
    await pc.send(memory("1"), memory("2"));
    const [first, second, third, fourth] = pc.keys();
    expect(second).toBe(first);
    expect(third).toBe(first);
    // Sent once more on purpose, after the answer: a new sending.
    expect(fourth).not.toBe(first);
  });

  it("uses another key for other content, and still knows the first", async () => {
    const pc = computer(async () => no("unavailable"));
    await pc.send(memory("1"));
    await pc.send(memory("1", "Edited."));
    await pc.send(memory("1"));
    const [first, second, third] = pc.keys();
    expect(second).not.toBe(first);
    expect(third).toBe(first);
  });

  it("starts over after a clear no", async () => {
    const pc = computer(async () => no("request_changed"));
    await pc.send(memory("1"));
    await pc.send(memory("1"));
    expect(new Set(pc.keys()).size).toBe(2);
  });
});

describe("continuing one chat in Cloud", () => {
  const page = (key: string | undefined): string => `https://cloud.test/app/from-desktop?continue=${key}`;
  async function shown(pc: ReturnType<typeof computer>) {
    const answer = await pc.sender.chat("c1", new AbortController().signal);
    if (answer.status !== "ready") throw new Error(answer.problem);
    return { sessionId: "c1", seal: answer.chat.seal ?? "" };
  }

  it("reads that chat only, sends it alone and opens it under its own key", async () => {
    const pc = computer();
    const chat = await shown(pc);
    expect(pc.read).toHaveBeenLastCalledWith("chat", ["c1"]);
    expect(await pc.sender.continueChat({ ...chat, text: "We compared." })).toMatchObject({ status: "sent", count: 1, opened: true });
    expect(pc.sendImport.mock.calls[0]?.[1].items).toEqual([{ kind: "chat", title: "Funding", summary: "We compared." }]);
    expect(pc.opened).toEqual([page(pc.keys()[0])]);
  });

  it("opens the same page again, also when the browser failed first", async () => {
    const pc = computer();
    const chat = await shown(pc);
    pc.openBrowser.mockRejectedValueOnce(new Error("no browser"));
    expect(await pc.sender.continueChat({ ...chat, text: "One." })).toMatchObject({ status: "sent", opened: false });
    // Another sending in between does not take its place.
    await pc.send(memory("1"));
    expect(await pc.sender.openContinued("c1")).toEqual({ status: "opened" });
    expect(pc.opened).toEqual(["https://cloud.test/app/from-desktop", page(pc.keys()[0])]);
    await pc.sender.openContinued("unknown");
    expect(pc.opened.at(-1)).toBe("https://cloud.test/app/from-desktop");
  });

  it("does not open a page of the account that was connected before", async () => {
    const pc = computer();
    await pc.sender.continueChat({ ...(await shown(pc)), text: "One." });
    pc.relink("link-2");
    await pc.sender.openContinued("c1");
    expect(pc.opened.at(-1)).toBe("https://cloud.test/app/from-desktop");
    pc.relink("link-1");
    await pc.sender.openContinued("c1");
    expect(pc.opened.at(-1)).toBe(page(pc.keys()[0]));
  });

  it("keeps its key after an unclear answer, and opens nothing until it is sent", async () => {
    const answers: Answer[] = [no("unavailable")];
    const pc = computer(async (request) => answers.shift() ?? got(request));
    const input = { ...(await shown(pc)), text: "One." };
    expect(await pc.sender.continueChat(input)).toMatchObject({ problem: "unavailable" });
    expect(pc.opened).toEqual([]);
    expect(await pc.sender.continueChat(input)).toMatchObject({ status: "sent" });
    const [first, second] = pc.keys();
    expect(second).toBe(first);
    expect(pc.opened).toEqual([page(first)]);
  });

  it("refuses a chat that changed, holds a key, is gone or cannot be read", async () => {
    const pc = computer();
    const chat = await shown(pc);
    expect(await pc.sender.continueChat({ ...chat, text: `My key is ${KEY}` })).toMatchObject({ items: [{ reason: REASONS.secret }] });
    pc.stores.chat = [chatDraft({ id: "c1", title: "Renamed", startedAt: "2026-12-01", hasSummary: true, hasText: true })];
    expect(await pc.sender.continueChat({ ...chat, text: "One." })).toMatchObject({ items: [{ reason: REASONS.changed }] });
    pc.stores.chat = [];
    const { signal } = new AbortController();
    expect(await pc.sender.chat("c1", signal)).toMatchObject({ problem: "chat_gone" });
    pc.read.mockRejectedValueOnce(new Error("down"));
    expect(await pc.sender.chat("c1", signal)).toMatchObject({ problem: "data_unavailable" });
    expect(pc.sendImport).not.toHaveBeenCalled();
    pc.lock();
    expect(await pc.sender.chat("c1", signal)).toMatchObject({ problem: "locked" });
    expect(await pc.sender.openContinued("c1")).toMatchObject({ problem: "locked" });
  });

  it("does not start while another sending is on its way", async () => {
    let finish = (): void => undefined;
    const pc = computer((request) => new Promise((resolve) => (finish = () => resolve(got(request)))));
    const chat = await shown(pc);
    const first = pc.send(memory("1"));
    expect(await pc.sender.continueChat({ ...chat, text: "One." })).toMatchObject({ problem: "busy" });
    await vi.waitFor(() => expect(pc.sendImport).toHaveBeenCalledOnce());
    finish();
    expect(await first).toMatchObject({ status: "sent" });
  });
});

describe("what changed since it was shown", () => {
  const watched = (label: string): Draft =>
    watchlistDraft({
      id: "w1", assetKind: "token", chain: "base", address: "0x00000000000000000000000000000000000000bb", assetKey: "k", label,
      quoteAsset: null, createdAt: "2026-12-01",
    });
  const pick: Pick = { kind: "watchlist", id: "w1" };

  it("is refused by name, and nothing is sent until the new one was seen", async () => {
    const pc = computer();
    pc.stores.watchlist = [watched("OLD")];
    const shown = pc.sealed([pick, memory("1")]);
    pc.stores.watchlist = [watched("NEW")];
    expect(await pc.sender.send({ picks: shown })).toMatchObject({
      problem: "items_refused",
      items: [{ kind: "watchlist", id: "w1", label: "NEW", reason: REASONS.changed }],
    });
    expect(pc.sendImport).not.toHaveBeenCalled();
    expect(await pc.send(pick)).toMatchObject({ status: "sent" });
  });

  it("counts for the title that goes with a chat or a mission too", async () => {
    const pc = computer();
    const shown = pc.sealed([{ kind: "chat", id: "c1", text: "We compared." }]);
    pc.stores.chat = [chatDraft({ id: "c1", title: "Renamed", startedAt: "2026-12-01", hasSummary: true, hasText: true })];
    expect(await pc.sender.send({ picks: shown })).toMatchObject({ items: [{ kind: "chat", reason: REASONS.changed }] });
  });

  it("cannot be passed with another item's seal or a made-up one", async () => {
    const pc = computer();
    pc.stores.watchlist = [watched("A")];
    const [other] = pc.sealed([memory("1")]);
    for (const seal of [other?.seal ?? "", "made-up"])
      expect(await pc.send({ ...pick, seal })).toMatchObject({ items: [{ reason: REASONS.changed }] });
    expect(pc.sendImport).not.toHaveBeenCalled();
  });

  it("the seal says nothing of the item, and is another one after a restart", () => {
    const draft = watched("A");
    const [one, two] = [createSeal()("watchlist", draft), createSeal()("watchlist", draft)];
    expect(one).toMatch(/^[\w-]{43}$/);
    expect(one).not.toBe(two);
    expect(createSeal()("memory", memoryDraft({ id: 1, title: "A", summary: "B", active: false }))).toBeNull();
  });
});

describe("refusals", () => {
  it.each(["unconfirmed", "not_available", "invalid_request", "too_large", "too_many_imports", "request_changed", "rate_limited", "unavailable"] as const)(
    "%s keeps the link and opens nothing",
    async (failure) => {
      const pc = computer(async () => no(failure));
      const result = await pc.send(memory("1"));
      expect(result).toMatchObject({ status: "refused", problem: failure, items: [] });
      expect(result.status === "refused" && result.message.length).toBeGreaterThan(10);
      expect(pc.vault()).not.toBeNull();
      expect(pc.opened).toEqual([]);
    },
  );

  it("an ended link is forgotten here, as a check would do", async () => {
    const pc = computer(async () => no("link_ended"));
    expect(await pc.send(memory("1"))).toMatchObject({ problem: "link_ended" });
    expect(pc.vault()).toBeNull();
    expect(await pc.link.view()).toEqual({ status: "none", problem: "link_ended" });
    expect(await pc.send(memory("1"))).toMatchObject({ problem: "not_connected" });
    expect(await pc.sender.options(new AbortController().signal)).toMatchObject({ problem: "not_connected" });
    expect(await pc.sender.openReview()).toMatchObject({ problem: "not_connected" });
  });
});

describe("races", () => {
  const untilAborted = (signal: AbortSignal): Promise<Answer> =>
    new Promise((resolve) => signal.addEventListener("abort", () => resolve(no("unavailable"))));

  it("a second press while one is on its way sends nothing", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pc = computer(async (request) => {
      await gate;
      return got(request);
    });
    const first = pc.send(memory("1"));
    expect(await pc.send(memory("1"))).toMatchObject({ problem: "busy" });
    release();
    expect(await first).toMatchObject({ status: "sent" });
    expect(pc.sendImport).toHaveBeenCalledOnce();
    expect(pc.opened).toHaveLength(1);
  });

  it("disconnecting ends it at once", async () => {
    const pc = computer(async (_request, signal) => untilAborted(signal));
    const sending = pc.send(memory("1"));
    await vi.waitFor(() => expect(pc.sendImport).toHaveBeenCalled());
    expect(await pc.link.disconnect()).toEqual({ status: "none", problem: null });
    expect(await sending).toMatchObject({ problem: "stopped" });
    expect(pc.vault()).toBeNull();
    expect(pc.opened).toEqual([]);
  });

  it("locking Vex ends it, and the same picks later are the same sending", async () => {
    let first = true;
    const pc = computer(async (request, signal) => {
      if (!first) return got(request);
      first = false;
      return untilAborted(signal);
    });
    const sending = pc.send(memory("1"));
    await vi.waitFor(() => expect(pc.sendImport).toHaveBeenCalled());
    pc.link.stop();
    expect(await sending).toMatchObject({ problem: "stopped" });
    await pc.send(memory("1"));
    expect(new Set(pc.keys()).size).toBe(1);
  });

  it("locked or disconnected while the items are read: nothing leaves", async () => {
    for (const end of ["lock", "disconnect"] as const) {
      const pc = computer();
      let release: () => void = () => undefined;
      pc.whenReadable.mockImplementation(
        async () =>
          new Promise((resolve) => {
            release = () => resolve(undefined);
          }),
      );
      const sending = pc.send(memory("1"));
      await vi.waitFor(() => expect(pc.whenReadable).toHaveBeenCalled());
      const ending = end === "lock" ? pc.lock() : pc.link.disconnect();
      release();
      expect(await sending).toMatchObject({ problem: "stopped" });
      await ending;
      expect(pc.sendImport).not.toHaveBeenCalled();
    }
  });

  it("does nothing while Vex is locked", async () => {
    const pc = computer();
    pc.lock();
    expect(await pc.send(memory("1"))).toMatchObject({ problem: "locked" });
    expect(await pc.sender.options(new AbortController().signal)).toMatchObject({ problem: "locked" });
    expect(pc.read).not.toHaveBeenCalled();
  });
});

it("lists a sendable item with its seal, and the unclear answer sends the user to look first", async () => {
  const pc = computer(async () => no("unavailable"));
  const result = await pc.sender.options(new AbortController().signal);
  if (result.status !== "ready") throw new Error("not ready");
  const shown = result.groups.find(({ kind }) => kind === "memory")?.items[0];
  expect(shown?.seal).toBe(pc.sealed([memory("1")])[0]?.seal);
  const refusal = await pc.send(memory("1"));
  expect(refusal.status === "refused" && refusal.message).toMatch(/Look there first/);
});

it("lists all eight kinds with their limits", async () => {
  const result = await computer().sender.options(new AbortController().signal);
  if (result.status !== "ready") throw new Error("not ready");
  expect(result.groups.map(({ kind, max }) => [kind, max])).toEqual([
    ["watchlist", 30], ["wallet", 10], ["alert", 20], ["memory", 100], ["profile", 3], ["chat", 10], ["mission", 10], ["tool", 5],
  ]);
});
