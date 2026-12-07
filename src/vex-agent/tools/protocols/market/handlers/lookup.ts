import { lookupResultSchema, type LookupResultView } from "../../../../../lib/market-overview/result-schema.js";
import { getDexScreenerTransport } from "../../../../../tools/dexscreener/transport.js";
import {
  DEFAULT_POOL_LIQUIDITY_FLOOR_USD,
  lookupMarkets,
  searchPoolsWithDexScreener,
  type LookupDeps,
} from "../../../../market-overview/lookup.js";
import { fail, num, ok, str } from "../../handler-helpers.js";
import { readMarketVenues } from "../movers.js";

const QUERY_MAX_CHARS = 128;

export function defaultLookupDeps(signal?: AbortSignal): LookupDeps {
  return {
    readVenues: () => readMarketVenues(),
    searchPools: (query) => searchPoolsWithDexScreener(query, getDexScreenerTransport(), signal),
  };
}

export async function marketLookupHandler(p: Record<string, unknown>, deps: LookupDeps = defaultLookupDeps()) {
  const query = str(p, "query").trim();
  if (query.length === 0) return fail(`"query" is required: a ticker, a token name, or a token address.`);
  if (query.length > QUERY_MAX_CHARS) return fail(`"query" must be at most ${QUERY_MAX_CHARS} characters.`);
  const minLiquidityUsd = num(p, "minLiquidityUsd") ?? DEFAULT_POOL_LIQUIDITY_FLOOR_USD;
  if (!Number.isFinite(minLiquidityUsd) || minLiquidityUsd < 0) {
    return fail(`"minLiquidityUsd" must be a number of 0 or more.`);
  }

  const result: LookupResultView = lookupResultSchema.parse(
    await lookupMarkets(query, deps, { minPoolLiquidityUsd: minLiquidityUsd }),
  );

  const down = result.venues.filter((v) => v.status === "unavailable");
  const notes: string[] = [];
  if (down.length > 0) {
    notes.push(
      `Not checked because the exchange did not answer from this machine: ${down.map((v) => `${v.venue} (${v.reason ?? "unavailable"})`).join(", ")}. Do not say the coin is not listed there.`,
    );
  }
  if (result.pools.status === "unavailable") {
    notes.push("The DEX pool search did not answer, so on-chain pools are not included.");
  }
  if (result.sameSymbolTokens.length > 0) {
    notes.push(
      "Other tokens use the same symbol; they are listed in `sameSymbolTokens` and NOT merged into these markets. Name the one you mean by address before trading.",
    );
  }
  return ok({
    ...result,
    ...(notes.length === 0 ? {} : { notes }),
  });
}
