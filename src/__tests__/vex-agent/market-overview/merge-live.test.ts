/**
 * The merged movers, spot-checked live for five coins.
 *
 * Gated: runs only with `VEX_CEX_PUBLIC_LIVE=1`. Reads every venue live,
 * merges them, and for BTC, ETH, SOL, HYPE and PEPE checks each venue's leg
 * against that venue's own 5 minute candles, a separate public read:
 *
 *  - the leg's price is within 1% of the latest candle close;
 *  - the open its 24 hour change implies lies among the closes from 25 to 22
 *    hours earlier (widened by 0.5%), which is what a rolling "24h" means.
 *    The band is not tighter because Lighter's window does not start exactly
 *    24 hours back: on 2026-12-07 its SOL open matched the price 23 to 24
 *    hours earlier (see `CexPublic.md`);
 *  - the venues agree on one unit's price within 2% (PEPE crosses
 *    `1000PEPE` and `kPEPE`, so this is the multiplier check).
 *
 * Candles are read for Lighter and Hyperliquid. A venue named in
 * `VEX_CEX_PUBLIC_EXPECT_UNAVAILABLE` must answer unavailable and is skipped.
 * The printed lines are what `CexPublic.md` records.
 */

import { describe, expect, it } from "vitest";
import { getLighterClient } from "../../../tools/lighter/client.js";
import { CexPublicReader } from "../../../tools/cex-public/read.js";
import { readVenues } from "../../../tools/cex-public/venues.js";
import { mergeByBase, type MergedMarketLeg } from "../../../vex-agent/market-overview/merge.js";

const RUN_LIVE = process.env.VEX_CEX_PUBLIC_LIVE === "1";
const describeLive = RUN_LIVE ? describe : describe.skip;

const EXPECT_UNAVAILABLE = new Set(
  (process.env.VEX_CEX_PUBLIC_EXPECT_UNAVAILABLE ?? "").split(",").map((v) => v.trim()).filter(Boolean),
);

const COINS = ["BTC", "ETH", "SOL", "HYPE", "PEPE"] as const;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

interface Candle {
  readonly t: number;
  readonly c: number;
}

function nearest(candles: readonly Candle[], t: number): Candle | undefined {
  let best: Candle | undefined;
  for (const candle of candles) {
    if (best === undefined || Math.abs(candle.t - t) < Math.abs(best.t - t)) best = candle;
  }
  return best;
}

async function hyperliquidCandles(coin: string, now: number): Promise<Candle[]> {
  const response = await fetch("https://api.hyperliquid.xyz/info", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "candleSnapshot",
      req: { coin, interval: "5m", startTime: now - DAY_MS - HOUR_MS - 10 * 60_000, endTime: now },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await response.json()) as Array<{ t: number; c: string }>;
  return body.map((c) => ({ t: c.t, c: Number(c.c) }));
}

async function lighterCandles(symbol: string, now: number): Promise<Candle[]> {
  const client = getLighterClient();
  const catalogue = await client.getAllMarketDetails("core", { filter: "all" });
  const market = catalogue.order_book_details.find((m) => m.symbol === symbol);
  if (market === undefined) return [];
  const response = await client.getCandles("core", {
    marketId: market.market_id,
    resolution: "5m",
    startTimestamp: now - DAY_MS - HOUR_MS - 10 * 60_000,
    endTimestamp: now,
    countBack: 320,
  });
  return response.c.map((c) => ({ t: c.t, c: c.c }));
}

function candlesFor(leg: MergedMarketLeg, now: number): Promise<Candle[]> | undefined {
  if (leg.venue === "hyperliquid") return hyperliquidCandles(leg.symbol, now);
  if (leg.venue === "lighter" && leg.kind === "perp") return lighterCandles(leg.symbol, now);
  return undefined;
}

describeLive("merged movers, live spot-check", () => {
  it("agrees with each venue's own candles for five coins", async () => {
    const snapshot = await readVenues({ reader: new CexPublicReader() });
    for (const answer of snapshot.answers) {
      if (EXPECT_UNAVAILABLE.has(answer.venue)) expect(answer.status).toBe("unavailable");
      else expect(answer.status, answer.venue).toBe("ok");
    }
    const rows = snapshot.answers.flatMap((a) => (a.status === "ok" ? a.rows : []));
    const merged = mergeByBase(rows);
    const now = Date.now();
    console.log(`[merge-live] read at ${new Date(snapshot.observedAt).toISOString()}`);

    let checkedLegs = 0;
    for (const coin of COINS) {
      const entry = merged.find((m) => m.key === `coin:${coin}`);
      expect(entry, coin).toBeDefined();
      if (entry === undefined) continue;
      console.log(
        `[merge-live] ${coin}: price ${entry.price} change ${entry.changePct24h.toFixed(3)}% from ${entry.markets[0]?.venue} ${entry.markets[0]?.symbol}; venues ${entry.venues.join(", ")}; max gap ${entry.maxPriceGapPct.toFixed(3)}%`,
      );
      expect(entry.maxPriceGapPct, `${coin} venues disagree`).toBeLessThan(2);

      for (const leg of entry.markets) {
        const pending = candlesFor(leg, now);
        if (pending === undefined) continue;
        const candles = await pending;
        const latest = candles.at(-1);
        const band = candles.filter((c) => c.t >= now - DAY_MS - HOUR_MS && c.t <= now - DAY_MS + 2 * HOUR_MS);
        const dayAgo = nearest(candles, now - DAY_MS);
        expect(latest, `${leg.venue} ${leg.symbol} candles`).toBeDefined();
        expect(band.length, `${leg.venue} ${leg.symbol} candles a day back`).toBeGreaterThan(0);
        if (latest === undefined || dayAgo === undefined) continue;
        // Candles price the contract; the leg prices one unit.
        const unit = leg.symbol.startsWith("1000") || leg.symbol.startsWith("k") ? 1000 : 1;
        const legContractPrice = leg.price * unit;
        const impliedOpen = legContractPrice / (1 + leg.changePct24h / 100);
        const priceGap = Math.abs(legContractPrice / latest.c - 1) * 100;
        const low = Math.min(...band.map((c) => c.c)) * 0.995;
        const high = Math.max(...band.map((c) => c.c)) * 1.005;
        const exactGap = Math.abs(impliedOpen / dayAgo.c - 1) * 100;
        console.log(
          `[merge-live]   ${leg.venue} ${leg.symbol}: price ${legContractPrice} vs candle ${latest.c} (${priceGap.toFixed(3)}%); implied open ${impliedOpen.toPrecision(7)}, close exactly 24h earlier ${dayAgo.c} (${exactGap.toFixed(3)}%), closes 25h to 22h earlier ${(low / 0.995).toPrecision(7)} to ${(high / 1.005).toPrecision(7)}`,
        );
        expect(priceGap, `${leg.venue} ${leg.symbol} price`).toBeLessThan(1);
        expect(impliedOpen, `${leg.venue} ${leg.symbol} 24h open`).toBeGreaterThanOrEqual(low);
        expect(impliedOpen, `${leg.venue} ${leg.symbol} 24h open`).toBeLessThanOrEqual(high);
        checkedLegs += 1;
      }
    }
    expect(checkedLegs).toBeGreaterThanOrEqual(COINS.length);
  }, 180_000);
});
