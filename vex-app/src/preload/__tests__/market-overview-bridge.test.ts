/**
 * The Market overview reads are ABORTABLE and carry a view, nothing more.
 *
 * Asserted on the wire, as `board-abortable-bridges.test.ts` does: `cancel`
 * must send `vex:cancel` with THIS request's correlation id, so main's
 * `ctx.signal` fires and the read stops once no view waits on it. A view the
 * contract does not allow is refused in preload and never sent.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

interface Invocation {
  readonly channel: string;
  readonly payload: { readonly requestId: string; readonly payload: unknown };
}

const invocations: Invocation[] = [];

vi.mock("electron", () => ({
  ipcRenderer: {
    invoke: (channel: string, payload: Invocation["payload"]) => {
      invocations.push({ channel, payload });
      return Promise.resolve({ ok: true, data: {} });
    },
    on: () => undefined,
    removeListener: () => undefined,
  },
}));

const { CH } = await import("../../shared/ipc/channels.js");
const { market } = await import("../shell/market.js");

beforeEach(() => {
  invocations.length = 0;
});

const methods: ReadonlyArray<[string, string, () => { cancel: () => void }]> = [
  ["readOverviewMovers", CH.market.readOverviewMovers, () => market.readOverviewMovers({ venue: "merged", includeStocks: false })],
  ["readOverviewHeatmap", CH.market.readOverviewHeatmap, () => market.readOverviewHeatmap({ venue: "bybit", includeStocks: true, limit: 50 })],
  ["lookupOverview", CH.market.lookupOverview, () => market.lookupOverview({ query: "PEPE" })],
];

describe("the Market overview bridge", () => {
  it.each(methods)("%s sends its view and a cancel that reaches vex:cancel", (_name, channel, invoke) => {
    const invocation = invoke();
    const sent = invocations.find((entry) => entry.channel === channel);
    expect(sent).toBeDefined();
    for (const forbidden of ["url", "host", "origin", "timeoutMs", "cadenceMs"]) {
      expect(sent?.payload.payload).not.toHaveProperty(forbidden);
    }

    invocation.cancel();
    invocation.cancel();
    const cancels = invocations.filter((entry) => entry.channel === CH.cancel);
    expect(cancels).toHaveLength(1);
    expect(cancels[0]?.payload.payload).toEqual({ correlationId: sent?.payload.requestId });
  });

  it.each([
    ["an unknown venue", () => market.readOverviewMovers({ venue: "coinbase" as "merged", includeStocks: false })],
    ["a movers limit over 25", () => market.readOverviewMovers({ venue: "merged", includeStocks: false, limit: 26 })],
    ["a heatmap limit over 100", () => market.readOverviewHeatmap({ venue: "merged", includeStocks: false, limit: 101 })],
    ["an empty lookup", () => market.lookupOverview({ query: "   " })],
    ["a lookup over 128 characters", () => market.lookupOverview({ query: "x".repeat(129) })],
  ])("refuses %s in preload without sending it", async (_name, invoke) => {
    const invocation = invoke();
    const result = await invocation.promise;
    expect(result.ok).toBe(false);
    expect(invocations).toEqual([]);
  });
});
