/**
 * Lighter Core's whole catalogue (`orderBookDetails?filter=all`) failed
 * validation on 2026-12-07: every SPOT detail carries `open_interest` as a
 * decimal string (`"0.000000"`) where a perpetual carries a number. The
 * capture is the real response, shared with the market overview's Lighter
 * source.
 */

import { describe, expect, it } from "vitest";
import { validateLighterMarketDetails } from "@tools/lighter/validation.js";
import { loadVenueFixture } from "../cex-public/_fixtures.js";

const CAPTURE = loadVenueFixture("lighter-order-book-details-core-2026-12-07");

describe("Lighter market details with spot rows", () => {
  it("accepts the captured Core catalogue and reads a spot open interest as a number", () => {
    const parsed = validateLighterMarketDetails(JSON.parse(CAPTURE.body));

    expect(parsed.order_book_details).toHaveLength(254);
    expect(parsed.spot_order_book_details).toHaveLength(12);
    for (const spot of parsed.spot_order_book_details) {
      expect(typeof spot.open_interest).toBe("number");
    }
  });

  it("still refuses an open interest that is not a decimal", () => {
    const body = JSON.parse(CAPTURE.body) as { spot_order_book_details: Array<Record<string, unknown>> };
    const first = body.spot_order_book_details[0];
    if (first === undefined) throw new Error("capture has no spot rows");
    first.open_interest = "lots";

    expect(() => validateLighterMarketDetails(body)).toThrow(/open_interest/);
  });
});
