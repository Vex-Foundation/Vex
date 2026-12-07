/**
 * Verified bundle units for Lighter markets that trade a bundle of the base
 * asset: on `1000PEPE` one unit is 1,000 PEPE, so its price is the price of
 * 1,000 PEPE. A watchlist row and an alert on such a market are set and shown
 * in the market's own units, and the unit is stated ("per 1,000 PEPE").
 *
 * VERIFIED, NOT INFERRED. A unit applied to the wrong market would make every
 * level read 1000 times off, so a market gets a unit only when its
 * environment, its market id AND its symbol all match an entry here. A
 * symbol that merely starts with "1000", a reused market id, or the same
 * symbol in the other environment gets none. Core and RHC are separate
 * catalogues with separate ids.
 *
 * Read from both live catalogues (`orderBookDetails?filter=all`) on
 * 2026-12-07: Core lists 1000PEPE (4), 1000SHIB (17), 1000BONK (18),
 * 1000FLOKI (19) and 1000NOT (172); RHC lists 1000PEPE (4120) only. The live
 * test `vex-app/src/main/lighter/__tests__/watchlist-prices-live.test.ts`
 * checks every entry against both catalogues again.
 *
 * Nothing is stored: the unit is worked out when a row is read.
 */

export interface LighterBundleUnitEntry {
  readonly environment: "core" | "rhc";
  readonly marketId: number;
  readonly symbol: string;
  /** How many base units one market unit holds. */
  readonly size: number;
  /** The base asset the bundle is made of. */
  readonly base: string;
}

export const LIGHTER_BUNDLE_UNITS: readonly LighterBundleUnitEntry[] = [
  { environment: "core", marketId: 4, symbol: "1000PEPE", size: 1000, base: "PEPE" },
  { environment: "core", marketId: 17, symbol: "1000SHIB", size: 1000, base: "SHIB" },
  { environment: "core", marketId: 18, symbol: "1000BONK", size: 1000, base: "BONK" },
  { environment: "core", marketId: 19, symbol: "1000FLOKI", size: 1000, base: "FLOKI" },
  { environment: "core", marketId: 172, symbol: "1000NOT", size: 1000, base: "NOT" },
  { environment: "rhc", marketId: 4120, symbol: "1000PEPE", size: 1000, base: "PEPE" },
];

export interface LighterBundleUnit {
  readonly size: number;
  readonly base: string;
}

/**
 * The bundle unit of one market, or `null` when it trades single units. The
 * market id may be the stored decimal text (`address`) or a number; the
 * symbol must match exactly, as the catalogue spells it.
 */
export function lighterBundleUnit(
  environment: string,
  marketId: number | string,
  symbol: string,
): LighterBundleUnit | null {
  const id = typeof marketId === "number" ? marketId : /^(0|[1-9]\d{0,4})$/.test(marketId) ? Number(marketId) : Number.NaN;
  if (!Number.isSafeInteger(id)) return null;
  const entry = LIGHTER_BUNDLE_UNITS.find(
    (candidate) => candidate.environment === environment && candidate.marketId === id && candidate.symbol === symbol,
  );
  return entry === undefined ? null : { size: entry.size, base: entry.base };
}
