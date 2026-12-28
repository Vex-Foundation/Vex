/**
 * vex.cloudSend.* handlers: the sender and the envelope are checked first, a
 * failure never quotes what was being sent, and a lock ends a model call.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestWebContents, createTrustedSender, type TestIpcEvent } from "./test-sender.js";

type Handler = (event: TestIpcEvent, raw: unknown) => Promise<{ ok: boolean; data?: unknown; error?: { code: string; domain: string; message: string } }>;
const handlers = vi.hoisted(() => new Map<string, Handler>());
const watch = vi.hoisted(() => ({ listener: (_state: "locked" | "unlocked"): void => undefined, off: vi.fn() }));
const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  },
  app: { isPackaged: true },
}));
vi.mock("../../logger/index.js", () => ({ log }));
vi.mock("../../secrets/session.js", () => ({
  onSecretSessionLifecycle: (listener: typeof watch.listener) => {
    watch.listener = listener;
    return watch.off;
  },
}));

const { registerCloudSendHandlers } = await import("../cloud-send.js");
const { CH } = await import("@shared/ipc/channels.js");

const event = createTrustedSender({ sender: createTestWebContents() });
const CHAT = { id: "c", label: "Chat", detail: null, state: "edit" as const, reason: null, warning: null, text: null, maxText: 4_000, hasSummary: true, seal: "s" };
const parts = {
  sender: {
    options: vi.fn(async () => ({ status: "ready" as const, groups: [] })),
    send: vi.fn(async () => ({ status: "sent" as const, count: 1, expiresAt: "2027-01-03T00:00:00.000Z", opened: true })),
    openReview: vi.fn(async () => ({ status: "opened" as const })),
    chat: vi.fn(async () => ({ status: "ready" as const, chat: { ...CHAT } })),
    continueChat: vi.fn(async () => ({ status: "sent" as const, count: 1, expiresAt: "2027-01-03T00:00:00.000Z", opened: true })),
    openContinued: vi.fn(async () => ({ status: "opened" as const })),
  },
  summarizer: { summarize: vi.fn(async () => ({ status: "ready" as const, summary: "Short.", source: "stored" as const })), stop: vi.fn() },
  missions: {
    view: vi.fn(async () => ({ status: "handed_over" as const, missionId: "m", state: "offered" as const })),
    continueMission: vi.fn(async () => ({ status: "sent" as const, expiresAt: "2027-01-03T00:00:00.000Z", opened: true })),
    sendAgain: vi.fn(async () => ({ status: "sent" as const, expiresAt: "2027-01-03T00:00:00.000Z", opened: true })),
    open: vi.fn(async () => ({ status: "opened" as const })),
    handover: vi.fn(async () => ({ state: null })),
    takeBack: vi.fn(async () => ({ status: "unsure" as const })),
  },
};
const call = (channel: string, payload: unknown, from: TestIpcEvent = event) =>
  handlers.get(channel)?.(from, { requestId: "00000000-0000-4000-8000-000000000f05", payload });

let teardown: ReadonlyArray<() => void> = [];
beforeEach(() => {
  for (const stop of teardown) stop();
  vi.clearAllMocks();
  teardown = registerCloudSendHandlers(parts);
});

describe("vex.cloudSend", () => {
  it("answers its channels, and nothing else is registered", async () => {
    expect([...handlers.keys()].sort()).toEqual(Object.values(CH.cloudSend).sort());
    expect(await call(CH.cloudSend.options, {})).toMatchObject({ ok: true, data: { status: "ready" } });
    expect(await call(CH.cloudSend.send, { picks: [{ kind: "wallet", id: "1", seal: "s" }] })).toMatchObject({ ok: true, data: { count: 1 } });
    expect(await call(CH.cloudSend.summarizeChat, { sessionId: "c", useModel: false })).toMatchObject({ ok: true, data: { source: "stored" } });
    expect(await call(CH.cloudSend.openReview, {})).toMatchObject({ ok: true, data: { status: "opened" } });
    expect(await call(CH.cloudSend.chat, { sessionId: "c" })).toMatchObject({ ok: true, data: { chat: { seal: "s" } } });
    expect(await call(CH.cloudSend.continueChat, { sessionId: "c", seal: "s", text: "Note." })).toMatchObject({ ok: true, data: { opened: true } });
    expect(await call(CH.cloudSend.openContinued, { sessionId: "c" })).toMatchObject({ ok: true, data: { status: "opened" } });
    const mission = { sessionId: "c", missionId: "m" };
    expect(await call(CH.cloudSend.mission, { sessionId: "c" })).toMatchObject({ ok: true, data: { state: "offered" } });
    expect(await call(CH.cloudSend.continueMission, { ...mission, seal: "s", progress: "" })).toMatchObject({ ok: true, data: { opened: true } });
    expect(await call(CH.cloudSend.sendMissionAgain, mission)).toMatchObject({ ok: true, data: { status: "sent" } });
    expect(await call(CH.cloudSend.openMission, mission)).toMatchObject({ ok: true, data: { status: "opened" } });
    expect(await call(CH.cloudSend.missionHandover, mission)).toMatchObject({ ok: true, data: { state: null } });
    expect(await call(CH.cloudSend.takeBackMission, { ...mission, confirmed: false })).toMatchObject({ ok: true, data: { status: "unsure" } });
    expect(await call(CH.cloudSend.takeBackMission, mission)).toMatchObject({ ok: false });
    expect(await call(CH.cloudSend.continueMission, { ...mission, seal: "s", progress: "", goal: "Other." })).toMatchObject({ ok: false });
  });

  it.each([
    ["an address", { sessionId: "c", seal: "s", text: "Note.", url: "https://evil.test" }],
    ["a request key", { sessionId: "c", seal: "s", text: "Note.", requestKey: "x" }],
    ["another title", { sessionId: "c", seal: "s", text: "Note.", title: "Other" }],
    ["no seal", { sessionId: "c", text: "Note." }],
  ])("refuses to continue a chat with %s", async (_what, payload) => {
    expect(await call(CH.cloudSend.continueChat, payload)).toMatchObject({ ok: false, error: { code: "validation.invalid_input" } });
    expect(parts.sender.continueChat).not.toHaveBeenCalled();
  });

  it("refuses a new summary without the word that a model may be used", async () => {
    expect(await call(CH.cloudSend.summarizeChat, { sessionId: "c", useModel: false, renew: true })).toMatchObject({ ok: false });
    expect(parts.summarizer.summarize).not.toHaveBeenCalled();
  });

  it.each([
    ["an address", { picks: [], url: "https://evil.test" }],
    ["a request key", { picks: [], requestKey: "x" }],
    ["content for a kind without words", { picks: [{ kind: "wallet", id: "1", seal: "s", text: "0xabc" }] }],
    ["another field", { picks: [{ kind: "tool", id: "1", seal: "s", endpoint: "https://evil.test" }] }],
    ["a chat without its summary", { picks: [{ kind: "chat", id: "1", seal: "s" }] }],
    ["an item without its seal", { picks: [{ kind: "wallet", id: "1" }] }],
    ["an unknown kind", { picks: [{ kind: "key", id: "1", seal: "s" }] }],
    ["the same item twice", { picks: [{ kind: "memory", id: "1", seal: "s", text: "b" }, { kind: "memory", id: "1", seal: "s", text: "a" }] }],
  ])("refuses %s from the renderer", async (_what, payload) => {
    expect(await call(CH.cloudSend.send, payload)).toMatchObject({ ok: false, error: { code: "validation.invalid_input", domain: "cloudSend" } });
    expect(parts.sender.send).not.toHaveBeenCalled();
  });

  it("refuses an unknown sender", async () => {
    const answer = await call(CH.cloudSend.send, { picks: [] }, { sender: createTestWebContents() });
    expect(answer).toMatchObject({ ok: false, error: { code: "validation.invalid_sender" } });
  });

  it("fails without quoting anything", async () => {
    parts.sender.send.mockRejectedValueOnce(new Error("Private words"));
    expect(await call(CH.cloudSend.send, { picks: [] })).toMatchObject({ ok: false, error: { code: "internal.unexpected" } });
    expect(JSON.stringify([log.warn.mock.calls, log.error.mock.calls])).not.toContain("Private words");
  });

  it("ends a model call when Vex locks, and when it quits", () => {
    watch.listener("unlocked");
    expect(parts.summarizer.stop).not.toHaveBeenCalled();
    watch.listener("locked");
    expect(parts.summarizer.stop).toHaveBeenCalledOnce();
    for (const stop of teardown) stop();
    teardown = [];
    expect(parts.summarizer.stop).toHaveBeenCalledTimes(2);
    expect(watch.off).toHaveBeenCalledOnce();
  });
});

it("is reached from its own channels only: no tool, engine or MCP file names it", () => {
  const main = path.resolve(__dirname, "../..");
  const sources = (dir: string): string[] =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/__tests__/.test(file))
      .map((file) => path.join(dir, file));
  const naming = [...sources(main), ...sources(path.resolve(main, "../../../src/vex-agent"))]
    .filter((file) => /cloud-send|cloudSend|sendImport|desktop-link/.test(readFileSync(file, "utf8")))
    .map((file) => path.relative(main, file).split(path.sep).join("/"))
    .filter((file) => !file.startsWith("cloud-send/") && !file.startsWith("cloud-link/"));
  expect(naming.sort()).toEqual(["database/cloud-send-db.ts", "ipc/cloud-send.ts", "ipc/register-all.ts"]);
});
