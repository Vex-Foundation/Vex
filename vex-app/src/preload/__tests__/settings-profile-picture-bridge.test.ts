/**
 * The preload half of the member's picture: the three methods send their
 * channels only with what the contract allows (bytes judged by content, or
 * nothing), refuse anything else before any invoke, and check main's answer
 * again before the renderer sees it.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const invoked = vi.hoisted(() => [] as Array<{ channel: string; envelope: Record<string, unknown> }>);
const answer = vi.hoisted(() => ({ value: { ok: true, data: null } as unknown }));

vi.mock("electron", () => ({
  ipcRenderer: {
    invoke: async (channel: string, envelope: Record<string, unknown>) => {
      invoked.push({ channel, envelope });
      return answer.value;
    },
    send: () => undefined,
    on: () => undefined,
    off: () => undefined,
  },
  contextBridge: { exposeInMainWorld: () => undefined },
}));

const { settings } = await import("../shell/settings.js");
const { CH } = await import("../../shared/ipc/channels.js");

const wireSet = settings.setProfilePicture as (input: unknown) => ReturnType<typeof settings.setProfilePicture>;

function jpeg(width = 256, height = 256, length = 64): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  bytes.set([0xff, 0xc0, 0x00, 0x11, 0x08], 20);
  const view = new DataView(bytes.buffer);
  view.setUint16(25, height);
  view.setUint16(27, width);
  return bytes;
}

const dataUrlOf = (mime: string, bytes: Uint8Array): string =>
  `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

beforeEach(() => {
  invoked.length = 0;
  answer.value = { ok: true, data: null };
});

describe("preload: settings.setProfilePicture", () => {
  it("sends exactly the bytes on the picture channel", async () => {
    const bytes = jpeg();
    answer.value = { ok: true, data: { dataUrl: dataUrlOf("image/jpeg", bytes) } };
    const result = await settings.setProfilePicture({ bytes });
    expect(result).toEqual({ ok: true, data: { dataUrl: dataUrlOf("image/jpeg", bytes) } });
    expect(invoked).toHaveLength(1);
    expect(invoked[0]?.channel).toBe(CH.settings.setProfilePicture);
    expect(invoked[0]?.envelope.payload).toEqual({ bytes });
  });

  it.each([
    ["bytes that are not a picture", { bytes: new Uint8Array(64) }],
    ["an SVG", { bytes: new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg">${" ".repeat(30)}</svg>`) }],
    ["one byte over 200 KB", { bytes: jpeg(256, 256, 200 * 1024 + 1) }],
    ["a side over 1024", { bytes: jpeg(256, 2048) }],
    ["an extra key", { bytes: jpeg(), mime: "image/jpeg" }],
    ["a path", { bytes: jpeg(), path: "/tmp/me.jpg" }],
    ["no bytes", {}],
  ])("refuses %s before any invoke", async (_case, input) => {
    const result = await wireSet(input);
    expect(result.ok).toBe(false);
    expect(invoked).toHaveLength(0);
  });
});

describe("preload: the answer is checked on its way back", () => {
  it("passes a stored picture and no picture through", async () => {
    const dataUrl = dataUrlOf("image/jpeg", jpeg());
    answer.value = { ok: true, data: { dataUrl } };
    expect(await settings.getProfilePicture()).toEqual({ ok: true, data: { dataUrl } });
    answer.value = { ok: true, data: null };
    expect(await settings.clearProfilePicture()).toEqual({ ok: true, data: null });
    expect(invoked.map((call) => call.channel)).toEqual([CH.settings.getProfilePicture, CH.settings.clearProfilePicture]);
    expect(invoked.map((call) => call.envelope.payload)).toEqual([{}, {}]);
  });

  it.each([
    ["a remote URL", { dataUrl: "https://example.com/me.jpg" }],
    ["an SVG data URL", { dataUrl: `data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}` }],
    ["a type that does not match the bytes", { dataUrl: dataUrlOf("image/png", jpeg()) }],
    ["an extra key", { dataUrl: dataUrlOf("image/jpeg", jpeg()), path: "/tmp" }],
  ])("refuses %s from main", async (_case, data) => {
    answer.value = { ok: true, data };
    const result = await settings.getProfilePicture();
    expect(result.ok).toBe(false);
  });

  it("passes main's refusal through unchanged", async () => {
    const refusal = {
      ok: false,
      error: { code: "internal.unexpected", domain: "settings", message: "m", retryable: true, userActionable: true, redacted: true, correlationId: "c" },
    };
    answer.value = refusal;
    expect(await settings.getProfilePicture()).toEqual(refusal);
  });
});
