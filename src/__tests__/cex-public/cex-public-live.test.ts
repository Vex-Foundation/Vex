/**
 * Every venue read live, against the real public endpoints.
 *
 * Gated: runs only with `VEX_CEX_PUBLIC_LIVE=1` (`pnpm test:cex-public:live`).
 * Each venue must answer with rows that pass the row schema, or the test
 * fails. A machine where a venue is refused (a geo-block, a firewall) names
 * it in `VEX_CEX_PUBLIC_EXPECT_UNAVAILABLE` (comma separated venue ids); that
 * venue must then answer `unavailable` with a reason, never throw and never
 * go missing. The counts and reasons are printed for `CexPublic.md`.
 */

import { describe, expect, it } from "vitest";
import {
  MARKET_VENUES,
  tickerRowSchema,
  venueAnswerSchema,
  type MarketVenue,
} from "../../lib/market-overview/ticker.js";
import { CexPublicReader } from "../../tools/cex-public/read.js";
import { readVenues } from "../../tools/cex-public/venues.js";

const RUN_LIVE = process.env.VEX_CEX_PUBLIC_LIVE === "1";
const describeLive = RUN_LIVE ? describe : describe.skip;

const EXPECT_UNAVAILABLE = new Set(
  (process.env.VEX_CEX_PUBLIC_EXPECT_UNAVAILABLE ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v.length > 0),
);

/** A floor well under what each venue listed when this was written. */
const MIN_ROWS: Readonly<Record<MarketVenue, number>> = {
  "binance-spot": 300,
  "binance-usdm": 200,
  bybit: 300,
  okx: 300,
  lighter: 100,
  hyperliquid: 100,
};

describeLive("cex-public live", () => {
  it("reads every venue once, and a second read inside a minute costs nothing", async () => {
    const reader = new CexPublicReader();
    const started = Date.now();
    const first = await readVenues({ reader });
    const firstMs = Date.now() - started;

    expect(first.answers.map((a) => a.venue)).toEqual([...MARKET_VENUES]);
    for (const answer of first.answers) {
      expect(venueAnswerSchema.safeParse(answer).success).toBe(true);
      if (answer.status === "ok") {
        console.log(`[live] ${answer.venue}: ${answer.rows.length} rows (${answer.rows.filter((r) => r.kind === "spot").length} spot, ${answer.rows.filter((r) => r.kind === "perp").length} perp)`);
      } else {
        console.log(`[live] ${answer.venue}: unavailable, ${answer.reason}, ${answer.detail}`);
      }

      if (EXPECT_UNAVAILABLE.has(answer.venue)) {
        expect(answer.status, `${answer.venue} was expected to be unavailable here`).toBe("unavailable");
        continue;
      }
      expect(answer.status, `${answer.venue} answered ${JSON.stringify(answer).slice(0, 200)}`).toBe("ok");
      if (answer.status !== "ok") continue;
      expect(answer.rows.length).toBeGreaterThanOrEqual(MIN_ROWS[answer.venue]);
      for (const row of answer.rows) expect(tickerRowSchema.safeParse(row).success).toBe(true);
      expect(answer.rows.some((r) => r.base === "BTC" || r.base === "ETH")).toBe(true);
    }
    console.log(`[live] all venues in ${firstMs}ms`);

    const again = Date.now();
    const second = await readVenues({ reader });
    const secondMs = Date.now() - again;
    console.log(`[live] cached second read in ${secondMs}ms`);
    for (const [index, answer] of second.answers.entries()) {
      const before = first.answers[index];
      if (answer.status === "ok" && before?.status === "ok") {
        expect(answer.observedAt).toBe(before.observedAt);
      }
    }
  }, 120_000);
});
