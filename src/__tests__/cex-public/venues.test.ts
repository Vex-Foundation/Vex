import { describe, expect, it } from "vitest";
import {
  venueRows,
  venueUnavailable,
  type MarketVenue,
  type VenueAnswer,
} from "../../lib/market-overview/ticker.js";
import { CexPublicReader } from "../../tools/cex-public/read.js";
import { readVenues, type VenueReader } from "../../tools/cex-public/venues.js";

const NOW = 1_765_000_000_000;

function answering(venue: MarketVenue, at = NOW): VenueReader {
  return async () => venueRows(venue, [], at);
}

const ALL_OK: Record<MarketVenue, VenueReader> = {
  "binance-spot": answering("binance-spot"),
  "binance-usdm": answering("binance-usdm"),
  bybit: answering("bybit"),
  okx: answering("okx"),
  lighter: answering("lighter"),
  hyperliquid: answering("hyperliquid", NOW + 5),
};

describe("readVenues", () => {
  it("names every venue, in a fixed order, and stamps the latest answer", async () => {
    const snapshot = await readVenues({
      reader: new CexPublicReader({ now: () => NOW }),
      readers: ALL_OK,
    });

    expect(snapshot.answers.map((a) => a.venue)).toEqual([
      "binance-spot",
      "binance-usdm",
      "bybit",
      "okx",
      "lighter",
      "hyperliquid",
    ]);
    expect(snapshot.observedAt).toBe(NOW + 5);
  });

  it("reads the venues in parallel", async () => {
    const started: MarketVenue[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = (venue: MarketVenue): VenueReader => async () => {
      started.push(venue);
      await gate;
      return venueRows(venue, [], NOW);
    };

    const pending = readVenues({
      reader: new CexPublicReader({ now: () => NOW }),
      venues: ["bybit", "okx", "lighter"],
      readers: { bybit: slow("bybit"), okx: slow("okx"), lighter: slow("lighter") },
    });
    await Promise.resolve();
    expect(started).toEqual(["bybit", "okx", "lighter"]);
    release();
    expect((await pending).answers).toHaveLength(3);
  });

  it("keeps a venue that failed in the answer, with its reason", async () => {
    const snapshot = await readVenues({
      reader: new CexPublicReader({ now: () => NOW }),
      readers: {
        ...ALL_OK,
        bybit: async () => venueUnavailable("bybit", "geo_blocked", "HTTP 403", NOW),
      },
    });

    expect(snapshot.answers.find((a) => a.venue === "bybit")).toEqual({
      venue: "bybit",
      status: "unavailable",
      reason: "geo_blocked",
      detail: "HTTP 403",
      observedAt: NOW,
    });
    expect(snapshot.answers.filter((a) => a.status === "ok")).toHaveLength(5);
  });

  it("answers for a venue whose reader threw, instead of dropping it", async () => {
    const snapshot = await readVenues({
      reader: new CexPublicReader({ now: () => NOW }),
      readers: {
        ...ALL_OK,
        okx: async () => {
          throw new Error("boom");
        },
      },
    });

    expect(snapshot.answers.find((a) => a.venue === "okx")).toEqual({
      venue: "okx",
      status: "unavailable",
      reason: "invalid",
      detail: "the read failed unexpectedly",
      observedAt: NOW,
    });
    expect(snapshot.answers).toHaveLength(6);
  });

  it("does not let one venue answer in another's place", async () => {
    const impostor: VenueReader = async (): Promise<VenueAnswer> => venueRows("okx", [], NOW);
    const snapshot = await readVenues({
      reader: new CexPublicReader({ now: () => NOW }),
      venues: ["bybit"],
      readers: { bybit: impostor },
    });

    expect(snapshot.answers).toEqual([
      {
        venue: "bybit",
        status: "unavailable",
        reason: "invalid",
        detail: "the read answered for another venue",
        observedAt: NOW,
      },
    ]);
  });

  it("reads only the venues asked for", async () => {
    const snapshot = await readVenues({
      reader: new CexPublicReader({ now: () => NOW }),
      venues: ["lighter", "binance-spot"],
      readers: ALL_OK,
    });

    expect(snapshot.answers.map((a) => a.venue)).toEqual(["binance-spot", "lighter"]);
  });
});
