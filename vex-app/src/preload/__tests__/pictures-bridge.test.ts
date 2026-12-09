/**
 * The preload half of "Save picture": the one method sends its channel only
 * with bounded PNG bytes and a plain `vex-*.png` name, and refuses anything
 * else (a path, an extra key, bytes that are not a PNG) before any invoke.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const invoked = vi.hoisted(() => [] as Array<{ channel: string; envelope: Record<string, unknown> }>);

vi.mock("electron", () => ({
  ipcRenderer: {
    invoke: async (channel: string, envelope: Record<string, unknown>) => {
      invoked.push({ channel, envelope });
      return { ok: true, data: { outcome: "saved" } };
    },
    send: () => undefined,
    on: () => undefined,
    off: () => undefined,
  },
  contextBridge: { exposeInMainWorld: () => undefined },
}));

const { pictures } = await import("../shell/pictures.js");
const { CH } = await import("../../shared/ipc/channels.js");

const wireSave = pictures.save as (input: Record<string, unknown>) => ReturnType<typeof pictures.save>;

function png(): Uint8Array {
  const bytes = new Uint8Array(64);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, 1200);
  new DataView(bytes.buffer).setUint32(20, 630);
  return bytes;
}

beforeEach(() => {
  invoked.length = 0;
});

describe("preload pictures bridge", () => {
  it("sends bounded PNG bytes and the name on the picture channel", async () => {
    const bytes = png();
    const result = await pictures.save({ bytes, suggestedName: "vex-btc-long-position.png" });
    expect(result).toEqual({ ok: true, data: { outcome: "saved" } });
    expect(invoked).toHaveLength(1);
    expect(invoked[0]?.channel).toBe(CH.pictures.save);
    expect(invoked[0]?.envelope.payload).toEqual({ bytes, suggestedName: "vex-btc-long-position.png" });
  });

  it.each([
    ["a path", { bytes: png(), suggestedName: "vex-x.png", path: "/tmp/x.png" }],
    ["a folder in the name", { bytes: png(), suggestedName: "pics/vex-x.png" }],
    ["bytes that are not a PNG", { bytes: new Uint8Array(64), suggestedName: "vex-x.png" }],
  ])("refuses %s before any invoke", async (_case, input) => {
    const result = await wireSave(input);
    expect(result.ok).toBe(false);
    expect(invoked).toHaveLength(0);
  });
});
