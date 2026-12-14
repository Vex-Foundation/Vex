/**
 * The preload half of the spending-limits bridge: each method sends its own
 * channel with a schema-validated payload, an off-contract input never reaches
 * `ipcRenderer.invoke`, main's answer is checked again before the renderer
 * sees it, and the change event drops anything off contract.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

type IpcListener = (event: unknown, ...args: unknown[]) => void;
const listeners = vi.hoisted(() => new Map<string, Set<IpcListener>>());
const invoked = vi.hoisted(() => [] as Array<{ channel: string; envelope: Record<string, unknown> }>);
const reply = vi.hoisted(() => ({ value: null as unknown }));

vi.mock("electron", () => ({
  ipcRenderer: {
    invoke: async (channel: string, envelope: Record<string, unknown>) => {
      invoked.push({ channel, envelope });
      return reply.value;
    },
    on: (channel: string, listener: IpcListener) => {
      const set = listeners.get(channel) ?? new Set<IpcListener>();
      set.add(listener);
      listeners.set(channel, set);
    },
    removeListener: (channel: string, listener: IpcListener) => {
      listeners.get(channel)?.delete(listener);
    },
    send: () => undefined,
  },
  contextBridge: { exposeInMainWorld: () => undefined },
}));

const { settings } = await import("../shell/settings.js");
const { CH, EV } = await import("../../shared/ipc/channels.js");

type WireResult = Awaited<ReturnType<typeof settings.updateSpendLimits>>;
/** The bridge as an untyped caller reaches it: the refusal under test is a runtime one. */
const wireUpdate = settings.updateSpendLimits as (input: Record<string, unknown>) => Promise<WireResult>;
const wirePause = settings.setSpendPause as (input: Record<string, unknown>) => Promise<WireResult>;

const VIEW = { perTradeUsd: 100, dailyUsd: 500, paused: false, usedLast24hUsd: 320, confirmedAt: null, revision: 1 };

function emit(channel: string, payload: unknown): void {
  for (const listener of listeners.get(channel) ?? []) listener({}, payload);
}

beforeEach(() => {
  invoked.length = 0;
  listeners.clear();
  reply.value = { ok: true, data: VIEW };
});

describe("settings spending limits bridge", () => {
  it("reads on its own channel with an empty payload", async () => {
    expect(await settings.getSpendLimits()).toEqual({ ok: true, data: VIEW });
    expect(invoked.map((call) => [call.channel, call.envelope.payload])).toEqual([[CH.settings.getSpendLimits, {}]]);
  });

  it("sends an update with its reauth exactly as given", async () => {
    const input = {
      perTradeUsd: 200,
      dailyUsd: null,
      expectedRevision: 1,
      confirm: true,
      reauth: { kind: "password" as const, password: "pw" },
    };
    await settings.updateSpendLimits(input);
    expect(invoked).toHaveLength(1);
    expect(invoked[0]?.channel).toBe(CH.settings.updateSpendLimits);
    expect(invoked[0]?.envelope.payload).toEqual(input);
  });

  it("sends Pause all on its own channel", async () => {
    await settings.setSpendPause({ paused: true, expectedRevision: 3 });
    expect(invoked[0]?.channel).toBe(CH.settings.setSpendPause);
    expect(invoked[0]?.envelope.payload).toEqual({ paused: true, expectedRevision: 3 });
  });

  it("refuses off-contract inputs before invoking", async () => {
    for (const input of [
      { perTradeUsd: 100, dailyUsd: 500, expectedRevision: 1, extra: 1 },
      { perTradeUsd: "100", dailyUsd: 500, expectedRevision: 1 },
      { perTradeUsd: 100, dailyUsd: 500, expectedRevision: 0 },
      { perTradeUsd: 100, dailyUsd: 500, expectedRevision: 1, reauth: { kind: "password", password: "" } },
      { perTradeUsd: 100, dailyUsd: 500, expectedRevision: 1, reauth: { kind: "faceid" } },
    ]) {
      const result = await wireUpdate(input);
      expect(result.ok).toBe(false);
    }
    expect((await wirePause({ paused: "no", expectedRevision: 1 })).ok).toBe(false);
    expect(invoked).toEqual([]);
  });

  it("checks main's answer again before the renderer sees it", async () => {
    reply.value = { ok: true, data: { ...VIEW, perTradeUsd: -1 } };
    const result = await settings.getSpendLimits();
    expect(result).toMatchObject({ ok: false, error: { code: "internal.contract_violation", domain: "preload" } });
    reply.value = { ok: true, data: { ...VIEW, injected: true } };
    expect((await settings.getSpendLimits()).ok).toBe(false);
  });

  it("passes main's refusal through unchanged", async () => {
    const error = {
      code: "spend.reauth_required",
      domain: "settings",
      message: "needs re-auth",
      retryable: false,
      userActionable: true,
      redacted: true,
      correlationId: "c",
    };
    reply.value = { ok: false, error };
    expect(await settings.updateSpendLimits({ perTradeUsd: 900, dailyUsd: 500, expectedRevision: 1 })).toEqual({
      ok: false,
      error,
    });
  });

  it("delivers a valid change event and drops an off-contract one", () => {
    const cb = vi.fn();
    const off = settings.onSpendLimitsChanged(cb);
    emit(EV.settings.spendLimitsChanged, VIEW);
    emit(EV.settings.spendLimitsChanged, { ...VIEW, revision: 0 });
    emit(EV.settings.spendLimitsChanged, { ...VIEW, extra: true });
    emit(EV.settings.spendLimitsChanged, null);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(VIEW);
    off();
    emit(EV.settings.spendLimitsChanged, VIEW);
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
