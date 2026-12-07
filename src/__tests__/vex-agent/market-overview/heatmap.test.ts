import { describe, expect, it } from "vitest";
import {
  breadthOf,
  buildHeatmap,
  clampCells,
} from "../../../vex-agent/market-overview/heatmap.js";
import { row } from "./_rows.js";

describe("buildHeatmap", () => {
  it("keeps the most traded pairs, deepest first, and weights them by volume", () => {
    const map = buildHeatmap(
      [
        row({ symbol: "SMALL", quoteVolume24h: 2_000_000, changePct24h: 10 }),
        row({ symbol: "BIG", quoteVolume24h: 6_000_000, changePct24h: -2 }),
        row({ symbol: "MID", quoteVolume24h: 2_000_000, changePct24h: 1 }),
        row({ symbol: "THIN", quoteVolume24h: 100, changePct24h: 99 }),
      ],
      { cells: 3 },
    );

    expect(map.cells.map((c) => [c.row.symbol, c.weight])).toEqual([
      ["BIG", 0.6],
      ["MID", 0.2],
      ["SMALL", 0.2],
    ]);
  });

  it("shows 30 cells by default and never more than 100", () => {
    const many = Array.from({ length: 150 }, (_, i) =>
      row({ symbol: `S${i}`, quoteVolume24h: 1_000_000 + i }),
    );
    expect(buildHeatmap(many).cells).toHaveLength(30);
    expect(buildHeatmap(many, { cells: 500 }).cells).toHaveLength(100);
    expect(buildHeatmap(many).cells[0]?.row.symbol).toBe("S149");
  });

  it("leaves stocks out unless asked, like the movers", () => {
    const rows = [row({ symbol: "NVDA", assetClass: "stock" }), row({ symbol: "BTC" })];
    expect(buildHeatmap(rows).cells.map((c) => c.row.symbol)).toEqual(["BTC"]);
    expect(buildHeatmap(rows, { includeStocks: true }).cells).toHaveLength(2);
  });

  it("counts breadth over the cells shown", () => {
    const map = buildHeatmap(
      [
        row({ symbol: "A", changePct24h: 3, quoteVolume24h: 9_000_000 }),
        row({ symbol: "B", changePct24h: -1, quoteVolume24h: 8_000_000 }),
        row({ symbol: "C", changePct24h: 50, quoteVolume24h: 1_000_000 }),
      ],
      { cells: 2 },
    );
    expect(map.breadth).toMatchObject({ up: 1, down: 1, flat: 0 });
  });

  it("answers an empty map with no weighted change", () => {
    expect(buildHeatmap([])).toEqual({
      cells: [],
      breadth: { up: 0, down: 0, flat: 0, volumeWeightedChangePct: null, totalQuoteVolume24h: 0 },
    });
  });
});

describe("breadthOf", () => {
  it.each([
    [0.01, "up"],
    [0.0099, "flat"],
    [0, "flat"],
    [-0.0099, "flat"],
    [-0.01, "down"],
  ] as const)("counts a change of %s as %s", (change, bucket) => {
    const b = breadthOf([row({ symbol: "A", changePct24h: change })]);
    expect(b[bucket]).toBe(1);
  });

  it("weights the change by quote volume", () => {
    const b = breadthOf([
      row({ symbol: "A", changePct24h: 10, quoteVolume24h: 1_000_000 }),
      row({ symbol: "B", changePct24h: -2, quoteVolume24h: 9_000_000 }),
    ]);
    expect(b.volumeWeightedChangePct).toBeCloseTo((10 * 1 - 2 * 9) / 10, 12);
    expect(b.totalQuoteVolume24h).toBe(10_000_000);
  });
});

describe("clampCells", () => {
  it.each([
    [undefined, 30],
    [0, 1],
    [42.7, 42],
    [101, 100],
    [Number.POSITIVE_INFINITY, 30],
  ])("clamps %s to %i", (input, expected) => {
    expect(clampCells(input)).toBe(expected);
  });
});
