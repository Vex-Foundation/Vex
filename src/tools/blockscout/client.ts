import { VexError } from "../../errors.js";
import {
  BlockscoutErrorCodes,
  blockscoutError,
  isBlockscoutError,
} from "./errors.js";
import {
  BLOCKSCOUT_ADDRESS_TRANSACTIONS_MAX_BYTES,
  buildBlockscoutAddressTransactionsUrl,
  buildBlockscoutTokenBalancesUrl,
  isExactBlockscoutOperationUrl,
  validateBlockscoutAddress,
} from "./operation.js";
import {
  parseBlockscoutAddressTransactions,
  type BlockscoutAddressTransaction,
} from "./transactions.js";
import {
  getBlockscoutTransport,
  type BlockscoutTransport,
  type BlockscoutTransportResponse,
} from "./transport.js";
import {
  BLOCKSCOUT_MAX_TOKEN_ROWS,
  type BlockscoutErc20IdentityCandidate,
  type BlockscoutInvalidReasonCount,
  type BlockscoutTypeCount,
  validateBlockscoutTokenBalances,
} from "./validation.js";

export const BLOCKSCOUT_TOKEN_BALANCES_MAX_BYTES = 512 * 1024;
export const BLOCKSCOUT_TOKEN_BALANCES_TIMEOUT_MS = 15_000;

export type BlockscoutInventoryIncompleteReason =
  | "cloudflare_challenge"
  | "unavailable"
  | "transport_unavailable"
  | "transport_failed"
  | "timeout"
  | "redirect_refused"
  | `http_${number}`
  | "over_cap"
  | "invalid_response";

interface BlockscoutInventoryCommon {
  readonly source: "blockscout";
  readonly chainId: number;
  readonly inventoryScope: "erc20";
  readonly maxResponseBytes: typeof BLOCKSCOUT_TOKEN_BALANCES_MAX_BYTES;
  readonly maxProviderRows: typeof BLOCKSCOUT_MAX_TOKEN_ROWS;
  readonly transport: BlockscoutTransport["name"] | null;
  readonly candidates: readonly BlockscoutErc20IdentityCandidate[];
  readonly providerRowCount: number | null;
  readonly responseBytes: number | null;
  readonly typeCensus: readonly BlockscoutTypeCount[];
  readonly omittedNonErc20Count: number | null;
  readonly invalidRowCount: number | null;
  readonly invalidReasonCounts: readonly BlockscoutInvalidReasonCount[];
  readonly unprocessedContractAddresses: readonly string[];
}

export type BlockscoutInventoryResult =
  | (BlockscoutInventoryCommon & {
      readonly status: "complete";
      readonly inventoryComplete: true;
    })
  | (BlockscoutInventoryCommon & {
      readonly status: "incomplete";
      readonly inventoryComplete: false;
      readonly incompleteReason: BlockscoutInventoryIncompleteReason;
      readonly errorCode: string;
    });

export interface BlockscoutInventoryOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
}

function noRowsIncomplete(
  chainId: number,
  reason: BlockscoutInventoryIncompleteReason,
  errorCode: string,
  transport: BlockscoutTransport["name"] | null,
  responseBytes: number | null = null,
): BlockscoutInventoryResult {
  return {
    status: "incomplete",
    inventoryComplete: false,
    incompleteReason: reason,
    errorCode,
    source: "blockscout",
    chainId,
    inventoryScope: "erc20",
    maxResponseBytes: BLOCKSCOUT_TOKEN_BALANCES_MAX_BYTES,
    maxProviderRows: BLOCKSCOUT_MAX_TOKEN_ROWS,
    transport,
    candidates: [],
    providerRowCount: null,
    responseBytes,
    typeCensus: [],
    omittedNonErc20Count: null,
    invalidRowCount: null,
    invalidReasonCounts: [],
    unprocessedContractAddresses: [],
  };
}

function validateTimeout(timeoutMs: number): void {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw blockscoutError(
      BlockscoutErrorCodes.TRANSPORT_FAILED,
      "The Blockscout request deadline is outside the supported range",
      "Use a whole-millisecond deadline between 1 and 60000.",
    );
  }
}

function assertResponseContract(
  response: BlockscoutTransportResponse,
  maxBytes: number = BLOCKSCOUT_TOKEN_BALANCES_MAX_BYTES,
): void {
  if (response.body.byteLength > maxBytes) {
    throw blockscoutError(
      BlockscoutErrorCodes.RESPONSE_OVER_CAP,
      "The Blockscout response exceeded the inventory byte limit",
      "No partial response was accepted. Keep the previous inventory and mark it incomplete.",
    );
  }

  if (response.status === 403 && isCloudflareChallenge(response)) {
    throw blockscoutError(
      BlockscoutErrorCodes.CLOUDFLARE_CHALLENGE,
      "The Blockscout explorer refuses automated reads with a Cloudflare challenge",
      "Set a Blockscout base URL override in Settings > API keys > Chain endpoints.",
      { retryable: false, httpStatus: 403 },
    );
  }

  if (response.status === 403 || response.status === 429 || response.status >= 500) {
    throw blockscoutError(
      BlockscoutErrorCodes.PROVIDER_UNAVAILABLE,
      `Blockscout inventory is unavailable with HTTP status ${response.status}`,
      "Keep the previous inventory and retry later. This response is not evidence of an empty wallet.",
      { retryable: true, httpStatus: response.status },
    );
  }

  if (response.status !== 200) {
    throw blockscoutError(
      BlockscoutErrorCodes.PROVIDER_REFUSED,
      `Blockscout refused the inventory request with HTTP status ${response.status}`,
      "Check the request contract. An unchanged retry is not evidence of an empty wallet.",
      { retryable: false, httpStatus: response.status },
    );
  }

  const mediaType = response.contentType?.split(";", 1)[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") {
    throw blockscoutError(
      BlockscoutErrorCodes.CONTENT_TYPE_INVALID,
      "Blockscout returned a non-JSON inventory response",
      "Treat the provider as unavailable or changed. Do not interpret the body as an empty inventory.",
      { retryable: true, httpStatus: response.status },
    );
  }
}

function isCloudflareChallenge(response: BlockscoutTransportResponse): boolean {
  if (response.cfMitigatedChallenge) return true;
  // The bounded body provides evidence when a proxy omits cf-mitigated.
  // A generic 403 HTML page alone does not establish Cloudflare involvement.
  const text = new TextDecoder().decode(response.body);
  return /<title>\s*Just a moment(?:\.{3}|…)\s*<\/title>/i.test(text)
    && text.includes("/cdn-cgi/challenge-platform/");
}

function parseJsonBody(body: Uint8Array): unknown {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    throw blockscoutError(
      BlockscoutErrorCodes.RESPONSE_INVALID,
      "Blockscout returned inventory bytes that are not valid UTF-8",
      "Keep the previous inventory and mark this source incomplete.",
    );
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw blockscoutError(
      BlockscoutErrorCodes.RESPONSE_INVALID,
      "Blockscout returned an inventory body that is not valid JSON",
      "Keep the previous inventory and mark this source incomplete.",
    );
  }
}

/** The incomplete reason for a typed Blockscout failure; `null` for a code this seam does not map. */
function typedFailureReason(error: VexError): BlockscoutInventoryIncompleteReason | null {
  switch (error.code) {
    case BlockscoutErrorCodes.CLOUDFLARE_CHALLENGE:
      return "cloudflare_challenge";
    case BlockscoutErrorCodes.RESPONSE_OVER_CAP:
      return "over_cap";
    case BlockscoutErrorCodes.TRANSPORT_UNAVAILABLE:
      return "transport_unavailable";
    case BlockscoutErrorCodes.TRANSPORT_TIMEOUT:
      return "timeout";
    case BlockscoutErrorCodes.TRANSPORT_FAILED:
      return "transport_failed";
    case BlockscoutErrorCodes.REDIRECT_REFUSED:
      return "redirect_refused";
    case BlockscoutErrorCodes.PROVIDER_UNAVAILABLE:
    case BlockscoutErrorCodes.PROVIDER_REFUSED:
      return error.httpStatus === undefined ? "transport_failed" : `http_${error.httpStatus}`;
    case BlockscoutErrorCodes.CONTENT_TYPE_INVALID:
    case BlockscoutErrorCodes.RESPONSE_INVALID:
      return "invalid_response";
    default:
      return null;
  }
}

function mapTypedFailure(
  chainId: number,
  error: VexError,
  transport: BlockscoutTransport["name"] | null,
): BlockscoutInventoryResult {
  const reason = typedFailureReason(error);
  if (reason === null) throw error;
  return noRowsIncomplete(chainId, reason, error.code, transport);
}

/**
 * Enumerate ERC-20 identity candidates from Blockscout, for one of the chain
 * ids {@link getBlockscoutBaseUrlForChain} resolves a host for (Robinhood
 * 4663, Arc 5042).
 *
 * This read never makes Blockscout authoritative for balances, decimals,
 * symbols, prices, or signing. WP6b must re-read each candidate from RPC.
 */
export async function readBlockscoutErc20IdentityCandidates(
  chainId: number,
  address: string,
  options: BlockscoutInventoryOptions = {},
): Promise<BlockscoutInventoryResult> {
  validateBlockscoutAddress(address);
  const timeoutMs = options.timeoutMs ?? BLOCKSCOUT_TOKEN_BALANCES_TIMEOUT_MS;
  validateTimeout(timeoutMs);

  let transport: BlockscoutTransport | null = null;
  try {
    transport = getBlockscoutTransport();
    const requestedUrl = buildBlockscoutTokenBalancesUrl(chainId, address);
    const response = await transport.fetchAddressTokenBalances(chainId, address, {
      timeoutMs,
      signal: options.signal,
      maxBytes: BLOCKSCOUT_TOKEN_BALANCES_MAX_BYTES,
    });

    if (!isExactBlockscoutOperationUrl(response.finalUrl, requestedUrl)) {
      throw blockscoutError(
        BlockscoutErrorCodes.REDIRECT_REFUSED,
        "The Blockscout response came from an unexpected URL",
        "No response bytes were accepted. Inspect the provider or network redirect policy.",
      );
    }

    assertResponseContract(response);
    const validation = validateBlockscoutTokenBalances(
      parseJsonBody(response.body),
      BLOCKSCOUT_MAX_TOKEN_ROWS,
    );

    if (validation.status === "invalid_document") {
      return noRowsIncomplete(
        chainId,
        "invalid_response",
        BlockscoutErrorCodes.RESPONSE_INVALID,
        transport.name,
        response.body.byteLength,
      );
    }
    if (validation.status === "over_cap") {
      return {
        ...noRowsIncomplete(
          chainId,
          "over_cap",
          BlockscoutErrorCodes.RESPONSE_OVER_CAP,
          transport.name,
          response.body.byteLength,
        ),
        providerRowCount: validation.providerRowCount,
      };
    }

    const facts: BlockscoutInventoryCommon = {
      source: "blockscout",
      chainId,
      inventoryScope: "erc20",
      maxResponseBytes: BLOCKSCOUT_TOKEN_BALANCES_MAX_BYTES,
      maxProviderRows: BLOCKSCOUT_MAX_TOKEN_ROWS,
      transport: transport.name,
      candidates: validation.rows,
      providerRowCount: validation.providerRowCount,
      responseBytes: response.body.byteLength,
      typeCensus: validation.typeCensus,
      omittedNonErc20Count: validation.omittedNonErc20Count,
      invalidRowCount: validation.invalidRowCount,
      invalidReasonCounts: validation.invalidReasonCounts,
      unprocessedContractAddresses: validation.unprocessedContractAddresses,
    };
    if (validation.status === "partial") {
      return {
        ...facts,
        status: "incomplete",
        inventoryComplete: false,
        incompleteReason: "invalid_response",
        errorCode: BlockscoutErrorCodes.RESPONSE_INVALID,
      };
    }
    return { ...facts, status: "complete", inventoryComplete: true };
  } catch (error) {
    if (
      isBlockscoutError(error) &&
      error.code === BlockscoutErrorCodes.TRANSPORT_CANCELLED
    ) {
      throw error;
    }
    if (isBlockscoutError(error)) {
      return mapTypedFailure(chainId, error, transport?.name ?? null);
    }
    throw error;
  }
}

export const BLOCKSCOUT_ADDRESS_TRANSACTIONS_TIMEOUT_MS = 15_000;

export type BlockscoutAddressTransactionsResult =
  | {
      readonly status: "ok";
      readonly chainId: number;
      /** Up to 50, newest first. */
      readonly items: readonly BlockscoutAddressTransaction[];
      /** Another page exists past this one. */
      readonly hasMore: boolean;
      readonly responseBytes: number;
    }
  | {
      readonly status: "unavailable";
      readonly chainId: number;
      readonly reason: BlockscoutInventoryIncompleteReason;
      readonly errorCode: string;
    };

/**
 * Read an address's newest transactions (one page, up to 50) from the
 * Blockscout host that serves `chainId`, through the mounted Electron
 * transport. The address goes to that host and nowhere else.
 *
 * Never throws for a provider or transport failure: it returns
 * `unavailable` with the same reasons the inventory read uses
 * (`cloudflare_challenge`, `http_<status>`, `timeout`, `invalid_response`,
 * ...). Only a caller's own cancellation and a bad argument throw.
 */
export async function readBlockscoutAddressTransactions(
  chainId: number,
  address: string,
  options: BlockscoutInventoryOptions = {},
): Promise<BlockscoutAddressTransactionsResult> {
  validateBlockscoutAddress(address);
  const timeoutMs = options.timeoutMs ?? BLOCKSCOUT_ADDRESS_TRANSACTIONS_TIMEOUT_MS;
  validateTimeout(timeoutMs);
  const unavailable = (reason: BlockscoutInventoryIncompleteReason, errorCode: string): BlockscoutAddressTransactionsResult => ({
    status: "unavailable",
    chainId,
    reason,
    errorCode,
  });

  try {
    const transport = getBlockscoutTransport();
    const requestedUrl = buildBlockscoutAddressTransactionsUrl(chainId, address);
    const response = await transport.fetchAddressTransactions(chainId, address, {
      timeoutMs,
      signal: options.signal,
      maxBytes: BLOCKSCOUT_ADDRESS_TRANSACTIONS_MAX_BYTES,
    });
    if (!isExactBlockscoutOperationUrl(response.finalUrl, requestedUrl)) {
      return unavailable("redirect_refused", BlockscoutErrorCodes.REDIRECT_REFUSED);
    }
    assertResponseContract(response, BLOCKSCOUT_ADDRESS_TRANSACTIONS_MAX_BYTES);
    const parsed = parseBlockscoutAddressTransactions(parseJsonBody(response.body));
    if (parsed.status !== "ok") return unavailable("invalid_response", BlockscoutErrorCodes.RESPONSE_INVALID);
    return {
      status: "ok",
      chainId,
      items: parsed.items,
      hasMore: parsed.hasMore,
      responseBytes: response.body.byteLength,
    };
  } catch (error) {
    if (isBlockscoutError(error) && error.code === BlockscoutErrorCodes.TRANSPORT_CANCELLED) throw error;
    if (isBlockscoutError(error)) {
      const reason = typedFailureReason(error);
      if (reason !== null) return unavailable(reason, error.code);
    }
    throw error;
  }
}
