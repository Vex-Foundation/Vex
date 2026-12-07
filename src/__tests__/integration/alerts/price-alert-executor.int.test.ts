/**
 * Integration: the price alert poller's tick against real Postgres (F01).
 *
 * With an injected price, the tick claims an alert whose level was reached,
 * records the fire price and time on the row, and announces it once; a second
 * tick finds nothing active and announces nothing; a cancelled alert is never
 * announced.
 *
 * Lighter markets take the same path: a Lighter alert row fires on its
 * market's own price, and a Lighter read failure leaves its alerts active
 * while the token alerts in the same tick still fire.
 *
 * LIVE (opt-in, `VEX_PRICE_ALERT_LIVE=1`): the same tick with the production
 * price source against DexScreener's public API. An above-alert on WETH on
 * base is written with its level just under the live price, so the first
 * tick must claim and announce it with the price it read.
 *
 * LIVE, Lighter (same flag, public market data only, no key or account): a
 * `rises_pct 0.1` alert on the Core BTC perp and one on RHC's busiest spot
 * market are SET through the real service (real resolution, real catalogue
 * price as the reference). Their stored reference is then moved 0.2% under
 * the price they were set at, so the 0.1% rise has already happened when the
 * first tick reads the live price: this proves the live read, the claim and
 * `triggered_price` end to end; it does not wait for the market to move on
 * its own. Two ticks 30 seconds apart (the poller's own interval) with a
 * waiting alert in each environment must make at most 4 Lighter requests:
 * the poller's whole Lighter cost per minute.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { closePool, execute } from "@vex-agent/db/client.js";
import * as repo from "@vex-agent/db/repos/price-alerts.js";
import { parseBoundedDecimal } from "@tools/dexscreener/token-watch-price/decimal.js";
import {
  buildProductionPriceAlertDeps,
  runPriceAlertTick,
  type PriceAlertExecutorDeps,
} from "@vex-agent/alerts/price-alert-executor.js";
import { priceTokens } from "@vex-agent/alerts/price-source.js";
import type { AssetQuote, PriceAssetsResult } from "@vex-agent/alerts/prices.js";
import { readLighterCatalogue } from "@vex-agent/alerts/lighter-price-source.js";
import { setPriceAlert } from "@vex-agent/alerts/service.js";
import { LIGHTER_ENDPOINTS } from "@tools/lighter/constants.js";
import { requireValue } from "../../helpers/require-value.js";

const WETH = "0x4200000000000000000000000000000000000006";
const ASSET_KEY = `base:${WETH}`;
const RUN_LIVE = process.env.VEX_PRICE_ALERT_LIVE === "1";

function alertInput(over: Partial<repo.NewPriceAlert> = {}): repo.NewPriceAlert {
  return {
    assetKind: "token",
    chain: "base",
    address: WETH,
    assetKey: ASSET_KEY,
    label: "WETH",
    quoteAsset: null,
    condition: "above",
    value: "4000",
    referencePrice: "3500",
    triggerPrice: "4000",
    direction: "above",
    note: "sell some",
    origin: "chat",
    sessionId: null,
    ...over,
  };
}

async function created(over: Partial<repo.NewPriceAlert> = {}): Promise<repo.PriceAlertRow> {
  const result = await repo.createAlert(alertInput(over), 20);
  if (!result.ok) throw new Error(`createAlert refused: ${result.reason}`);
  return result.alert;
}

function priced(priceUsd: string): PriceAssetsResult {
  return {
    quotes: new Map([[ASSET_KEY, {
      source: "dex",
      assetKey: ASSET_KEY,
      price: priceUsd,
      priceDecimal: requireValue(parseBoundedDecimal(priceUsd)),
      quoteAsset: "USD",
      priceKind: "dex",
      change24hPct: null,
      pairAddress: "0xpair",
      dexId: "aerodrome",
      symbol: "WETH",
    }]]),
    failed: { dex: [], lighter: [] },
  };
}

function deps(priceUsd: string) {
  const emit = vi.fn<PriceAlertExecutorDeps["emit"]>();
  const built: PriceAlertExecutorDeps = {
    ...buildProductionPriceAlertDeps(),
    priceAssets: async () => priced(priceUsd),
    emit,
  };
  return { deps: built, emit };
}

/** A Lighter perp alert on RHC BTC, as the service stores one. */
function lighterInput(over: Partial<repo.NewPriceAlert> = {}): repo.NewPriceAlert {
  return alertInput({
    assetKind: "lighter_perp",
    chain: "rhc",
    address: "1",
    assetKey: "lighter:rhc:1",
    label: "BTC",
    quoteAsset: "USDG",
    value: "100000",
    referencePrice: "90000",
    triggerPrice: "100000",
    note: null,
    ...over,
  });
}

function lighterQuote(price: string): AssetQuote {
  return {
    source: "lighter",
    assetKey: "lighter:rhc:1",
    price,
    priceDecimal: requireValue(parseBoundedDecimal(price)),
    quoteAsset: "USDG",
    priceKind: "mark",
    change24hPct: null,
    symbol: "BTC",
    environment: "rhc",
    marketId: 1,
    kind: "lighter_perp",
  };
}

beforeEach(async () => {
  await execute("DELETE FROM price_alerts");
});

afterAll(async () => {
  await execute("DELETE FROM price_alerts");
  await closePool();
});

describe("price alert tick on real Postgres", () => {
  it("claims a reached alert once, records the fire, and announces it once", async () => {
    const alert = await created();
    const { deps: d, emit } = deps("4010.25");

    const first = await runPriceAlertTick(d);
    expect(first).toMatchObject({ active: 1, fired: 1, lostClaims: 0 });
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      alertId: alert.id,
      triggeredPrice: "4010.25",
      note: "sell some",
    }));

    const row = requireValue(await repo.getAlert(alert.id));
    expect(row.status).toBe("triggered");
    expect(row.triggeredPrice).toBe("4010.25");
    expect(row.triggeredAt).not.toBeNull();

    const second = await runPriceAlertTick(d);
    expect(second).toMatchObject({ active: 0, fired: 0 });
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it("leaves an alert short of its level active", async () => {
    const alert = await created();
    const { deps: d, emit } = deps("3999.99");
    expect((await runPriceAlertTick(d)).fired).toBe(0);
    expect(emit).not.toHaveBeenCalled();
    expect(requireValue(await repo.getAlert(alert.id)).status).toBe("active");
  });

  it("never announces a cancelled alert", async () => {
    const alert = await created();
    await repo.cancelAlert(alert.id);
    const { deps: d, emit } = deps("5000");
    expect((await runPriceAlertTick(d)).active).toBe(0);
    expect(emit).not.toHaveBeenCalled();
  });
});

describe("Lighter alerts on real Postgres", () => {
  it("fires a Lighter alert on its market's price and records the price it fired at", async () => {
    const result = await repo.createAlert(lighterInput(), 20);
    if (!result.ok) throw new Error("expected an alert");
    const emit = vi.fn<PriceAlertExecutorDeps["emit"]>();
    const report = await runPriceAlertTick({
      ...buildProductionPriceAlertDeps(),
      priceAssets: async (assets) => {
        expect(assets).toEqual([{ kind: "lighter_perp", environment: "rhc", marketId: 1, symbol: "BTC" }]);
        return { quotes: new Map([["lighter:rhc:1", lighterQuote("100012.5")]]), failed: { dex: [], lighter: [] } };
      },
      emit,
    });
    expect(report).toMatchObject({ active: 1, fired: 1 });
    const row = requireValue(await repo.getAlert(result.alert.id));
    expect(row).toMatchObject({ status: "triggered", triggeredPrice: "100012.5", assetKind: "lighter_perp", quoteAsset: "USDG" });
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      assetKind: "lighter_perp",
      quoteAsset: "USDG",
      chain: "rhc",
      triggeredPrice: "100012.5",
    }));
  });

  it("a Lighter read failure leaves its alerts active and still fires the tokens", async () => {
    const lighter = await repo.createAlert(lighterInput({ triggerPrice: "1", value: "1" }), 20);
    const token = await created();
    if (!lighter.ok) throw new Error("expected an alert");
    const emit = vi.fn<PriceAlertExecutorDeps["emit"]>();
    const report = await runPriceAlertTick({
      ...buildProductionPriceAlertDeps(),
      priceAssets: async () => ({
        quotes: priced("4100").quotes,
        failed: { dex: [], lighter: ["lighter:rhc:1"] },
      }),
      emit,
    });
    expect(report).toMatchObject({ active: 2, fired: 1, failed: { dex: 0, lighter: 1 } });
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ alertId: token.id }));
    expect(requireValue(await repo.getAlert(lighter.alert.id)).status).toBe("active");
  });
});

describe.skipIf(!RUN_LIVE)("LIVE: price alert tick against DexScreener", () => {
  it("fires an above-alert on WETH on base whose level is just under the live price", async () => {
    const live = await priceTokens([{ chain: "base", address: WETH }]);
    const quote = requireValue(live.quotes.get(ASSET_KEY));
    const level = (Number(quote.priceUsd) * 0.99).toFixed(2);
    const alert = await created({ value: level, triggerPrice: level, referencePrice: level });

    const emit = vi.fn<PriceAlertExecutorDeps["emit"]>();
    const report = await runPriceAlertTick({ ...buildProductionPriceAlertDeps(), emit });

    expect(report).toMatchObject({ active: 1, priced: 1, failed: { dex: 0, lighter: 0 }, fired: 1 });
    expect(emit).toHaveBeenCalledTimes(1);
    const event = requireValue(emit.mock.calls[0])[0];
    expect(event.alertId).toBe(alert.id);
    expect(Number(event.triggeredPrice)).toBeGreaterThanOrEqual(Number(level));
    const row = requireValue(await repo.getAlert(alert.id));
    expect(row.status).toBe("triggered");
    console.log(`[live] WETH on base read ${quote.priceUsd} USD via ${quote.dexId}; level ${level}; fired at ${event.triggeredPrice} (${event.triggeredAt})`);
  });
});

const LIGHTER_HOSTS = Object.values(LIGHTER_ENDPOINTS).map((endpoint) => new URL(endpoint.restBaseUrl).host);

function lighterRequestCounter(): { readonly count: () => number; readonly restore: () => void } {
  const original = globalThis.fetch;
  let requests = 0;
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (LIGHTER_HOSTS.includes(new URL(url).host)) requests += 1;
    return original(input, init);
  });
  return { count: () => requests, restore: () => spy.mockRestore() };
}

describe.skipIf(!RUN_LIVE)("LIVE: Lighter alerts fire on Core and RHC", () => {
  it("a Core perp and an RHC spot rises_pct 0.1 alert fire with triggered_price, at most 4 Lighter requests a minute", { timeout: 120_000 }, async () => {
    const rhc = await readLighterCatalogue("rhc");
    const spot = rhc
      .filter((row) => row.market_type === "spot" && row.status === "active" && (row.last_trade_price ?? 0) > 0)
      .sort((left, right) => (right.daily_quote_token_volume ?? 0) - (left.daily_quote_token_volume ?? 0))[0];
    if (spot === undefined) throw new Error("no active, traded spot market on RHC");

    const set = async (environment: "core" | "rhc", market: string, condition: "rises_pct" | "above", value: string) => {
      const result = await setPriceAlert({ venue: "lighter", environment, market, condition, value, origin: "app" });
      if (!result.ok) throw new Error(`${environment} ${market}: ${result.reason} ${result.message}`);
      return result;
    };
    const corePerp = await set("core", "BTC", "rises_pct", "0.1");
    const rhcSpot = await set("rhc", spot.symbol, "rises_pct", "0.1");
    // One alert per environment that never fires, so the second tick still reads both catalogues.
    const coreWait = await set("core", "ETH", "above", "1000000");
    const rhcWait = await set("rhc", "ETH", "above", "1000000");
    expect(corePerp).toMatchObject({ quoteAsset: "USDC", alert: { assetKind: "lighter_perp", chain: "core" } });
    expect(rhcSpot).toMatchObject({ quoteAsset: spot.symbol.split("/")[1], alert: { assetKind: "lighter_spot", chain: "rhc" } });

    // The move "has happened": the reference is set 0.2% under the price the
    // alert was set at, and the level is recomputed from it exactly as the
    // service does (reference * 100.1 / 100), so the live price is over it.
    for (const id of [corePerp.alert.id, rhcSpot.alert.id]) {
      await execute(
        `UPDATE price_alerts
            SET reference_price = trunc(reference_price * 0.998, 20),
                trigger_price = trunc(trunc(reference_price * 0.998, 20) * 100.1 / 100, 20)
          WHERE id = $1`,
        [id],
      );
    }

    // Past the client's 5-second cache, so the ticks below make real reads.
    await new Promise((resolve) => setTimeout(resolve, 6_000));
    const counter = lighterRequestCounter();
    const emit = vi.fn<PriceAlertExecutorDeps["emit"]>();
    try {
      const startedAt = Date.now();
      const first = await runPriceAlertTick({ ...buildProductionPriceAlertDeps(), emit });
      expect(first).toMatchObject({ active: 4, fired: 2, failed: { dex: 0, lighter: 0 } });
      await new Promise((resolve) => setTimeout(resolve, 30_000));
      const second = await runPriceAlertTick({ ...buildProductionPriceAlertDeps(), emit });
      expect(second).toMatchObject({ active: 2, fired: 0, failed: { dex: 0, lighter: 0 } });
      expect(Date.now() - startedAt).toBeLessThan(60_000);
      expect(counter.count()).toBeGreaterThanOrEqual(2);
      expect(counter.count()).toBeLessThanOrEqual(4);

      for (const set of [corePerp, rhcSpot]) {
        const row = requireValue(await repo.getAlert(set.alert.id));
        expect(row.status).toBe("triggered");
        expect(row.triggeredPrice).not.toBeNull();
        expect(Number(row.triggeredPrice)).toBeGreaterThanOrEqual(Number(row.triggerPrice));
      }
      for (const waiting of [coreWait, rhcWait]) {
        expect(requireValue(await repo.getAlert(waiting.alert.id)).status).toBe("active");
      }
      expect(emit).toHaveBeenCalledTimes(2);
      const events = emit.mock.calls.map(([event]) => event);
      console.log(`[live] Lighter alerts fired: ${JSON.stringify(events.map((event) => ({
        label: event.label,
        assetKind: event.assetKind,
        chain: event.chain,
        quoteAsset: event.quoteAsset,
        triggerPrice: event.triggerPrice,
        triggeredPrice: event.triggeredPrice,
        triggeredAt: event.triggeredAt,
      })))}; Lighter requests over two ticks 30 s apart: ${counter.count()}`);
    } finally {
      counter.restore();
    }
  });
});
