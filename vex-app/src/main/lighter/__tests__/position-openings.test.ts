import { describe, expect, it, vi } from "vitest";

vi.mock("../../logger/index.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../database/db-config.js", () => ({ buildPoolConfig: async () => null }));

const {
  openedAtFromFills,
  readLighterPositionOpenings,
} = await import("../../database/lighter-position-openings-db.js");
type Fill = Parameters<typeof openedAtFromFills>[1][number];

const at = (iso: string) => new Date(iso);
const OPEN = "2026-12-09T07:42:00.000Z";

/** Newest first, as the ledger query orders them. */
function fill(side: "buy" | "sell", baseSize: string, positionSizeBefore: string | null, iso: string): Fill {
  return { side, baseSize, positionSizeBefore, tradedAt: at(iso) };
}

describe("openedAtFromFills", () => {
  it("finds the fill that opened a long the ledger accounts for in whole", () => {
    const fills = [
      fill("sell", "0.5", "2", "2026-12-09T12:00:00.000Z"),
      fill("buy", "1", "1", "2026-12-09T09:00:00.000Z"),
      fill("buy", "1", "0", OPEN),
    ];
    expect(openedAtFromFills({ marketId: 1, side: "long", size: "1.5" }, fills)).toBe(OPEN);
  });

  it("finds a short opened by flipping a long across zero", () => {
    const fills = [
      fill("sell", "3", "1", OPEN),
      fill("buy", "1", "0", "2026-12-08T07:00:00.000Z"),
    ];
    expect(openedAtFromFills({ marketId: 1, side: "short", size: "2" }, fills)).toBe(OPEN);
  });

  it("says nothing when a fill Desktop did not see moved the position", () => {
    // Lighter holds 2.5; the ledger's newest fill left 2.
    const fills = [
      fill("buy", "1", "1", "2026-12-09T09:00:00.000Z"),
      fill("buy", "1", "0", OPEN),
    ];
    expect(openedAtFromFills({ marketId: 1, side: "long", size: "2.5" }, fills)).toBeNull();
  });

  it("says nothing across a gap in the middle of the chain", () => {
    const fills = [
      fill("buy", "1", "1.2", "2026-12-09T09:00:00.000Z"),
      fill("buy", "1", "0", OPEN),
    ];
    expect(openedAtFromFills({ marketId: 1, side: "long", size: "2.2" }, fills)).toBeNull();
  });

  it("says nothing while a fill's size before is not known yet", () => {
    expect(openedAtFromFills({ marketId: 1, side: "long", size: "1" }, [fill("buy", "1", null, OPEN)])).toBeNull();
  });

  it("says nothing when the walk ends before the opening fill", () => {
    expect(openedAtFromFills({ marketId: 1, side: "long", size: "2" }, [fill("buy", "1", "1", OPEN)])).toBeNull();
    expect(openedAtFromFills({ marketId: 1, side: "long", size: "1" }, [])).toBeNull();
  });

  it("compares sizes exactly, past float precision", () => {
    const fills = [
      fill("buy", "0.00000001", "9007199254740993", "2026-12-09T09:00:00.000Z"),
      fill("buy", "9007199254740993", "0", OPEN),
    ];
    expect(openedAtFromFills({ marketId: 1, side: "long", size: "9007199254740993.00000001" }, fills)).toBe(OPEN);
    expect(openedAtFromFills({ marketId: 1, side: "long", size: "9007199254740993" }, fills)).toBeNull();
  });
});

describe("readLighterPositionOpenings", () => {
  it("answers an empty map, without a query, when the database is not configured", async () => {
    const result = await readLighterPositionOpenings({
      environment: "core",
      accountIndex: 42,
      positions: [{ marketId: 1, side: "long", size: "1" }],
    });
    expect(result.size).toBe(0);
  });
});
