import {
  BlockscoutErrorCodes,
  blockscoutError,
  isBlockscoutError,
} from "@tools/blockscout/errors.js";
import {
  BLOCKSCOUT_ADDRESS_TRANSACTIONS_MAX_BYTES,
  buildBlockscoutAddressTransactionsUrl,
  buildBlockscoutTokenBalancesUrl,
  isExactBlockscoutOperationUrl,
} from "@tools/blockscout/operation.js";
import type {
  BlockscoutFetchOptions,
  BlockscoutTransportResponse,
} from "@tools/blockscout/transport.js";

export type BlockscoutNetFetch = (
  input: string,
  init: RequestInit,
) => Promise<Response>;

/**
 * Measured 2026-09-09 against Robinhood's `robinhoodchain.blockscout.com`:
 * Accept alone got a 403 challenge; these fetch-context headers plus a
 * same-origin Referer got 200 JSON. Electron 42 also requires Origin for cors
 * mode: without it net.fetch fails with ERR_INVALID_ARGUMENT; with it the
 * measured wire context is cors / same-origin. No custom UA, client hints or
 * language header is needed. Origin and Referer are derived below from the
 * selected operation (chain id -> host), including user proxies, so this same
 * recipe applies unchanged to any other chain's Blockscout host (e.g. Arc's
 * `explorer.arc.io`, also Cloudflare-fronted) — but only Robinhood's host was
 * independently measured to pass with it; another host tightening its own
 * Cloudflare rule would surface as `cloudflare_challenge`, not a silent gap.
 */
const BLOCKSCOUT_PAGE_REQUEST_HEADERS = Object.freeze({
  Accept: "application/json",
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-origin",
});

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

async function readBoundedBody(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const stream = response.body;
  if (stream === null) return new Uint8Array(0);

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        throw blockscoutError(
          BlockscoutErrorCodes.RESPONSE_OVER_CAP,
          `The Blockscout response passed the ${maxBytes}-byte limit after ${total} bytes`,
          "The transfer was stopped and the response was rejected whole.",
        );
      }
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }

  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** Perform the token-balances operation through Chromium. */
export async function fetchBlockscoutAddressTokenBalances(
  fetcher: BlockscoutNetFetch,
  chainId: number,
  address: string,
  options: BlockscoutFetchOptions,
  lifecycleSignal?: AbortSignal,
): Promise<BlockscoutTransportResponse> {
  const requestedUrl = buildBlockscoutTokenBalancesUrl(chainId, address);
  return fetchBlockscoutOperation(fetcher, requestedUrl, "inventory", options, lifecycleSignal);
}

/**
 * Perform the address-transactions operation through Chromium: the newest
 * page only, under the same redirect refusal and exact final-URL check, with
 * the body capped at 1 MiB whatever the caller asks.
 */
export async function fetchBlockscoutAddressTransactions(
  fetcher: BlockscoutNetFetch,
  chainId: number,
  address: string,
  options: BlockscoutFetchOptions,
  lifecycleSignal?: AbortSignal,
): Promise<BlockscoutTransportResponse> {
  const requestedUrl = buildBlockscoutAddressTransactionsUrl(chainId, address);
  const capped = { ...options, maxBytes: Math.min(options.maxBytes, BLOCKSCOUT_ADDRESS_TRANSACTIONS_MAX_BYTES) };
  return fetchBlockscoutOperation(fetcher, requestedUrl, "transactions", capped, lifecycleSignal);
}

async function fetchBlockscoutOperation(
  fetcher: BlockscoutNetFetch,
  requestedUrl: URL,
  what: "inventory" | "transactions",
  options: BlockscoutFetchOptions,
  lifecycleSignal: AbortSignal | undefined,
): Promise<BlockscoutTransportResponse> {
  if (isAborted(options.signal)) {
    throw blockscoutError(
      BlockscoutErrorCodes.TRANSPORT_CANCELLED,
      `The Blockscout ${what} request was cancelled before it started`,
      `Issue a new read if the ${what} is still needed.`,
    );
  }
  if (isAborted(lifecycleSignal)) {
    throw blockscoutError(
      BlockscoutErrorCodes.TRANSPORT_UNAVAILABLE,
      "The Blockscout transport is shutting down",
      "Wait for the desktop runtime to finish restarting before reading again.",
    );
  }

  const controller = new AbortController();
  const cancelForCaller = (): void => controller.abort();
  const cancelForLifecycle = (): void => controller.abort();
  options.signal?.addEventListener("abort", cancelForCaller, { once: true });
  lifecycleSignal?.addEventListener("abort", cancelForLifecycle, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs);

  try {
    const response = await fetcher(requestedUrl.toString(), {
      method: "GET",
      redirect: "error",
      credentials: "omit",
      signal: controller.signal,
      headers: {
        ...BLOCKSCOUT_PAGE_REQUEST_HEADERS,
        Origin: requestedUrl.origin,
        Referer: `${requestedUrl.origin}/`,
      },
    });
    const finalUrl = response.url === "" ? requestedUrl.toString() : response.url;
    if (
      (response.status >= 300 && response.status < 400) ||
      !isExactBlockscoutOperationUrl(finalUrl, requestedUrl)
    ) {
      throw blockscoutError(
        BlockscoutErrorCodes.REDIRECT_REFUSED,
        "The Blockscout request resolved to an unexpected URL",
        "The response was rejected before any provider data was accepted.",
      );
    }
    const body = await readBoundedBody(response, options.maxBytes);
    return {
      finalUrl,
      status: response.status,
      contentType: response.headers.get("content-type"),
      cfMitigatedChallenge: response.headers.get("cf-mitigated")?.trim().toLowerCase() === "challenge",
      body,
    };
  } catch (error) {
    if (isBlockscoutError(error)) throw error;
    if (timedOut) {
      throw blockscoutError(
        BlockscoutErrorCodes.TRANSPORT_TIMEOUT,
        `The Blockscout ${what} request exceeded its ${options.timeoutMs}-millisecond deadline`,
        "Keep the previous result and retry later.",
        { retryable: true },
      );
    }
    if (isAborted(options.signal)) {
      throw blockscoutError(
        BlockscoutErrorCodes.TRANSPORT_CANCELLED,
        `The Blockscout ${what} request was cancelled by its caller`,
        `Issue a new read if the ${what} is still needed.`,
      );
    }
    if (isAborted(lifecycleSignal)) {
      throw blockscoutError(
        BlockscoutErrorCodes.TRANSPORT_UNAVAILABLE,
        `The Blockscout transport shut down before the ${what} read completed`,
        "Wait for the desktop runtime to finish restarting before reading again.",
      );
    }
    throw blockscoutError(
      BlockscoutErrorCodes.TRANSPORT_FAILED,
      `The Blockscout ${what} request produced no usable response`,
      "The host was unreachable, the connection failed, or a redirect was refused. Keep the previous result.",
      { retryable: true },
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", cancelForCaller);
    lifecycleSignal?.removeEventListener("abort", cancelForLifecycle);
  }
}
