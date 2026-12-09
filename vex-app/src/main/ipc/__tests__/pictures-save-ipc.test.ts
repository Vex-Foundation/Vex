/**
 * pictures.save IPC handler (the PnL card's "Save picture").
 *
 * Electron's `dialog`, `nativeImage` and `BrowserWindow` are stubbed; the
 * schema, `registerHandler` and the atomic write (into a real temp folder)
 * are the production ones. Pinned:
 *  - bytes that are not a bounded PNG, a name that is a path, or any extra
 *    key (a renderer path) are refused BEFORE the dialog opens;
 *  - bytes that do not decode as the size they declare are refused, and no
 *    dialog opens;
 *  - the dialog is parented to the sender's window and defaults to the bare
 *    name; a cancelled dialog writes nothing;
 *  - a picked path gets exactly the bytes, written atomically (no temp file
 *    left behind), and the answer never carries the path;
 *  - a failed write answers a safe error without the path, in the answer or
 *    in the logs;
 *  - an untrusted sender opens nothing.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CH } from "@shared/ipc/channels.js";
import type { Result, VexError } from "@shared/ipc/result.js";
import { PICTURE_PNG_MAX_BYTES, type PictureSaveResult } from "@shared/schemas/pictures.js";
import { createMainFrame, createTrustedSender } from "./test-sender.js";

const mocks = vi.hoisted(() => ({
  showSaveDialog: vi.fn(),
  fromWebContents: vi.fn<(sender: unknown) => unknown>(() => null),
  decodable: true,
  decodedSize: { width: 1200, height: 630 },
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  handlers: new Map<string, (event: unknown, raw: unknown) => Promise<Result<PictureSaveResult>>>(),
}));

vi.mock("electron", () => ({
  app: { isPackaged: true },
  BrowserWindow: { fromWebContents: mocks.fromWebContents },
  dialog: { showSaveDialog: mocks.showSaveDialog },
  nativeImage: {
    createFromBuffer: () => ({ isEmpty: () => !mocks.decodable, getSize: () => mocks.decodedSize }),
  },
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, raw: unknown) => Promise<Result<PictureSaveResult>>) => {
      mocks.handlers.set(channel, fn);
    },
    removeHandler: (channel: string) => {
      mocks.handlers.delete(channel);
    },
  },
}));
vi.mock("../../logger/index.js", () => ({ log: mocks.log }));

const { registerPicturesHandlers } = await import("../pictures.js");

/** A PNG's signature and IHDR declaring `width` x `height`, padded to `length`. */
function png(width = 1200, height = 630, length = 64): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

const NAME = "vex-btc-long-position.png";
const sender = createTrustedSender({ sender: { id: 7 } });
let folder = "";

async function invoke(payload: unknown, event: unknown = sender): Promise<Result<PictureSaveResult>> {
  const handler = mocks.handlers.get(CH.pictures.save);
  if (!handler) throw new Error("No handler for pictures.save");
  return handler(event, { requestId: "11111111-1111-4111-8111-111111111111", payload });
}

/** The error of a refused call; a call that succeeded fails the test. */
function refusal(result: Result<PictureSaveResult>): VexError {
  if (result.ok) throw new Error("expected a refusal");
  return result.error;
}

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.handlers.clear();
  mocks.decodable = true;
  mocks.decodedSize = { width: 1200, height: 630 };
  mocks.fromWebContents.mockReturnValue(null);
  registerPicturesHandlers();
  folder = await mkdtemp(path.join(tmpdir(), "vex-pictures-"));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe("pictures.save IPC", () => {
  it("writes the picked file atomically and never answers with its path", async () => {
    const target = path.join(folder, "my card.png");
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: target });
    const bytes = png();

    const result = await invoke({ bytes, suggestedName: NAME });

    expect(result).toEqual({ ok: true, data: { outcome: "saved" } });
    expect(JSON.stringify(result)).not.toContain(folder);
    expect(new Uint8Array(await readFile(target))).toEqual(bytes);
    expect(await readdir(folder)).toEqual(["my card.png"]);
    for (const call of mocks.log.info.mock.calls) expect(JSON.stringify(call)).not.toContain(folder);
  });

  it("parents the dialog to the sender's window and offers the bare name as a PNG", async () => {
    const win = { id: "window" };
    mocks.fromWebContents.mockReturnValue(win);
    mocks.showSaveDialog.mockResolvedValue({ canceled: true, filePath: undefined });

    const result = await invoke({ bytes: png(), suggestedName: NAME });

    expect(result).toEqual({ ok: true, data: { outcome: "cancelled" } });
    expect(mocks.fromWebContents).toHaveBeenCalledWith(sender.sender);
    expect(mocks.showSaveDialog).toHaveBeenCalledWith(win, expect.objectContaining({
      defaultPath: NAME,
      filters: [{ name: "PNG image", extensions: ["png"] }],
    }));
    expect(await readdir(folder)).toEqual([]);
  });

  it.each([
    ["a path as the name", { bytes: png(), suggestedName: "../../etc/vex-x.png" }],
    ["an absolute path as the name", { bytes: png(), suggestedName: "/tmp/vex-x.png" }],
    ["a name of another type", { bytes: png(), suggestedName: "vex-x.exe" }],
    ["a renderer-chosen path", { bytes: png(), suggestedName: NAME, path: "/tmp/x.png" }],
    ["bytes that are not a PNG", { bytes: new Uint8Array(64).fill(1), suggestedName: NAME }],
    ["a PNG too large", { bytes: png(1200, 630, PICTURE_PNG_MAX_BYTES + 1), suggestedName: NAME }],
    ["a PNG declaring a huge size", { bytes: png(20_000, 630), suggestedName: NAME }],
    ["bytes as a plain array", { bytes: Array.from(png()), suggestedName: NAME }],
  ])("refuses %s before any dialog opens", async (_case, payload) => {
    expect(refusal(await invoke(payload)).code).toBe("validation.invalid_input");
    expect(mocks.showSaveDialog).not.toHaveBeenCalled();
  });

  it("refuses bytes that do not decode as the picture they declare", async () => {
    mocks.decodable = false;
    expect(refusal(await invoke({ bytes: png(), suggestedName: NAME })).code).toBe("validation.invalid_input");
    mocks.decodable = true;
    mocks.decodedSize = { width: 10, height: 10 };
    expect((await invoke({ bytes: png(), suggestedName: NAME })).ok).toBe(false);
    expect(mocks.showSaveDialog).not.toHaveBeenCalled();
  });

  it("answers a safe error without the path when the write fails, and leaves no temp file", async () => {
    const target = path.join(folder, "missing", "card.png");
    mocks.showSaveDialog.mockResolvedValue({ canceled: false, filePath: target });

    const result = await invoke({ bytes: png(), suggestedName: NAME });

    expect(refusal(result).code).toBe("internal.unexpected");
    expect(refusal(result).domain).toBe("pictures");
    expect(JSON.stringify(result)).not.toContain(folder);
    for (const call of mocks.log.warn.mock.calls) expect(JSON.stringify(call)).not.toContain(folder);
    expect(await readdir(folder)).toEqual([]);
  });

  it("opens nothing for an untrusted sender", async () => {
    const untrusted = { senderFrame: createMainFrame("https://example.com/"), sender: { id: 7 } };
    const result = await invoke({ bytes: png(), suggestedName: NAME }, untrusted);
    expect(refusal(result).code).toBe("validation.invalid_sender");
    expect(mocks.showSaveDialog).not.toHaveBeenCalled();
  });
});
