import { describe, expect, it } from "vitest";

import { LIGHTER_BUNDLE_UNITS, lighterBundleUnit } from "@vex-agent/alerts/lighter-units.js";

describe("lighterBundleUnit", () => {
  it("names the unit of each verified bundled market", () => {
    expect(lighterBundleUnit("core", 4, "1000PEPE")).toEqual({ size: 1000, base: "PEPE" });
    expect(lighterBundleUnit("core", 17, "1000SHIB")).toEqual({ size: 1000, base: "SHIB" });
    expect(lighterBundleUnit("core", 18, "1000BONK")).toEqual({ size: 1000, base: "BONK" });
    expect(lighterBundleUnit("core", 19, "1000FLOKI")).toEqual({ size: 1000, base: "FLOKI" });
    expect(lighterBundleUnit("core", 172, "1000NOT")).toEqual({ size: 1000, base: "NOT" });
    expect(lighterBundleUnit("rhc", 4120, "1000PEPE")).toEqual({ size: 1000, base: "PEPE" });
  });

  it("accepts the stored market id text", () => {
    expect(lighterBundleUnit("rhc", "4120", "1000PEPE")).toEqual({ size: 1000, base: "PEPE" });
    expect(lighterBundleUnit("core", "04", "1000PEPE")).toBeNull();
    expect(lighterBundleUnit("core", "4.0", "1000PEPE")).toBeNull();
  });

  it("gives no unit when the id and the symbol do not both match", () => {
    // Right symbol, wrong id (a reused or other-environment id).
    expect(lighterBundleUnit("core", 4120, "1000PEPE")).toBeNull();
    expect(lighterBundleUnit("rhc", 4, "1000PEPE")).toBeNull();
    // Right id, wrong symbol (a market id reused for another market).
    expect(lighterBundleUnit("core", 4, "PEPE")).toBeNull();
    expect(lighterBundleUnit("core", 4, "1000pepe")).toBeNull();
    // A symbol that only looks bundled.
    expect(lighterBundleUnit("core", 81, "1000TOSHI")).toBeNull();
    expect(lighterBundleUnit("rhc", 1, "BTC")).toBeNull();
  });

  it("gives no unit outside core and rhc", () => {
    expect(lighterBundleUnit("base", 4, "1000PEPE")).toBeNull();
  });

  it("keeps one entry per environment and market id", () => {
    const keys = LIGHTER_BUNDLE_UNITS.map((entry) => `${entry.environment}:${entry.marketId}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const entry of LIGHTER_BUNDLE_UNITS) {
      expect(entry.symbol).toBe(`${entry.size}${entry.base}`);
    }
  });
});
