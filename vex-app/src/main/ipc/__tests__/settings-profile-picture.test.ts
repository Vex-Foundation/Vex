/**
 * `vex.settings.getProfilePicture` / `setProfilePicture` /
 * `clearProfilePicture`: the member's own picture, kept on this computer.
 *
 * Regressions this catches:
 * - bytes stored that are not a JPEG, PNG or WebP by content, over 200 KB,
 *   over 1024 px a side, or sent with any key but `bytes`;
 * - a stored type taken from anything but the bytes;
 * - a read that draws a row whose bytes are not their stored type;
 * - a request that runs before the engine database is ready (the name's
 *   gate: the picture is readable exactly when the name is);
 * - an untrusted sender reaching the store;
 * - the bytes or the `data:` URL written to the log.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Result } from "@shared/ipc/result.js";
import type { ProfilePictureView } from "@shared/schemas/profile-picture.js";
import { createTestWebContents, createTrustedSender, type TestIpcEvent } from "./test-sender.js";

type Handler = (event: TestIpcEvent, raw: unknown) => Promise<Result<ProfilePictureView>>;
const handlers = vi.hoisted(() => new Map<string, Handler>());
const mocks = vi.hoisted(() => ({
  ensureEngineDbUrl: vi.fn(),
  getProfilePicture: vi.fn(),
  setProfilePicture: vi.fn(),
  clearProfilePicture: vi.fn(),
  logged: [] as string[],
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  },
  app: { isPackaged: true },
}));
vi.mock("../../logger/index.js", () => {
  const record = (...args: unknown[]): void => {
    mocks.logged.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
  };
  return { log: { info: record, warn: record, error: record, debug: record } };
});
vi.mock("../../database/engine-db-readiness.js", () => ({
  ensureEngineDbUrl: (...args: unknown[]) => mocks.ensureEngineDbUrl(...args),
}));
vi.mock("@vex-agent/db/repos/profile-picture.js", () => ({
  getProfilePicture: (...args: unknown[]) => mocks.getProfilePicture(...args),
  setProfilePicture: (...args: unknown[]) => mocks.setProfilePicture(...args),
  clearProfilePicture: (...args: unknown[]) => mocks.clearProfilePicture(...args),
}));

const { registerProfilePictureSettingsHandlers } = await import("../settings-profile-picture.js");
const { CH } = await import("@shared/ipc/channels.js");

const sender = createTrustedSender({ sender: createTestWebContents() });

async function call(channel: string, payload: unknown, event: TestIpcEvent = sender): Promise<Result<ProfilePictureView>> {
  const handler = handlers.get(channel);
  if (handler === undefined) throw new Error(`Handler not registered: ${channel}`);
  return handler(event, { requestId: "00000000-0000-4000-8000-000000000190", payload });
}

/** A 256 x 256 baseline JPEG header: SOI, APP0, SOF0 (height first). */
function jpeg(width = 256, height = 256, length = 64): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  bytes.set([0xff, 0xc0, 0x00, 0x11, 0x08], 20);
  const view = new DataView(bytes.buffer);
  view.setUint16(25, height);
  view.setUint16(27, width);
  return bytes;
}

function png(width = 256, height = 256): Uint8Array {
  const bytes = new Uint8Array(64);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const dataUrlOf = (mime: string, bytes: Uint8Array): string =>
  `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

function dataOf(result: Result<ProfilePictureView>): ProfilePictureView {
  if (!result.ok) throw new Error(`expected success, got ${result.error.code}`);
  return result.data;
}

const DB_DOWN = {
  ok: false,
  error: {
    code: "internal.unexpected",
    domain: "database",
    message: "Database unavailable. Verify services are running and retry.",
    retryable: true,
    userActionable: true,
    redacted: true,
    correlationId: "c",
  },
} as const;

beforeEach(() => {
  vi.clearAllMocks();
  handlers.clear();
  mocks.logged.length = 0;
  mocks.ensureEngineDbUrl.mockResolvedValue({ ok: true, data: undefined });
  mocks.getProfilePicture.mockResolvedValue(null);
  mocks.setProfilePicture.mockResolvedValue(undefined);
  mocks.clearProfilePicture.mockResolvedValue(undefined);
  registerProfilePictureSettingsHandlers();
});

describe("settings.getProfilePicture", () => {
  it("answers null when no picture is set", async () => {
    expect(dataOf(await call(CH.settings.getProfilePicture, {}))).toBeNull();
  });

  it("answers the stored picture as a data URL of its type", async () => {
    const bytes = jpeg();
    mocks.getProfilePicture.mockResolvedValueOnce({ mime: "image/jpeg", bytes, updatedAt: new Date() });
    expect(dataOf(await call(CH.settings.getProfilePicture, {}))).toEqual({ dataUrl: dataUrlOf("image/jpeg", bytes) });
  });

  it("answers no picture for a row whose bytes are not its stored type", async () => {
    mocks.getProfilePicture.mockResolvedValueOnce({ mime: "image/png", bytes: jpeg(), updatedAt: new Date() });
    expect(dataOf(await call(CH.settings.getProfilePicture, {}))).toBeNull();
    mocks.getProfilePicture.mockResolvedValueOnce({ mime: "image/jpeg", bytes: new Uint8Array(64), updatedAt: new Date() });
    expect(dataOf(await call(CH.settings.getProfilePicture, {}))).toBeNull();
  });

  it("waits for the engine database, as the name does, and refuses without touching the repo", async () => {
    mocks.ensureEngineDbUrl.mockResolvedValueOnce(DB_DOWN);
    const result = await call(CH.settings.getProfilePicture, {});
    expect(result.ok).toBe(false);
    expect(mocks.getProfilePicture).not.toHaveBeenCalled();
  });

  it("refuses an input with any key", async () => {
    expect((await call(CH.settings.getProfilePicture, { all: true })).ok).toBe(false);
  });

  it("says a failed read without the cause's words", async () => {
    mocks.getProfilePicture.mockRejectedValueOnce(new Error("relation does not exist"));
    const result = await call(CH.settings.getProfilePicture, {});
    expect(result.ok).toBe(false);
    expect(mocks.logged.join("\n")).not.toContain("relation does not exist");
  });
});

describe("settings.setProfilePicture", () => {
  it("stores the bytes with the type read from them, and answers the stored view", async () => {
    const bytes = png();
    mocks.getProfilePicture.mockResolvedValueOnce({ mime: "image/png", bytes, updatedAt: new Date() });
    const result = await call(CH.settings.setProfilePicture, { bytes });
    expect(dataOf(result)).toEqual({ dataUrl: dataUrlOf("image/png", bytes) });
    expect(mocks.setProfilePicture).toHaveBeenCalledTimes(1);
    const [stored] = mocks.setProfilePicture.mock.calls[0] as [{ mime: string; bytes: Uint8Array }];
    expect(stored.mime).toBe("image/png");
    expect(Array.from(stored.bytes)).toEqual(Array.from(bytes));
  });

  it.each([
    ["bytes that are not a picture", { bytes: new Uint8Array(64) }],
    ["a GIF", { bytes: new TextEncoder().encode(`GIF89a${" ".repeat(40)}`) }],
    ["an SVG", { bytes: new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg">${" ".repeat(30)}</svg>`) }],
    ["one byte over 200 KB", { bytes: jpeg(256, 256, 200 * 1024 + 1) }],
    ["a side over 1024", { bytes: jpeg(1025, 256) }],
    ["a claimed type beside the bytes", { bytes: jpeg(), mime: "image/png" }],
    ["a path", { bytes: jpeg(), path: "/Users/me/me.jpg" }],
    ["base64 in place of bytes", { bytes: Buffer.from(jpeg()).toString("base64") }],
  ])("refuses %s and stores nothing", async (_case, payload) => {
    const result = await call(CH.settings.setProfilePicture, payload);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe("validation.invalid_input");
    expect(mocks.setProfilePicture).not.toHaveBeenCalled();
  });

  it("accepts exactly 200 KB", async () => {
    const bytes = jpeg(256, 256, 200 * 1024);
    mocks.getProfilePicture.mockResolvedValueOnce({ mime: "image/jpeg", bytes, updatedAt: new Date() });
    expect((await call(CH.settings.setProfilePicture, { bytes })).ok).toBe(true);
  });

  it("waits for the engine database and stores nothing while it is down", async () => {
    mocks.ensureEngineDbUrl.mockResolvedValueOnce(DB_DOWN);
    expect((await call(CH.settings.setProfilePicture, { bytes: jpeg() })).ok).toBe(false);
    expect(mocks.setProfilePicture).not.toHaveBeenCalled();
  });

  it("refuses an untrusted sender before the store", async () => {
    const untrusted = { ...sender, senderFrame: { ...sender.senderFrame, url: "https://evil.example" } };
    expect((await call(CH.settings.setProfilePicture, { bytes: jpeg() }, untrusted)).ok).toBe(false);
    expect(mocks.setProfilePicture).not.toHaveBeenCalled();
  });

  it("a failed store is a retryable failure, not a refusal", async () => {
    mocks.setProfilePicture.mockRejectedValueOnce(new Error("disk full"));
    const result = await call(CH.settings.setProfilePicture, { bytes: jpeg() });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).not.toBe("validation.invalid_input");
  });

  it("never logs the bytes or the data URL", async () => {
    const bytes = jpeg();
    mocks.getProfilePicture.mockResolvedValueOnce({ mime: "image/jpeg", bytes, updatedAt: new Date() });
    await call(CH.settings.setProfilePicture, { bytes });
    await call(CH.settings.setProfilePicture, { bytes: new Uint8Array(64) });
    const text = mocks.logged.join("\n");
    const base64 = Buffer.from(bytes).toString("base64");
    expect(text).not.toContain(base64);
    expect(text).not.toContain("data:image");
    expect(text).not.toMatch(/255,216,255/);
  });
});

describe("settings.clearProfilePicture", () => {
  it("deletes the picture and answers null", async () => {
    expect(dataOf(await call(CH.settings.clearProfilePicture, {}))).toBeNull();
    expect(mocks.clearProfilePicture).toHaveBeenCalledTimes(1);
  });

  it("waits for the engine database and deletes nothing while it is down", async () => {
    mocks.ensureEngineDbUrl.mockResolvedValueOnce(DB_DOWN);
    expect((await call(CH.settings.clearProfilePicture, {})).ok).toBe(false);
    expect(mocks.clearProfilePicture).not.toHaveBeenCalled();
  });

  it("refuses an input with any key", async () => {
    expect((await call(CH.settings.clearProfilePicture, { bytes: jpeg() })).ok).toBe(false);
    expect(mocks.clearProfilePicture).not.toHaveBeenCalled();
  });
});
