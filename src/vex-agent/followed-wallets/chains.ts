/**
 * Which chains a wallet may be followed on, and where each one's activity is
 * read from.
 *
 * A followed address is sent to exactly one host: the one that serves its
 * chain. Solana goes to the Solana RPC the app already reads from
 * (`resolveSolanaRpcUrl("read")`); an EVM chain goes to its Blockscout host
 * through the Electron transport. A chain with no keyless source is not
 * offered, and {@link listFollowableChains} says why.
 */

import { getKyberChains } from "@tools/kyberswap/chains.js";
import { ROBINHOOD_CHAIN_ID } from "@tools/blockscout/operation.js";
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

export type UnavailableChainReason = "no_keyless_source";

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

/** EVM chains whose built-in Blockscout host serves address transactions. */
const BLOCKSCOUT_CHAIN_IDS: ReadonlySet<number> = new Set([ROBINHOOD_CHAIN_ID]);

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
    if (BLOCKSCOUT_CHAIN_IDS.has(entry.chainId)) {
      available.push({ chain: entry.slug, chainId: entry.chainId, name: entry.name, family: "evm", source: "blockscout" });
    } else {
      unavailable.push({
        chain: entry.slug,
        chainId: entry.chainId,
        name: entry.name,
        reason: "no_keyless_source",
        message: `Vex has no free transaction source for ${entry.name} yet.`,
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
