/**
 * Read a Solana wallet's newest transaction signatures for followed wallets.
 *
 * The address goes to one host only: the Solana RPC the app already reads
 * from (`resolveSolanaRpcUrl("read")`: the user's own endpoint, or the public
 * mainnet-beta one). Before the first read on a URL, the endpoint must echo
 * mainnet-beta's genesis hash (`confirmSolanaMainnetGenesis`); a URL that does
 * not is never read from, and the wallet is marked unavailable (fail closed).
 * A confirmed URL is remembered for the life of the process.
 *
 * `getSignaturesForAddress` is asked for at most 50, newest first, and with
 * `until` set to the cursor, so the page holds only what is new since the
 * last read. Nothing here signs or sends anything.
 */

import {
  confirmSolanaMainnetGenesis,
  solanaRpcCall,
} from "../sync/solana-rpc-safety.js";
import { resolveSolanaRpcUrl } from "../../tools/solana-ecosystem/shared/solana-transaction/connection.js";

export const SOLANA_SIGNATURES_LIMIT = 50;

export interface SolanaSignature {
  readonly signature: string;
  /** The transaction failed on chain (`err` was set). */
  readonly failed: boolean;
  /** Unix seconds, or `null` when the node does not know it. */
  readonly blockTime: number | null;
}

export type SolanaSignaturesUnavailableReason = "genesis_mismatch" | "rpc_error" | "invalid_response";

export type SolanaSignaturesResult =
  | {
      readonly status: "ok";
      /** Newest first, all newer than `until` when one was given. */
      readonly items: readonly SolanaSignature[];
      /** The page is full: there may be more past it. */
      readonly hasMore: boolean;
    }
  | { readonly status: "unavailable"; readonly reason: SolanaSignaturesUnavailableReason };

export interface SolanaSignaturesDeps {
  readonly resolveRpcUrl: () => string;
  readonly confirmGenesis: (rpcUrl: string) => Promise<boolean>;
  readonly call: (
    rpcUrl: string,
    method: string,
    params: unknown[],
    options?: { readonly signal?: AbortSignal },
  ) => Promise<unknown>;
}

const DEFAULT_DEPS: SolanaSignaturesDeps = {
  resolveRpcUrl: () => resolveSolanaRpcUrl("read"),
  confirmGenesis: confirmSolanaMainnetGenesis,
  call: solanaRpcCall,
};

const SIGNATURE_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

function parseSignatures(result: unknown): SolanaSignature[] | null {
  if (!Array.isArray(result) || result.length > SOLANA_SIGNATURES_LIMIT) return null;
  const items: SolanaSignature[] = [];
  for (const entry of result) {
    if (typeof entry !== "object" || entry === null) return null;
    const signature: unknown = Reflect.get(entry, "signature");
    const err: unknown = Reflect.get(entry, "err");
    const blockTime: unknown = Reflect.get(entry, "blockTime");
    if (typeof signature !== "string" || !SIGNATURE_PATTERN.test(signature)) return null;
    items.push({
      signature,
      failed: err !== null && err !== undefined,
      blockTime: typeof blockTime === "number" && Number.isFinite(blockTime) ? blockTime : null,
    });
  }
  return items;
}

export interface SolanaSignaturesReader {
  read(
    address: string,
    options?: { readonly until?: string | null; readonly signal?: AbortSignal },
  ): Promise<SolanaSignaturesResult>;
}

/** A reader that confirms each RPC URL's genesis once, then reads signatures from it. */
export function createSolanaSignaturesReader(deps: SolanaSignaturesDeps = DEFAULT_DEPS): SolanaSignaturesReader {
  const confirmed = new Set<string>();
  return {
    async read(address, options = {}) {
      const rpcUrl = deps.resolveRpcUrl();
      if (!confirmed.has(rpcUrl)) {
        // Only a confirmed URL is remembered: a transient failure is retried on the next read.
        if (!(await deps.confirmGenesis(rpcUrl))) return { status: "unavailable", reason: "genesis_mismatch" };
        confirmed.add(rpcUrl);
      }
      const config: { limit: number; until?: string } = { limit: SOLANA_SIGNATURES_LIMIT };
      if (options.until !== undefined && options.until !== null) config.until = options.until;
      let result: unknown;
      try {
        result = await deps.call(rpcUrl, "getSignaturesForAddress", [address, config], { signal: options.signal });
      } catch (error) {
        if (options.signal?.aborted === true) throw error;
        return { status: "unavailable", reason: "rpc_error" };
      }
      const items = parseSignatures(result);
      if (items === null) return { status: "unavailable", reason: "invalid_response" };
      return { status: "ok", items, hasMore: items.length === SOLANA_SIGNATURES_LIMIT };
    },
  };
}
