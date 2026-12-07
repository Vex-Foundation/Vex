import { describe, expect, it } from "vitest";

import type { PriceAlertRow, WatchlistItemRow } from "@vex-agent/db/repos/price-alerts.js";
import type { AssetQuote, PriceAssetsResult } from "@vex-agent/alerts/prices.js";
import {
  ACTIVE_ALERT_LIMIT,
  WATCHLIST_BATCH_LIMIT,
  WATCHLIST_LIMIT,
  acknowledgeFired,
  addToWatchlist,
  cancelPriceAlert,
  editWatchlist,
  readWatchlist,
  removeFromWatchlist,
  setPriceAlert,
  type AlertServiceDeps,
  type SetPriceAlertInput,
} from "@vex-agent/alerts/service.js";
import { parseBoundedDecimal, type BoundedDecimal } from "../../../tools/dexscreener/token-watch-price/decimal.js";
import { parseLighterEnvironment, resolveFromCatalogue } from "@vex-agent/alerts/lighter-market.js";
import type { PricedAsset } from "@vex-agent/alerts/prices.js";
import type { LighterEnvironment } from "@tools/lighter/constants.js";
import type { LighterMarketDetail } from "@tools/lighter/types.js";

const WETH = "0x4200000000000000000000000000000000000006";
const SOL_MINT = "So11111111111111111111111111111111111111112";
const NOW = new Date("2026-10-24T12:00:00.000Z");

function dec(raw: string): BoundedDecimal {
  const parsed = parseBoundedDecimal(raw);
  if (parsed === null) throw new Error(`not a decimal: ${raw}`);
  return parsed;
}

function quote(assetKey: string, priceUsd: string, symbol: string | null = "WETH"): AssetQuote {
  return {
    source: "dex",
    assetKey,
    price: priceUsd,
    priceDecimal: dec(priceUsd),
    quoteAsset: "USD",
    priceKind: "dex",
    change24hPct: 1.5,
    pairAddress: "0xpool",
    dexId: "uniswap",
    symbol,
  };
}

function lighterQuote(
  assetKey: string,
  price: string,
  quoteAsset: string,
  symbol: string,
  priceKind: "mark" | "last_trade" = "mark",
): AssetQuote {
  const [, environment = "core", id = "0"] = assetKey.split(":");
  return {
    source: "lighter",
    assetKey,
    price,
    priceDecimal: dec(price),
    quoteAsset,
    priceKind,
    change24hPct: 0.8,
    symbol,
    environment: environment as LighterEnvironment,
    marketId: Number(id),
    kind: priceKind === "mark" ? "lighter_perp" : "lighter_spot",
  };
}

function market(symbol: string, marketId: number, over: Partial<LighterMarketDetail> = {}): LighterMarketDetail {
  return {
    symbol,
    market_id: marketId,
    market_type: symbol.includes("/") ? "spot" : "perp",
    base_asset_id: 0,
    quote_asset_id: 0,
    status: "active",
    taker_fee: "0",
    maker_fee: "0",
    liquidation_fee: "0",
    min_base_amount: "0",
    min_quote_amount: "0",
    supported_size_decimals: 0,
    supported_price_decimals: 0,
    supported_quote_decimals: 0,
    order_quote_limit: "0",
    is_maker_fee_enabled: false,
    is_taker_fee_enabled: false,
    ...over,
  };
}

/** The catalogues the fake resolves Lighter markets against, through the real resolver. */
const CATALOGUE: Record<LighterEnvironment, LighterMarketDetail[]> = {
  core: [market("BTC", 1), market("1000PEPE", 4), market("DEAD", 9, { status: "inactive" }), market("ETH/USDC", 2048)],
  rhc: [market("BTC", 1), market("ETH", 0), market("ETH/USDG", 2048)],
};

interface Fake {
  readonly deps: AlertServiceDeps;
  readonly watchlist: WatchlistItemRow[];
  readonly alerts: PriceAlertRow[];
  readonly acknowledgedIds: string[][];
  readonly priced: PricedAsset[][];
}

function fake(prices: { quotes?: AssetQuote[]; failed?: string[] } = {}): Fake {
  const watchlist: WatchlistItemRow[] = [];
  const alerts: PriceAlertRow[] = [];
  const acknowledgedIds: string[][] = [];
  const priced: PricedAsset[][] = [];
  let seq = 0;
  const priceResult = (): PriceAssetsResult => ({
    quotes: new Map((prices.quotes ?? []).map((q) => [q.assetKey, q])),
    failed: {
      dex: (prices.failed ?? []).filter((key) => !key.startsWith("lighter:")),
      lighter: (prices.failed ?? []).filter((key) => key.startsWith("lighter:")),
    },
  });
  const deps: AlertServiceDeps = {
    now: () => NOW,
    priceAssets: async (assets) => {
      priced.push([...assets]);
      return priceResult();
    },
    resolveLighterMarket: async ({ environment, market: name }) => {
      const env = parseLighterEnvironment(environment);
      if (env === null) return { ok: false, reason: "unsupported_chain", message: "Use core or rhc." };
      return resolveFromCatalogue(env, name, CATALOGUE[env]);
    },
    repo: {
      listWatchlist: async () => [...watchlist],
      addWatchlistItem: async (input, limit) => {
        const found = watchlist.find((w) => w.assetKey === input.assetKey);
        if (found !== undefined) return { ok: true, item: found, created: false };
        if (watchlist.length >= limit) return { ok: false, reason: "watchlist_full" };
        const item = { id: `w${++seq}`, createdAt: NOW.toISOString(), ...input };
        watchlist.push(item);
        return { ok: true, item, created: true };
      },
      removeWatchlistItem: async (assetKey) => {
        const index = watchlist.findIndex((w) => w.assetKey === assetKey);
        if (index < 0) return false;
        watchlist.splice(index, 1);
        return true;
      },
      listAlerts: async ({ status }) => alerts.filter((a) => a.status === status),
      createAlert: async (input, limit) => {
        const found = alerts.find(
          (a) => a.status === "active" && a.assetKey === input.assetKey && a.condition === input.condition && a.value === input.value,
        );
        if (found !== undefined) return { ok: true, alert: found, created: false };
        if (alerts.filter((a) => a.status === "active").length >= limit) return { ok: false, reason: "too_many_alerts" };
        const alert: PriceAlertRow = {
          ...input,
          id: `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`,
          status: "active",
          triggeredAt: null,
          triggeredPrice: null,
          acknowledgedAt: null,
          createdAt: NOW.toISOString(),
        };
        alerts.push(alert);
        return { ok: true, alert, created: true };
      },
      cancelAlert: async (id) => {
        const index = alerts.findIndex((a) => a.id === id && a.status === "active");
        const found = alerts[index];
        if (found === undefined) return null;
        const cancelled: PriceAlertRow = { ...found, status: "cancelled" };
        alerts[index] = cancelled;
        return cancelled;
      },
      acknowledgeFired: async (ids) => {
        acknowledgedIds.push([...ids]);
        return ids.length;
      },
      clearFired: async (ids) => ids.length,
    },
  };
  return { deps, watchlist, alerts, acknowledgedIds, priced };
}

function alertInput(over: Partial<Extract<SetPriceAlertInput, { venue: "dex" }>> = {}): SetPriceAlertInput {
  return { venue: "dex", chain: "base", tokenAddress: WETH, condition: "above", value: "4000", origin: "chat", sessionId: "s1", ...over };
}

const WETH_KEY = `base:${WETH}`;

describe("setPriceAlert", () => {
  it("stores a level alert with the read price as its reference", async () => {
    const f = fake({ quotes: [quote(WETH_KEY, "3500")] });
    const result = await setPriceAlert(alertInput({ value: "4000.00", note: " take profit " }), f.deps);
    expect(result).toMatchObject({ ok: true, status: "created", price: "3500", quoteAsset: "USD", priceUsd: "3500" });
    expect(f.alerts[0]).toMatchObject({
      assetKey: WETH_KEY,
      value: "4000",
      referencePrice: "3500",
      triggerPrice: "4000",
      direction: "above",
      note: "take profit",
      label: "WETH",
      origin: "chat",
      sessionId: "s1",
    });
  });

  it("turns a percentage into its absolute level", async () => {
    const f = fake({ quotes: [quote(WETH_KEY, "2000")] });
    await setPriceAlert(alertInput({ condition: "falls_pct", value: "12.5" }), f.deps);
    expect(f.alerts[0]).toMatchObject({ triggerPrice: "1750", direction: "below", value: "12.5" });
  });

  it("returns the waiting alert as already_set on a replay", async () => {
    const f = fake({ quotes: [quote(WETH_KEY, "3500")] });
    const first = await setPriceAlert(alertInput(), f.deps);
    const again = await setPriceAlert(alertInput(), f.deps);
    if (!first.ok || !again.ok) throw new Error("expected alerts");
    expect(again.status).toBe("already_set");
    expect(again.alert.id).toBe(first.alert.id);
  });

  it("normalises an EVM address and accepts chain aliases", async () => {
    const f = fake({ quotes: [quote(WETH_KEY, "3500")] });
    const result = await setPriceAlert(alertInput({ tokenAddress: WETH.toUpperCase().replace("0X", "0x") }), f.deps);
    expect(result).toMatchObject({ ok: true });
    expect(f.alerts[0]?.address).toBe(WETH);
  });

  it("refuses by name", async () => {
    const priced = fake({ quotes: [quote(WETH_KEY, "3500")] });
    const cases: Array<[Partial<Extract<SetPriceAlertInput, { venue: "dex" }>>, string]> = [
      [{ chain: "notachain" }, "unsupported_chain"],
      [{ venue: "dex", chain: "solana", tokenAddress: WETH }, "invalid_address"],
      [{ tokenAddress: SOL_MINT }, "invalid_address"],
      [{ value: "0" }, "invalid_value"],
      [{ value: "1e3" }, "invalid_value"],
      [{ condition: "rises_pct", value: "1000.5" }, "invalid_value"],
      [{ condition: "falls_pct", value: "100" }, "invalid_value"],
      [{ note: "x".repeat(141) }, "invalid_note"],
      [{ label: "x".repeat(81) }, "invalid_label"],
      [{ value: "3500" }, "already_past"],
      [{ condition: "below", value: "3600" }, "already_past"],
    ];
    for (const [over, reason] of cases) {
      expect(await setPriceAlert(alertInput(over), priced.deps)).toMatchObject({ ok: false, reason });
    }
    expect(priced.alerts).toHaveLength(0);
  });

  it("says no_price, and words a failed read differently from an unpriced token", async () => {
    const unpriced = await setPriceAlert(alertInput(), fake().deps);
    const failed = await setPriceAlert(alertInput(), fake({ failed: [WETH_KEY] }).deps);
    expect(unpriced).toMatchObject({ ok: false, reason: "no_price" });
    expect(failed).toMatchObject({ ok: false, reason: "no_price" });
    if (unpriced.ok || failed.ok) throw new Error("expected refusals");
    expect(unpriced.message).not.toBe(failed.message);
  });

  it("refuses the 21st waiting alert", async () => {
    const f = fake({ quotes: [quote(WETH_KEY, "3500")] });
    for (let n = 0; n < ACTIVE_ALERT_LIMIT; n++) {
      expect(await setPriceAlert(alertInput({ value: String(4000 + n) }), f.deps)).toMatchObject({ ok: true });
    }
    expect(await setPriceAlert(alertInput({ value: "9999" }), f.deps)).toMatchObject({ ok: false, reason: "too_many_alerts" });
  });

  it("labels with the user's words, else the pool symbol, else a short address", async () => {
    const own = fake({ quotes: [quote(WETH_KEY, "3500")] });
    await setPriceAlert(alertInput({ label: "My ETH" }), own.deps);
    expect(own.alerts[0]?.label).toBe("My ETH");
    const bare = fake({ quotes: [quote(WETH_KEY, "3500", null)] });
    await setPriceAlert(alertInput(), bare.deps);
    expect(bare.alerts[0]?.label).toBe("0x4200...0006");
  });
});

describe("cancelPriceAlert", () => {
  it("cancels a waiting alert once, and calls anything else not_found", async () => {
    const f = fake({ quotes: [quote(WETH_KEY, "3500")] });
    const created = await setPriceAlert(alertInput(), f.deps);
    if (!created.ok) throw new Error("expected an alert");
    expect(await cancelPriceAlert({ alertId: created.alert.id }, f.deps)).toMatchObject({ ok: true });
    expect(await cancelPriceAlert({ alertId: created.alert.id }, f.deps)).toMatchObject({ ok: false, reason: "not_found" });
    expect(await cancelPriceAlert({ alertId: "not-a-uuid" }, f.deps)).toMatchObject({ ok: false, reason: "not_found" });
  });
});

describe("watchlist", () => {
  it("follows a token with the pool symbol and returns it again on a replay", async () => {
    const f = fake({ quotes: [quote(WETH_KEY, "3500")] });
    expect(await addToWatchlist({ venue: "dex", chain: "base", tokenAddress: WETH }, f.deps)).toMatchObject({
      ok: true,
      created: true,
      item: {
        label: "WETH",
        priceStatus: "priced",
        quote: { source: "dex", price: "3500", quoteAsset: "USD", priceKind: "dex", priceUsd: "3500", dexId: "uniswap" },
      },
    });
    expect(await addToWatchlist({ venue: "dex", chain: "base", tokenAddress: WETH }, f.deps)).toMatchObject({ ok: true, created: false });
  });

  it("follows a token with no price yet, labelled by its address", async () => {
    const f = fake();
    expect(await addToWatchlist({ venue: "dex", chain: "solana", tokenAddress: SOL_MINT }, f.deps)).toMatchObject({
      ok: true,
      item: { label: "So1111...1112", priceStatus: "no_price", quote: null },
    });
  });

  it("refuses the 31st token and an address that does not fit the chain", async () => {
    const f = fake();
    for (let n = 0; n < WATCHLIST_LIMIT; n++) {
      await addToWatchlist({ venue: "dex", chain: "base", tokenAddress: `0x${n.toString(16).padStart(40, "0")}` }, f.deps);
    }
    expect(await addToWatchlist({ venue: "dex", chain: "base", tokenAddress: WETH }, f.deps)).toMatchObject({ ok: false, reason: "watchlist_full" });
    expect(await addToWatchlist({ venue: "dex", chain: "base", tokenAddress: "nope" }, f.deps)).toMatchObject({ ok: false, reason: "invalid_address" });
  });

  it("removes a followed token, and says not_found when there is none", async () => {
    const f = fake();
    await addToWatchlist({ venue: "dex", chain: "base", tokenAddress: WETH }, f.deps);
    expect(await removeFromWatchlist({ assetKey: WETH_KEY }, f.deps)).toMatchObject({ ok: true });
    expect(await removeFromWatchlist({ assetKey: WETH_KEY }, f.deps)).toMatchObject({ ok: false, reason: "not_found" });
  });
});

describe("editWatchlist", () => {
  it("adds and removes several assets in one call, one result each, and one refusal drops nothing else", async () => {
    const f = fake({ quotes: [quote(WETH_KEY, "3500")] });
    await addToWatchlist({ venue: "lighter", environment: "rhc", market: "ETH" }, f.deps);
    const result = await editWatchlist({
      remove: ["lighter:rhc:0", "lighter:rhc:999"],
      add: [
        { venue: "dex", chain: "base", tokenAddress: WETH },
        { venue: "lighter", environment: "rhc", market: "NOPE" },
        { venue: "lighter", environment: "rhc", market: "BTC" },
        { venue: "dex", chain: "base", tokenAddress: "nope" },
      ],
    }, f.deps);
    expect(result.removed).toMatchObject([{ ok: true, assetKey: "lighter:rhc:0" }, { ok: false, reason: "not_found" }]);
    expect(result.added).toMatchObject([
      { ok: true, created: true, item: { assetKey: WETH_KEY } },
      { ok: false, reason: "unknown_market" },
      { ok: true, created: true, item: { assetKey: "lighter:rhc:1" } },
      { ok: false, reason: "invalid_address" },
    ]);
    expect((await readWatchlist({}, f.deps)).items.map((item) => item.assetKey).sort()).toEqual([WETH_KEY, "lighter:rhc:1"].sort());
  });

  it("still checks the limit on every insert of a batch", async () => {
    const f = fake();
    for (let n = 0; n < WATCHLIST_LIMIT - 1; n++) {
      await addToWatchlist({ venue: "dex", chain: "base", tokenAddress: `0x${n.toString(16).padStart(40, "0")}` }, f.deps);
    }
    const result = await editWatchlist({
      add: [
        { venue: "dex", chain: "base", tokenAddress: WETH },
        { venue: "lighter", environment: "rhc", market: "BTC" },
      ],
    }, f.deps);
    expect(result.added).toMatchObject([{ ok: true }, { ok: false, reason: "watchlist_full" }]);
  });

  it("refuses more than 10 adds or removes before touching anything", async () => {
    const f = fake();
    const eleven = Array.from({ length: WATCHLIST_BATCH_LIMIT + 1 }, () => WETH_KEY);
    await expect(editWatchlist({ remove: eleven }, f.deps)).rejects.toThrow(RangeError);
    expect(WATCHLIST_BATCH_LIMIT).toBe(10);
  });
});

describe("readWatchlist", () => {
  it("prices every followed token and marks unpriced and failed rows apart", async () => {
    const SOL_KEY = `solana:${SOL_MINT}`;
    const other = `0x${"1".repeat(40)}`;
    const f = fake({ quotes: [quote(WETH_KEY, "3500")], failed: [SOL_KEY] });
    await addToWatchlist({ venue: "dex", chain: "base", tokenAddress: WETH }, f.deps);
    await addToWatchlist({ venue: "dex", chain: "solana", tokenAddress: SOL_MINT }, f.deps);
    await addToWatchlist({ venue: "dex", chain: "base", tokenAddress: other }, f.deps);
    const snapshot = await readWatchlist({}, f.deps);
    expect(snapshot.items.map((i) => i.priceStatus)).toEqual(["priced", "unavailable", "no_price"]);
    expect(snapshot.limits).toEqual({ watchlist: 30, activeAlerts: 20 });
    expect(snapshot.pricedAt).toBe(NOW.toISOString());
  });
});

describe("acknowledgeFired", () => {
  it("passes only well-formed ids, and clears when asked", async () => {
    const f = fake();
    const id = "00000000-0000-4000-8000-000000000001";
    expect(await acknowledgeFired({ alertIds: [id, "bad"], clear: true }, f.deps)).toEqual({ ok: true, acknowledged: 1, cleared: 1 });
    expect(f.acknowledgedIds).toEqual([[id]]);
  });
});

describe("Lighter markets", () => {
  const BTC_RHC = "lighter:rhc:1";
  const PEPE_CORE = "lighter:core:4";
  const lighterAlert = (over: Partial<Extract<SetPriceAlertInput, { venue: "lighter" }>> = {}): SetPriceAlertInput => ({
    venue: "lighter",
    environment: "core",
    market: "1000pepe",
    condition: "above",
    value: "0.004",
    origin: "chat",
    sessionId: "s1",
    ...over,
  });

  it("follows a perp under its catalogue symbol, in its quote asset, whatever label is given", async () => {
    const f = fake({ quotes: [lighterQuote(BTC_RHC, "90100.5", "USDG", "BTC")] });
    const added = await addToWatchlist({ venue: "lighter", environment: "rhc", market: "btc", label: "my coin" }, f.deps);
    expect(added).toMatchObject({
      ok: true,
      created: true,
      item: {
        assetKey: BTC_RHC,
        assetKind: "lighter_perp",
        chain: "rhc",
        address: "1",
        label: "BTC",
        quoteAsset: "USDG",
        bundleSize: null,
        priceStatus: "priced",
        quote: { source: "lighter", price: "90100.5", quoteAsset: "USDG", priceKind: "mark", marketId: 1 },
      },
    });
    expect(f.priced).toEqual([[{ kind: "lighter_perp", environment: "rhc", marketId: 1, symbol: "BTC" }]]);
    expect(await addToWatchlist({ venue: "lighter", environment: "rhc", market: "BTC" }, f.deps)).toMatchObject({ created: false });
  });

  it("follows a spot market and states a bundled market's unit", async () => {
    const f = fake();
    expect(await addToWatchlist({ venue: "lighter", environment: "rhc", market: "eth/usdg" }, f.deps)).toMatchObject({
      ok: true,
      item: { assetKind: "lighter_spot", quoteAsset: "USDG", label: "ETH/USDG", priceStatus: "no_price", quote: null },
    });
    expect(await addToWatchlist({ venue: "lighter", environment: "core", market: "1000PEPE" }, f.deps)).toMatchObject({
      ok: true,
      item: { label: "1000PEPE", bundleSize: 1000 },
    });
  });

  it("refuses an unknown market, an inactive one and an unknown environment, and stores nothing", async () => {
    const f = fake();
    expect(await addToWatchlist({ venue: "lighter", environment: "core", market: "NOPE" }, f.deps)).toMatchObject({ ok: false, reason: "unknown_market" });
    expect(await addToWatchlist({ venue: "lighter", environment: "core", market: "DEAD" }, f.deps)).toMatchObject({ ok: false, reason: "market_inactive" });
    expect(await setPriceAlert(lighterAlert({ environment: "mainnet" }), f.deps)).toMatchObject({ ok: false, reason: "unsupported_chain" });
    expect(f.watchlist).toHaveLength(0);
    expect(f.alerts).toHaveLength(0);
    expect(f.priced).toHaveLength(0);
  });

  it("sets an alert in the market's own units and quote asset, with no USD price", async () => {
    const f = fake({ quotes: [lighterQuote(PEPE_CORE, "0.0036", "USDC", "1000PEPE")] });
    const set = await setPriceAlert(lighterAlert(), f.deps);
    expect(set).toMatchObject({ ok: true, status: "created", price: "0.0036", quoteAsset: "USDC" });
    if (!set.ok) throw new Error("expected an alert");
    expect(set.priceUsd).toBeUndefined();
    expect(set.alert).toMatchObject({
      assetKind: "lighter_perp",
      chain: "core",
      address: "4",
      assetKey: PEPE_CORE,
      label: "1000PEPE",
      quoteAsset: "USDC",
      referencePrice: "0.0036",
      triggerPrice: "0.004",
      bundleSize: 1000,
    });
    const again = await setPriceAlert(lighterAlert({ value: "0.0040" }), f.deps);
    expect(again).toMatchObject({ ok: true, status: "already_set" });
  });

  it("words a level already passed in the quote asset and the unit", async () => {
    const f = fake({ quotes: [lighterQuote(PEPE_CORE, "0.0036", "USDC", "1000PEPE")] });
    const refused = await setPriceAlert(lighterAlert({ value: "0.003" }), f.deps);
    expect(refused).toMatchObject({ ok: false, reason: "already_past" });
    if (refused.ok) throw new Error("expected a refusal");
    expect(refused.message).toContain("0.0036 USDC per 1,000 PEPE");
    expect(refused.message).not.toContain("$");
    expect(refused.message).not.toContain("USD ");
  });

  it("says no_price for a market with no mark, and words a failed read apart", async () => {
    const unpriced = await setPriceAlert(lighterAlert({ environment: "rhc", market: "BTC" }), fake().deps);
    const failed = await setPriceAlert(lighterAlert({ environment: "rhc", market: "BTC" }), fake({ failed: [BTC_RHC] }).deps);
    expect(unpriced).toMatchObject({ ok: false, reason: "no_price" });
    expect(failed).toMatchObject({ ok: false, reason: "no_price" });
    if (unpriced.ok || failed.ok) throw new Error("expected refusals");
    expect(unpriced.message).toContain("BTC on Lighter RHC has no mark price");
    expect(unpriced.message).not.toBe(failed.message);
  });

  it("shares the alert limit with tokens", async () => {
    const f = fake({ quotes: [quote(WETH_KEY, "3500"), lighterQuote(PEPE_CORE, "0.0036", "USDC", "1000PEPE")] });
    for (let n = 0; n < ACTIVE_ALERT_LIMIT; n++) {
      await setPriceAlert(alertInput({ value: String(4000 + n) }), f.deps);
    }
    expect(await setPriceAlert(lighterAlert(), f.deps)).toMatchObject({ ok: false, reason: "too_many_alerts" });
  });

  it("prices a stored Lighter row by its environment, market id and symbol, and gives its alerts their unit", async () => {
    const f = fake({ quotes: [lighterQuote(PEPE_CORE, "0.0036", "USDC", "1000PEPE")] });
    await addToWatchlist({ venue: "lighter", environment: "core", market: "1000PEPE" }, f.deps);
    await setPriceAlert(lighterAlert(), f.deps);
    f.priced.length = 0;
    const snapshot = await readWatchlist({}, f.deps);
    expect(f.priced).toEqual([[{ kind: "lighter_perp", environment: "core", marketId: 4, symbol: "1000PEPE" }]]);
    expect(snapshot.items[0]).toMatchObject({ priceStatus: "priced", bundleSize: 1000 });
    expect(snapshot.activeAlerts[0]).toMatchObject({ bundleSize: 1000, quoteAsset: "USDC" });
  });
});
