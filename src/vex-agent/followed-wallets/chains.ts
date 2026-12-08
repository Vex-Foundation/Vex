/**
 * Which chains a wallet may be followed on, and where each one's activity is
 * read from.
 *
 * A followed address is sent to exactly one host: the one that serves its
 * chain. Solana goes to the Solana RPC the app already reads from
 * (`resolveSolanaRpcUrl("read")`); an EVM chain goes to its Blockscout host
 * through the Electron transport. A chain with no keyless source is not
 * offered, and {@link listFollowableChains} says why.
 *
 * The EVM chains are the ones whose built-in host passed the live probe
 * (`pnpm --dir vex-app probe:blockscout-tx`, BLOCKSCOUT.md), plus any chain the
 * user gave a Blockscout URL of their own: that URL is the user's choice of
 * host for that chain, and it wins over the built-in one.
 */

import { getUserBlockscoutOverrideForChain } from "@config/chain-blockscout-overrides.js";
import { getKyberChains } from "@tools/kyberswap/chains.js";
import { ARC_CHAIN_ID, PUBLIC_BLOCKSCOUT_ORIGINS, ROBINHOOD_CHAIN_ID } from "@tools/blockscout/operation.js";
import { SOLANA_CHAIN_SLUG, type TokenPriceChainFamily } from "../engine/wake/watch/token-price/chain-domain.js";

export type FollowedWalletSource = "solana_rpc" | "blockscout";

export interface FollowableChain {
  /** The canonical slug stored on the row. */
  readonly chain: string;
  /** The EVM chain id; `null` on Solana. */
  readonly chainId: number | null;
  readonly name: string;
  readonly family: TokenPriceChainFamily;
  readonly source: FollowedWalletSource;
}

export type UnavailableChainReason = "no_keyless_source" | "override_invalid";

export interface UnavailableChain {
  readonly chain: string;
  readonly chainId: number;
  readonly name: string;
  readonly reason: UnavailableChainReason;
  readonly message: string;
}

export interface FollowableChains {
  readonly available: readonly FollowableChain[];
  readonly unavailable: readonly UnavailableChain[];
}

/** EVM chains whose built-in Blockscout host passed the address-transactions probe. */
const BLOCKSCOUT_CHAIN_IDS: ReadonlySet<number> = new Set([
  ROBINHOOD_CHAIN_ID,
  ARC_CHAIN_ID,
  ...Object.keys(PUBLIC_BLOCKSCOUT_ORIGINS).map(Number),
]);

const OVERRIDE_HINT = "A Blockscout URL for it in Settings > API keys > Chain endpoints makes it followable.";

/** Whether the user set a Blockscout URL for this chain; `invalid` when the stored one is refused. */
function overrideState(chainId: number): "none" | "set" | "invalid" {
  try {
    return getUserBlockscoutOverrideForChain(chainId) === undefined ? "none" : "set";
  } catch {
    return "invalid";
  }
}

const SOLANA_CHAIN: FollowableChain = {
  chain: SOLANA_CHAIN_SLUG,
  chainId: null,
  name: "Solana",
  family: "solana",
  source: "solana_rpc",
};

/** Every chain Vex knows, split into the ones a wallet can be followed on and the rest, with a reason. */
export function listFollowableChains(): FollowableChains {
  const available: FollowableChain[] = [SOLANA_CHAIN];
  const unavailable: UnavailableChain[] = [];
  for (const entry of getKyberChains()) {
    const override = overrideState(entry.chainId);
    if (override === "invalid") {
      unavailable.push({
        chain: entry.slug,
        chainId: entry.chainId,
        name: entry.name,
        reason: "override_invalid",
        message: `The Blockscout URL set for ${entry.name} is not valid. Fix it in Settings > API keys > Chain endpoints.`,
      });
    } else if (override === "set" || BLOCKSCOUT_CHAIN_IDS.has(entry.chainId)) {
      available.push({ chain: entry.slug, chainId: entry.chainId, name: entry.name, family: "evm", source: "blockscout" });
    } else {
      unavailable.push({
        chain: entry.slug,
        chainId: entry.chainId,
        name: entry.name,
        reason: "no_keyless_source",
        message: `Vex has no free transaction source for ${entry.name}. ${OVERRIDE_HINT}`,
      });
    }
  }
  return { available, unavailable };
}

/** The followable chain for a canonical slug, or `null` when it is not offered. */
export function followableChain(slug: string): FollowableChain | null {
  return listFollowableChains().available.find((c) => c.chain === slug) ?? null;
}

/** Why a known chain is not offered, or `null` when it is offered or unknown. */
export function unavailableChain(slug: string): UnavailableChain | null {
  return listFollowableChains().unavailable.find((c) => c.chain === slug) ?? null;
}
