/**
 * LIVE, read-only: the watchlist's Lighter prices match the desk's own reads
 * of the same markets in the same minute, on Core and on RHC, and every
 * verified bundle unit still names a live market.
 *
 * For each environment it prices, through `priceAssets` (the source the
 * watchlist, the alert service and the poller use), the BTC perp, one active
 * spot market and 1000PEPE, then reads the same markets the desk's way
 * (`readLighterTradingMarketList`, the market picker's read, and the
 * per-market detail the ticket reads) and compares:
 *   - a perp's watchlist price is the detail's `mark_price`, within 0.5%
 *     (the two reads are seconds apart), and within 2% of the desk's last
 *     trade;
 *   - a spot market's watchlist price is the desk's last trade, within 0.5%;
 *   - the quote asset is USDC on Core and USDG on RHC.
 *
 * Public market data only: no key, no account, no vault, nothing sent.
 * Gated by VEX_LIGHTER_PANEL_LIVE=1, as the desk's other live reads are.
 */

import { describe, expect, it } from "vitest";

import { getLighterClient } from "@tools/lighter/client.js";
import type { LighterEnvironment } from "@tools/lighter/constants.js";
import type { LighterMarketDetail } from "@tools/lighter/types.js";
import { readLighterCatalogue } from "@vex-agent/alerts/lighter-price-source.js";
import { LIGHTER_BUNDLE_UNITS, lighterBundleUnit } from "@vex-agent/alerts/lighter-units.js";
import { priceAssets, type PricedAsset } from "@vex-agent/alerts/prices.js";
import { readLighterTradingMarketList } from "../trading-panel-service.js";

const describeLive = process.env["VEX_LIGHTER_PANEL_LIVE"] === "1" ? describe : describe.skip;

const QUOTE: Record<LighterEnvironment, string> = { core: "USDC", rhc: "USDG" };

/** |a - b| / b, as a plain number: fine for a tolerance check in a test. */
function gap(a: string | number, b: string | number): number {
  return Math.abs(Number(a) - Number(b)) / Number(b);
}

function activeSpot(details: readonly LighterMarketDetail[]): LighterMarketDetail {
  const spots = details
    .filter((row) => row.market_type === "spot" && row.status === "active" && (row.last_trade_price ?? 0) > 0)
    .sort((left, right) => (right.daily_quote_token_volume ?? 0) - (left.daily_quote_token_volume ?? 0));
  const spot = spots[0];
  if (spot === undefined) throw new Error("no active, traded spot market in this catalogue");
  return spot;
}

function perpNamed(details: readonly LighterMarketDetail[], symbol: string): LighterMarketDetail {
  const perp = details.find((row) => row.market_type === "perp" && row.symbol === symbol && row.status === "active");
  if (perp === undefined) throw new Error(`no active ${symbol} perp in this catalogue`);
  return perp;
}

describeLive("Lighter watchlist prices against the desk, live", () => {
  for (const environment of ["core", "rhc"] as const) {
    it(`${environment}: BTC perp, one spot market and 1000PEPE match the desk in the same minute`, { timeout: 60_000 }, async () => {
      const client = getLighterClient();
      const details = await readLighterCatalogue(environment);
      const btc = perpNamed(details, "BTC");
      const pepe = perpNamed(details, "1000PEPE");
      const spot = activeSpot(details);
      const assets: PricedAsset[] = [
        { kind: "lighter_perp", environment, marketId: btc.market_id, symbol: btc.symbol },
        { kind: "lighter_perp", environment, marketId: pepe.market_id, symbol: pepe.symbol },
        { kind: "lighter_spot", environment, marketId: spot.market_id, symbol: spot.symbol },
      ];

      const startedAt = Date.now();
      const watchlist = await priceAssets(assets);
      const deskList = await readLighterTradingMarketList(environment);
      const deskDetails = await Promise.all(
        [btc, pepe].map((row) => client.getMarketDetails(environment, { marketId: row.market_id, filter: "all" })),
      );
      expect(Date.now() - startedAt).toBeLessThan(60_000);
      expect(watchlist.failed).toEqual({ dex: [], lighter: [] });

      const lines: Record<string, unknown>[] = [];
      for (const [index, row] of [btc, pepe].entries()) {
        const quote = watchlist.quotes.get(`lighter:${environment}:${row.market_id}`);
        expect(quote, `${row.symbol} priced`).toBeDefined();
        if (quote === undefined) continue;
        const deskMark = deskDetails[index]?.order_book_details.find((d) => d.market_id === row.market_id)?.mark_price;
        const deskLast = deskList.markets.find((m) => m.marketId === row.market_id)?.statistics?.lastTradePrice;
        expect(quote.priceKind).toBe("mark");
        expect(quote.quoteAsset).toBe(QUOTE[environment]);
        expect(typeof deskMark).toBe("string");
        expect(gap(quote.price, deskMark ?? "0")).toBeLessThan(0.005);
        expect(typeof deskLast).toBe("number");
        expect(gap(quote.price, deskLast ?? 0)).toBeLessThan(0.02);
        lines.push({ symbol: row.symbol, marketId: row.market_id, watchlist: quote.price, deskMark, deskLast });
      }

      const spotQuote = watchlist.quotes.get(`lighter:${environment}:${spot.market_id}`);
      const spotDesk = deskList.markets.find((m) => m.marketId === spot.market_id)?.statistics?.lastTradePrice;
      expect(spotQuote?.priceKind).toBe("last_trade");
      expect(spotQuote?.quoteAsset).toBe(spot.symbol.split("/")[1]);
      expect(typeof spotDesk).toBe("number");
      expect(gap(spotQuote?.price ?? "0", spotDesk ?? 0)).toBeLessThan(0.005);
      lines.push({ symbol: spot.symbol, marketId: spot.market_id, watchlist: spotQuote?.price, deskLast: spotDesk });

      expect(lighterBundleUnit(environment, pepe.market_id, pepe.symbol)).toEqual({ size: 1000, base: "PEPE" });
      process.stdout.write(`${JSON.stringify({ event: "lighter.watchlist_prices.live", environment, at: new Date().toISOString(), markets: lines })}\n`);
    });
  }

  it("every verified bundle unit names an active perp with that id and symbol in its live catalogue", { timeout: 60_000 }, async () => {
    const catalogues = {
      core: await readLighterCatalogue("core"),
      rhc: await readLighterCatalogue("rhc"),
    };
    for (const entry of LIGHTER_BUNDLE_UNITS) {
      const row = catalogues[entry.environment].find((detail) => detail.market_id === entry.marketId);
      expect(row, `${entry.environment} ${entry.marketId}`).toBeDefined();
      expect(row?.symbol).toBe(entry.symbol);
      expect(row?.market_type).toBe("perp");
      expect(row?.status).toBe("active");
    }
    // And no other active market in either catalogue is a bundle the table misses.
    for (const environment of ["core", "rhc"] as const) {
      const bundled = catalogues[environment]
        .filter((row) => row.status === "active" && /^1000[A-Z]/.test(row.symbol))
        .map((row) => `${row.market_id}:${row.symbol}`)
        .sort();
      const known = LIGHTER_BUNDLE_UNITS.filter((entry) => entry.environment === environment)
        .map((entry) => `${entry.marketId}:${entry.symbol}`)
        .sort();
      expect(bundled).toEqual(known);
    }
  });
});
