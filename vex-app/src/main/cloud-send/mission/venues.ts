/**
 * Where a mission can go on in VEX Cloud, from what its runs really used.
 *
 * A suggestion for the form there and a sentence for the dialog here. Token
 * swaps are named by their chain, not by the router that found the price.
 * What is not known is left out of both lists: it neither counts as
 * supported nor stops the user.
 */

import type { MissionHandoverFacts } from "@vex-agent/db/repos/mission-handover-facts.js";

const SWAP_CHAINS: Readonly<Record<string, string>> = {
  1: "ethereum", ethereum: "ethereum", eth: "ethereum", mainnet: "ethereum",
  8453: "base", base: "base",
  42161: "arbitrum", arbitrum: "arbitrum", "arbitrum-one": "arbitrum",
  10: "optimism", optimism: "optimism",
  137: "polygon", polygon: "polygon", matic: "polygon",
  56: "bsc", bsc: "bsc", bnb: "bsc",
  4663: "robinhood", robinhood: "robinhood", "robinhood-chain": "robinhood",
};
const SOLANA_VENUES = ["raydium-amm", "raydium-clmm", "raydium-cpmm", "orca-whirlpool"];

const RHC = "Lighter on Robinhood Chain";
const OTHER_CHAIN = "Swaps on other chains";

/** Tools with no match there, by the start of their name; also how a contract names them. */
const UNSUPPORTED: readonly (readonly [RegExp, string])[] = [
  [/^pendle\b/, "Pendle"],
  [/^morpho\b/, "Morpho"],
  [/^solana\.lend\b|^jupiter[ -]lend\b/, "Lending on Solana"],
  [/^solana\.predict\b|^jupiter[ -]predict/, "Prediction markets"],
  [/^(khalani|relay)\b/, "Bridges"],
  [/^(pools|launchpads)\b/, "Token launches"],
  [/^virtuals\b/, "Virtuals"],
];
const unsupported = (name: string): string | null => UNSUPPORTED.find(([start]) => start.test(name))?.[1] ?? null;

export interface Venues {
  /** Cloud venue ids, for its form. */
  readonly ids: readonly string[];
  readonly goesOn: readonly string[];
  readonly cannotGoOn: readonly string[];
  /** Everything it used has no match there. */
  readonly impossible: boolean;
}

type Used = Pick<MissionHandoverFacts, "used" | "usedLighter">;

export function venuesOf(facts: Used & { readonly mission: { readonly allowedProtocols: readonly string[] } }): Venues {
  const ids = new Set<string>();
  const goesOn = new Set<string>();
  const cannot = new Set<string>();
  let unknown = false;

  for (const { environment, spot } of facts.usedLighter) {
    if (environment === "rhc") cannot.add(RHC);
    else {
      ids.add(spot ? "lighter-spot" : "lighter");
      goesOn.add(spot ? "Lighter spot" : "Lighter");
    }
  }
  for (const { toolId, chainId, chain, environment } of facts.used) {
    const none = unsupported(toolId);
    if (none !== null) cannot.add(none);
    else if (/^(uniswap|kyberswap)\.swap\./.test(toolId)) {
      const place = chainId ?? chain;
      if (place === null) unknown = true;
      else if (Object.hasOwn(SWAP_CHAINS, place)) {
        ids.add("uniswap-v3");
        goesOn.add("Token swaps, on Uniswap");
      } else cannot.add(OTHER_CHAIN);
    } else if (/^solana\.swap\./.test(toolId)) {
      for (const id of SOLANA_VENUES) ids.add(id);
      goesOn.add("Solana token swaps, on Raydium and Orca");
    } else if (toolId.startsWith("lighter.")) {
      // The order itself says where; a call that names no place says nothing.
      if (environment === "rhc") cannot.add(RHC);
      else if (environment === "core") {
        if (![...ids].some((id) => id.startsWith("lighter"))) {
          ids.add("lighter");
          goesOn.add("Lighter");
        }
      } else if (facts.usedLighter.length === 0) unknown = true;
    } else unknown = true;
  }

  const nothingUsed = facts.used.length === 0 && facts.usedLighter.length === 0;
  const allowed = facts.mission.allowedProtocols.map((name) => unsupported(name.trim().toLowerCase()));
  const onlyUnsupported = nothingUsed
    ? allowed.length > 0 && allowed.every((name) => name !== null)
    : ids.size === 0 && cannot.size > 0 && !unknown;
  for (const name of allowed) if (name !== null) cannot.add(name);
  return { ids: [...ids], goesOn: [...goesOn], cannotGoOn: [...cannot], impossible: onlyUnsupported };
}
