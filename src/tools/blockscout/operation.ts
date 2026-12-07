import { getUserBlockscoutOverrideForChain } from "../../config/chain-blockscout-overrides.js";
import { BlockscoutErrorCodes, blockscoutError } from "./errors.js";

export const ROBINHOOD_CHAIN_ID = 4663;
export const ROBINHOOD_BLOCKSCOUT_HOST = "robinhoodchain.blockscout.com";
export const ROBINHOOD_BLOCKSCOUT_ORIGIN =
  `https://${ROBINHOOD_BLOCKSCOUT_HOST}`;

/**
 * Arc's official explorer (docs.arc.io) is Blockscout, confirmed by
 * Blockscout's own announcement ("Blockscout is proud to support Arc from day
 * one with a fully operational... block explorer") and by `explorer.arc.io`'s
 * own page title ("Arc Mainnet blockchain explorer - View Arc Mainnet stats |
 * Blockscout"), Blockscout's standard SEO template. It sits behind the SAME
 * Cloudflare Managed Challenge Robinhood's instance does (measured: identical
 * `cf-mitigated: challenge` response to a bare request) — not independently
 * live-probed end-to-end through the app the way Robinhood's endpoint index in
 * BLOCKSCOUT.md was, so its exact `/api/v2` response shape is inherited by
 * extension (same Blockscout software) rather than separately measured.
 */
export const ARC_CHAIN_ID = 5042;
export const ARC_BLOCKSCOUT_HOST = "explorer.arc.io";
export const ARC_BLOCKSCOUT_ORIGIN = `https://${ARC_BLOCKSCOUT_HOST}`;

/**
 * Public Blockscout hosts for the big EVM chains, each measured on 2026-12-07
 * to answer the app's address-transactions request with real transactions
 * (BLOCKSCOUT.md, "Address transactions on public hosts"). They serve followed
 * wallets' activity only: the balance read stays limited to chains with
 * `hasBlockscoutIndexer`. Optimism's is its own explorer, because
 * `optimism.blockscout.com` redirects there and the transport refuses redirects.
 */
export const PUBLIC_BLOCKSCOUT_ORIGINS: Readonly<Record<number, string>> = {
  1: "https://eth.blockscout.com",
  8453: "https://base.blockscout.com",
  42161: "https://arbitrum.blockscout.com",
  10: "https://explorer.optimism.io",
  137: "https://polygon.blockscout.com",
};

/** Built-in (non-override) Blockscout hosts, one per chain that has one. */
const BUILTIN_BLOCKSCOUT_ORIGINS: Readonly<Record<number, string>> = {
  [ROBINHOOD_CHAIN_ID]: ROBINHOOD_BLOCKSCOUT_ORIGIN,
  [ARC_CHAIN_ID]: ARC_BLOCKSCOUT_ORIGIN,
  ...PUBLIC_BLOCKSCOUT_ORIGINS,
};

export function getBlockscoutBaseUrlForChain(chainId: number): string {
  const override = getUserBlockscoutOverrideForChain(chainId);
  if (override !== undefined) return override;
  const builtin = BUILTIN_BLOCKSCOUT_ORIGINS[chainId];
  if (builtin !== undefined) return builtin;
  throw new Error("No Blockscout base URL is configured for this chain");
}

const EVM_ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;

/** Validate an address before it can enter the privileged Electron transport. */
export function validateBlockscoutAddress(address: string): string {
  if (!EVM_ADDRESS_PATTERN.test(address)) {
    throw blockscoutError(
      BlockscoutErrorCodes.ADDRESS_INVALID,
      "The Blockscout inventory address is not a valid EVM address",
      "Pass a 0x-prefixed 20-byte EVM address.",
    );
  }
  return address;
}

/**
 * Build the token-balances operation, for one of the chain ids
 * {@link getBlockscoutBaseUrlForChain} resolves a host for.
 *
 * There is intentionally no generic URL input and no query-string surface:
 * the chain id selects a host from the small built-in/override allow-list
 * above, never an arbitrary caller-supplied origin.
 */
export function buildBlockscoutTokenBalancesUrl(chainId: number, address: string): URL {
  const validated = validateBlockscoutAddress(address);
  return new URL(
    `api/v2/addresses/${validated}/token-balances`,
    `${getBlockscoutBaseUrlForChain(chainId)}/`,
  );
}

/** The most bytes one address-transactions page may be: about 4x the measured 270 KB page. */
export const BLOCKSCOUT_ADDRESS_TRANSACTIONS_MAX_BYTES = 1024 * 1024;

/**
 * Build the address-transactions operation (BLOCKSCOUT.md §6): the newest
 * page, never a cursor, filter or other query. Same host rules as
 * {@link buildBlockscoutTokenBalancesUrl}: a chain id and an address, never a
 * URL.
 */
export function buildBlockscoutAddressTransactionsUrl(chainId: number, address: string): URL {
  const validated = validateBlockscoutAddress(address);
  return new URL(
    `api/v2/addresses/${validated}/transactions`,
    `${getBlockscoutBaseUrlForChain(chainId)}/`,
  );
}

/**
 * Verify that Chromium did not move the request to any other URL. One check
 * for every operation: the final URL must be the requested one exactly, with
 * no query, fragment or credentials.
 */
export function isExactBlockscoutOperationUrl(
  finalUrl: string,
  requestedUrl: URL,
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(finalUrl);
  } catch {
    return false;
  }
  return (
    parsed.protocol === requestedUrl.protocol &&
    parsed.host === requestedUrl.host &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.pathname === requestedUrl.pathname &&
    parsed.search === "" &&
    parsed.hash === ""
  );
}
