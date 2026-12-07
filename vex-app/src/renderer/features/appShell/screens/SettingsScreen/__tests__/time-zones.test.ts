import { describe, expect, it } from "vitest";

import { deviceTimeZone, listTimeZones, searchTimeZones, timeZoneLabel } from "../time-zones.js";

describe("listTimeZones", () => {
  it("lists every zone Intl knows, UTC first, sorted and unique", () => {
    const zones = listTimeZones(() => ["Europe/Warsaw", "Africa/Lagos", "UTC", "Africa/Lagos"]);
    expect(zones).toEqual(["UTC", "Africa/Lagos", "Europe/Warsaw"]);
  });

  it("falls back to UTC only when Intl cannot list zones", () => {
    expect(listTimeZones(null)).toEqual(["UTC"]);
    expect(
      listTimeZones(() => {
        throw new RangeError("unsupported");
      }),
    ).toEqual(["UTC"]);
  });

  it("reads this runtime's real list", () => {
    const zones = listTimeZones();
    expect(zones[0]).toBe("UTC");
    expect(zones).toContain("Africa/Lagos");
    expect(zones.length).toBeGreaterThan(100);
  });
});

describe("searchTimeZones", () => {
  const ZONES = ["UTC", "Africa/Lagos", "America/Los_Angeles", "America/New_York", "Europe/Warsaw"];

  it("puts a city that starts with the query first", () => {
    // "Warsaw" starts with "w"; "New_York" only contains it.
    expect(searchTimeZones(ZONES, "w")).toEqual(["Europe/Warsaw", "America/New_York"]);
    expect(searchTimeZones(ZONES, "war")).toEqual(["Europe/Warsaw"]);
    expect(searchTimeZones(ZONES, "lag")[0]).toBe("Africa/Lagos");
  });

  it("ignores case, spaces and underscores", () => {
    expect(searchTimeZones(ZONES, "new york")).toEqual(["America/New_York"]);
    expect(searchTimeZones(ZONES, "NEW_YORK")).toEqual(["America/New_York"]);
    expect(searchTimeZones(ZONES, "america")).toEqual(["America/Los_Angeles", "America/New_York"]);
  });

  it("returns nothing for an empty query and caps the list", () => {
    expect(searchTimeZones(ZONES, "  ")).toEqual([]);
    expect(searchTimeZones(ZONES, "a", 2)).toHaveLength(2);
  });
});

describe("labels and the device zone", () => {
  it("reads underscores as spaces", () => {
    expect(timeZoneLabel("America/New_York")).toBe("America/New York");
  });

  it("names a device zone", () => {
    expect(deviceTimeZone().length).toBeGreaterThan(0);
  });
});
