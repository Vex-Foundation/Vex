/**
 * Watchlist and PriceAlert (F01): the two chat tools over the alerts service.
 *
 * Pins: every action reaches the service with exactly what the model said, a
 * refusal comes back as one sentence naming its reason, `list` reports itself
 * as a read, a chat-set alert carries `origin: 'chat'` and the session, and a
 * malformed call is refused before the service is touched.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { InternalToolContext } from "@vex-agent/tools/internal/types.js";

const mockRead = vi.fn();
const mockAdd = vi.fn();
const mockRemove = vi.fn();
const mockSet = vi.fn();
const mockCancel = vi.fn();
vi.mock("@vex-agent/alerts/service.js", () => ({
  WATCHLIST_BATCH_LIMIT: 10,
  // The batch runs each item through the single-item calls, in order, as the
  // real service does; the tool's contract is what reaches them.
  editWatchlist: async (input: { add?: unknown[]; remove?: string[] }) => {
    const removed: unknown[] = [];
    for (const assetKey of input.remove ?? []) removed.push(await mockRemove({ assetKey }));
    const added: unknown[] = [];
    for (const add of input.add ?? []) added.push(await mockAdd(add));
    return { added, removed };
  },
  readWatchlist: (...a: unknown[]) => mockRead(...a),
  addToWatchlist: (...a: unknown[]) => mockAdd(...a),
  removeFromWatchlist: (...a: unknown[]) => mockRemove(...a),
  setPriceAlert: (...a: unknown[]) => mockSet(...a),
  cancelPriceAlert: (...a: unknown[]) => mockCancel(...a),
}));

const { handleWatchlist } = await import("@vex-agent/tools/internal/alerts/watchlist.js");
const { handlePriceAlert } = await import("@vex-agent/tools/internal/alerts/price-alert.js");

const SESSION = "session-1";
const context = { sessionId: SESSION } as InternalToolContext;
const WETH = "0x4200000000000000000000000000000000000006";

const ALERT = {
  id: "11111111-1111-4111-8111-111111111111",
  label: "WETH",
  condition: "above",
  value: "4000",
  triggerPrice: "4000",
  direction: "above",
  status: "active",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Watchlist", () => {
  it("lists the snapshot and reports the call as a read", async () => {
    const snapshot = { items: [], activeAlerts: [], firedAlerts: [], limits: { watchlist: 30, activeAlerts: 20 }, pricedAt: "x" };
    mockRead.mockResolvedValue(snapshot);
    const result = await handleWatchlist({ action: "list" }, context);
    expect(result.success).toBe(true);
    expect(result.actionKind).toBe("read");
    expect(JSON.parse(result.output)).toEqual(snapshot);
  });

  it("passes the turn's abort signal to the price read", async () => {
    mockRead.mockResolvedValue({});
    const controller = new AbortController();
    await handleWatchlist({ action: "list" }, { ...context, abortSignal: controller.signal });
    expect(mockRead).toHaveBeenCalledWith({ signal: controller.signal });
  });

  it("adds a token with the user's label, one result per asset", async () => {
    mockAdd.mockResolvedValue({ ok: true, item: { assetKey: `base:${WETH}` }, created: true });
    const result = await handleWatchlist({ action: "add", assets: [{ chain: "base", tokenAddress: WETH, label: "My WETH" }] }, context);
    expect(mockAdd).toHaveBeenCalledWith({ venue: "dex", chain: "base", tokenAddress: WETH, label: "My WETH" });
    expect(JSON.parse(result.output)).toEqual({ results: [{ ok: true, item: { assetKey: `base:${WETH}` }, created: true }] });
    expect(result.actionKind).toBeUndefined();
  });

  it("renders a wholly refused call as one sentence naming its reason", async () => {
    mockAdd.mockResolvedValue({ ok: false, reason: "watchlist_full", message: "The watchlist holds at most 30 tokens." });
    const result = await handleWatchlist({ action: "add", assets: [{ chain: "base", tokenAddress: WETH }] }, context);
    expect(result.success).toBe(false);
    expect(result.output).toBe("Watchlist: watchlist_full. The watchlist holds at most 30 tokens.");
  });

  it("adds Lighter markets and tokens in one call, and one refusal does not drop the rest", async () => {
    mockAdd
      .mockResolvedValueOnce({ ok: true, item: { assetKey: "lighter:rhc:1" }, created: true })
      .mockResolvedValueOnce({ ok: false, reason: "unknown_market", message: "Lighter RHC has no market NOPE." })
      .mockResolvedValueOnce({ ok: true, item: { assetKey: `base:${WETH}` }, created: false });
    const result = await handleWatchlist({
      action: "add",
      assets: [
        { venue: "lighter", environment: "rhc", market: "BTC" },
        { venue: "lighter", environment: "rhc", market: "NOPE" },
        { chain: "base", tokenAddress: WETH },
      ],
    }, context);
    expect(mockAdd.mock.calls.map(([input]) => input)).toEqual([
      { venue: "lighter", environment: "rhc", market: "BTC" },
      { venue: "lighter", environment: "rhc", market: "NOPE" },
      { venue: "dex", chain: "base", tokenAddress: WETH },
    ]);
    expect(result.success).toBe(true);
    expect(JSON.parse(result.output)).toEqual({ results: [
      { ok: true, item: { assetKey: "lighter:rhc:1" }, created: true },
      { ok: false, refusal: "Watchlist: unknown_market. Lighter RHC has no market NOPE." },
      { ok: true, item: { assetKey: `base:${WETH}` }, created: false },
    ] });
  });

  it("removes up to 10 by asset key, one result each", async () => {
    mockRemove
      .mockResolvedValueOnce({ ok: true, assetKey: `base:${WETH}` })
      .mockResolvedValueOnce({ ok: false, reason: "not_found", message: "That asset is not on the watchlist." });
    const result = await handleWatchlist({ action: "remove", assetKeys: [`base:${WETH}`, "lighter:rhc:1"] }, context);
    expect(mockRemove.mock.calls.map(([input]) => input)).toEqual([{ assetKey: `base:${WETH}` }, { assetKey: "lighter:rhc:1" }]);
    expect(JSON.parse(result.output)).toEqual({ results: [
      { ok: true, assetKey: `base:${WETH}` },
      { ok: false, refusal: "Watchlist: not_found. That asset is not on the watchlist." },
    ] });
  });

  it("refuses more than 10 adds or removes, or none, before touching the service", async () => {
    const eleven = Array.from({ length: 11 }, () => ({ chain: "base", tokenAddress: WETH }));
    expect((await handleWatchlist({ action: "add", assets: eleven }, context)).output).toMatch(/at most 10 assets/);
    const keys = Array.from({ length: 11 }, () => `base:${WETH}`);
    expect((await handleWatchlist({ action: "remove", assetKeys: keys }, context)).output).toMatch(/at most 10 assetKeys/);
    expect((await handleWatchlist({ action: "add", assets: [] }, context)).success).toBe(false);
    expect(mockAdd).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it("refuses add without a token address before touching the service", async () => {
    const result = await handleWatchlist({ action: "add", assets: [{ chain: "base" }] }, context);
    expect(result.success).toBe(false);
    expect(result.output).toBe("Watchlist: assets[0]: tokenAddress is required for add");
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it("refuses a Lighter add without its market, and mixed venue fields, writing none of the batch", async () => {
    const missing = await handleWatchlist({ action: "add", assets: [{ venue: "lighter", environment: "core" }] }, context);
    expect(missing.output).toBe("Watchlist: assets[0]: market is required for a Lighter add (e.g. 'BTC' or 'ETH/USDC')");
    const mixed = await handleWatchlist({
      action: "add",
      assets: [{ venue: "lighter", environment: "rhc", market: "BTC" }, { chain: "base", tokenAddress: WETH, market: "BTC" }],
    }, context);
    expect(mixed.output).toBe("Watchlist: assets[1]: environment and market are for venue 'lighter'; set venue 'lighter' for a Lighter market");
    const crossed = await handleWatchlist({ action: "add", assets: [{ venue: "lighter", environment: "rhc", market: "BTC", chain: "base" }] }, context);
    expect(crossed.success).toBe(false);
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it("refuses the single-asset fields of the old shape", async () => {
    const result = await handleWatchlist({ action: "add", chain: "base", tokenAddress: WETH }, context);
    expect(result.success).toBe(false);
    expect(mockAdd).not.toHaveBeenCalled();
  });

  it("refuses an unknown action", async () => {
    const result = await handleWatchlist({ action: "clear" }, context);
    expect(result.success).toBe(false);
    expect(mockRead).not.toHaveBeenCalled();
  });
});

describe("PriceAlert", () => {
  it("sets an alert from chat with the session it came from", async () => {
    mockSet.mockResolvedValue({ ok: true, status: "created", alert: ALERT, priceUsd: "3950" });
    const result = await handlePriceAlert(
      { action: "set", chain: "base", tokenAddress: WETH, condition: "above", value: "4000", note: "sell some" },
      context,
    );
    expect(mockSet).toHaveBeenCalledWith({
      venue: "dex",
      chain: "base",
      tokenAddress: WETH,
      condition: "above",
      value: "4000",
      note: "sell some",
      origin: "chat",
      sessionId: SESSION,
    });
    expect(JSON.parse(result.output)).toEqual({ status: "created", alert: ALERT, priceUsd: "3950" });
  });

  it("sets a Lighter alert and returns the price in the market's quote asset", async () => {
    const lighterAlert = { ...ALERT, assetKind: "lighter_perp", label: "1000PEPE", quoteAsset: "USDC", bundleSize: 1000 };
    mockSet.mockResolvedValue({ ok: true, status: "created", alert: lighterAlert, price: "0.0036", quoteAsset: "USDC" });
    const result = await handlePriceAlert(
      { action: "set", venue: "lighter", environment: "core", market: "1000PEPE", condition: "below", value: "0.0035" },
      context,
    );
    expect(mockSet).toHaveBeenCalledWith({
      venue: "lighter",
      environment: "core",
      market: "1000PEPE",
      condition: "below",
      value: "0.0035",
      origin: "chat",
      sessionId: SESSION,
    });
    const output = JSON.parse(result.output);
    expect(output).toEqual({ status: "created", alert: lighterAlert, price: "0.0036", quoteAsset: "USDC" });
    expect(output).not.toHaveProperty("priceUsd");
  });

  it("refuses a Lighter set without its environment before touching the service", async () => {
    const result = await handlePriceAlert({ action: "set", venue: "lighter", market: "BTC", condition: "above", value: "1" }, context);
    expect(result.output).toBe("PriceAlert: environment is required for a Lighter set ('core' or 'rhc')");
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("returns the waiting alert on a repeat", async () => {
    mockSet.mockResolvedValue({ ok: true, status: "already_set", alert: ALERT, priceUsd: "3950" });
    const result = await handlePriceAlert(
      { action: "set", chain: "base", tokenAddress: WETH, condition: "above", value: "4000" },
      context,
    );
    expect(JSON.parse(result.output).status).toBe("already_set");
  });

  it("renders a refusal as one sentence naming its reason", async () => {
    mockSet.mockResolvedValue({ ok: false, reason: "already_past", message: "WETH is already above 4000." });
    const result = await handlePriceAlert(
      { action: "set", chain: "base", tokenAddress: WETH, condition: "above", value: "4000" },
      context,
    );
    expect(result.success).toBe(false);
    expect(result.output).toBe("PriceAlert: already_past. WETH is already above 4000.");
  });

  it("refuses a condition outside the four", async () => {
    const result = await handlePriceAlert(
      { action: "set", chain: "base", tokenAddress: WETH, condition: "crosses", value: "4000" },
      context,
    );
    expect(result.success).toBe(false);
    expect(mockSet).not.toHaveBeenCalled();
  });

  it("cancels by id", async () => {
    mockCancel.mockResolvedValue({ ok: true, alert: { ...ALERT, status: "cancelled" } });
    const result = await handlePriceAlert({ action: "cancel", alertId: ALERT.id }, context);
    expect(mockCancel).toHaveBeenCalledWith({ alertId: ALERT.id, origin: "chat" });
    expect(result.success).toBe(true);
  });

  it("renders an unknown id as not_found", async () => {
    mockCancel.mockResolvedValue({ ok: false, reason: "not_found", message: "No waiting alert has that id." });
    const result = await handlePriceAlert({ action: "cancel", alertId: "nope" }, context);
    expect(result.output).toBe("PriceAlert: not_found. No waiting alert has that id.");
  });
});
