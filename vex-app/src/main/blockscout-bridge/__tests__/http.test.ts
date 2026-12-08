import { afterEach, describe, expect, it, vi } from "vitest";
import { BlockscoutErrorCodes } from "@tools/blockscout/errors.js";
import {
  BLOCKSCOUT_ADDRESS_TRANSACTIONS_MAX_BYTES,
  ROBINHOOD_BLOCKSCOUT_HOST,
} from "@tools/blockscout/operation.js";
import { fetchBlockscoutAddressTokenBalances, fetchBlockscoutAddressTransactions } from "../http.js";

const config = vi.hoisted(() => ({ blockscoutBaseUrls: {} as Record<string, string> }));
vi.mock("@config/store.js", () => ({ loadConfig: () => config }));

const ROBINHOOD_CHAIN_ID = 4663;
const PUBLIC_ADDRESS = "0x0000000000000000000000000000000000000001";

afterEach(() => {
  vi.useRealTimers();
  config.blockscoutBaseUrls = {};
});

function trackedStream(chunks: readonly Uint8Array[]): {
  readonly stream: ReadableStream<Uint8Array>;
  readonly emitted: () => number;
  readonly cancelled: () => boolean;
} {
  let index = 0;
  let emittedCount = 0;
  let wasCancelled = false;
  return {
    stream: new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks[index];
        if (chunk === undefined) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
        index += 1;
        emittedCount += 1;
      },
      cancel() {
        wasCancelled = true;
      },
    }),
    emitted: () => emittedCount,
    cancelled: () => wasCancelled,
  };
}

describe("fetchBlockscoutAddressTokenBalances", () => {
  it("can request only the exact HTTPS host and token-balances path", async () => {
    let capturedUrl: string | null = null;
    let capturedInit: RequestInit | null = null;
    const result = await fetchBlockscoutAddressTokenBalances(
      async (url, init) => {
        capturedUrl = url;
        capturedInit = init;
        return new Response("[]", {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
      ROBINHOOD_CHAIN_ID,
      PUBLIC_ADDRESS,
      { timeoutMs: 5_000, maxBytes: 1_000 },
    );

    expect(capturedUrl).toBe(
      `https://${ROBINHOOD_BLOCKSCOUT_HOST}/api/v2/addresses/${PUBLIC_ADDRESS}/token-balances`,
    );
    expect(capturedInit).toEqual(
      expect.objectContaining({
        method: "GET",
        redirect: "error",
        credentials: "omit",
        headers: {
          Accept: "application/json",
          Origin: `https://${ROBINHOOD_BLOCKSCOUT_HOST}`,
          Referer: `https://${ROBINHOOD_BLOCKSCOUT_HOST}/`,
          "Sec-Fetch-Dest": "empty",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Site": "same-origin",
        },
      }),
    );
    expect(result.status).toBe(200);
    expect(new TextDecoder().decode(result.body)).toBe("[]");
  });

  it.each([
    ["https://proxy.example:8443/rhc", "https://proxy.example:8443/"],
    ["http://127.0.0.1:8545/explorer", "http://127.0.0.1:8545/"],
  ])("derives the Referer from the selected proxy origin %s", async (baseUrl, referer) => {
    config.blockscoutBaseUrls["4663"] = baseUrl;
    let captured: RequestInit | undefined;
    let requested: string | undefined;
    await fetchBlockscoutAddressTokenBalances(async (url, init) => {
      requested = url;
      captured = init;
      return new Response("[]", { headers: { "content-type": "application/json" } });
    }, ROBINHOOD_CHAIN_ID, PUBLIC_ADDRESS, { timeoutMs: 5_000, maxBytes: 1_000 });
    expect(requested).toBe(`${baseUrl}/api/v2/addresses/${PUBLIC_ADDRESS}/token-balances`);
    expect(captured?.headers).toEqual({
      Accept: "application/json", Origin: new URL(baseUrl).origin, Referer: referer,
      "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors", "Sec-Fetch-Site": "same-origin",
    });
  });

  it("preserves only the Cloudflare challenge header fact for the adapter", async () => {
    const result = await fetchBlockscoutAddressTokenBalances(async () => new Response("refused", {
      status: 403, headers: { "cf-mitigated": "challenge", "server": "cloudflare", "x-provider-secret": "fixture-private-header" },
    }), ROBINHOOD_CHAIN_ID, PUBLIC_ADDRESS, { timeoutMs: 5_000, maxBytes: 1_000 });
    expect(result.cfMitigatedChallenge).toBe(true);
    expect(JSON.stringify(result)).not.toContain("fixture-private-header");
    expect(result).not.toHaveProperty("headers");
  });

  it("rejects an invalid address before the fetch capability is invoked", async () => {
    let invoked = false;
    await expect(
      fetchBlockscoutAddressTokenBalances(
        async () => {
          invoked = true;
          return new Response("[]");
        },
        ROBINHOOD_CHAIN_ID,
        "https://example.com/",
        { timeoutMs: 5_000, maxBytes: 1_000 },
      ),
    ).rejects.toMatchObject({ code: BlockscoutErrorCodes.ADDRESS_INVALID });
    expect(invoked).toBe(false);
  });

  it("rejects and cancels an over-cap stream before draining every chunk", async () => {
    const body = trackedStream([
      new Uint8Array(40),
      new Uint8Array(40),
      new Uint8Array(40),
      new Uint8Array(40),
    ]);

    await expect(
      fetchBlockscoutAddressTokenBalances(
        async () =>
          new Response(body.stream, {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        ROBINHOOD_CHAIN_ID,
        PUBLIC_ADDRESS,
        { timeoutMs: 5_000, maxBytes: 50 },
      ),
    ).rejects.toMatchObject({ code: BlockscoutErrorCodes.RESPONSE_OVER_CAP });
    expect(body.emitted()).toBeLessThan(4);
    expect(body.cancelled()).toBe(true);
  });

  it("refuses a response whose final URL escaped the exact operation", async () => {
    await expect(
      fetchBlockscoutAddressTokenBalances(
        async () => Response.redirect("https://example.com/escaped", 302),
        ROBINHOOD_CHAIN_ID,
        PUBLIC_ADDRESS,
        { timeoutMs: 5_000, maxBytes: 1_000 },
      ),
    ).rejects.toMatchObject({ code: BlockscoutErrorCodes.REDIRECT_REFUSED });
  });

  it("propagates caller cancellation with its own typed outcome", async () => {
    const caller = new AbortController();
    const pending = fetchBlockscoutAddressTokenBalances(
      async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("aborted", "AbortError")),
            { once: true },
          );
        }),
      ROBINHOOD_CHAIN_ID,
      PUBLIC_ADDRESS,
      { timeoutMs: 5_000, maxBytes: 1_000, signal: caller.signal },
    );
    caller.abort();

    await expect(pending).rejects.toMatchObject({
      code: BlockscoutErrorCodes.TRANSPORT_CANCELLED,
    });
  });

  it("owns a hard timeout for the complete request", async () => {
    vi.useFakeTimers();
    const pending = fetchBlockscoutAddressTokenBalances(
      async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener(
            "abort",
            () => reject(new DOMException("aborted", "AbortError")),
            { once: true },
          );
        }),
      ROBINHOOD_CHAIN_ID,
      PUBLIC_ADDRESS,
      { timeoutMs: 25, maxBytes: 1_000 },
    );
    const rejected = expect(pending).rejects.toMatchObject({
      code: BlockscoutErrorCodes.TRANSPORT_TIMEOUT,
    });

    await vi.advanceTimersByTimeAsync(25);
    await rejected;
  });
});

describe("fetchBlockscoutAddressTransactions", () => {
  const json = { "content-type": "application/json" };

  it("requests only the exact transactions path, with no query, and the same request context", async () => {
    let capturedUrl: string | null = null;
    let capturedInit: RequestInit | null = null;
    const result = await fetchBlockscoutAddressTransactions(
      async (url, init) => {
        capturedUrl = url;
        capturedInit = init;
        return new Response('{"items":[],"next_page_params":null}', { status: 200, headers: json });
      },
      ROBINHOOD_CHAIN_ID,
      PUBLIC_ADDRESS,
      { timeoutMs: 15_000, maxBytes: BLOCKSCOUT_ADDRESS_TRANSACTIONS_MAX_BYTES },
    );
    expect(capturedUrl).toBe(
      `https://${ROBINHOOD_BLOCKSCOUT_HOST}/api/v2/addresses/${PUBLIC_ADDRESS}/transactions`,
    );
    expect(capturedInit).toEqual(
      expect.objectContaining({
        method: "GET",
        redirect: "error",
        credentials: "omit",
        headers: {
          Accept: "application/json",
          Origin: `https://${ROBINHOOD_BLOCKSCOUT_HOST}`,
          Referer: `https://${ROBINHOOD_BLOCKSCOUT_HOST}/`,
          "Sec-Fetch-Dest": "empty",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Site": "same-origin",
        },
      }),
    );
    expect(result.status).toBe(200);
  });

  it("keeps a path-prefix override's prefix", async () => {
    config.blockscoutBaseUrls["4663"] = "https://proxy.example/rhc";
    let requested: string | undefined;
    await fetchBlockscoutAddressTransactions(async (url) => {
      requested = url;
      return new Response("{}", { headers: json });
    }, ROBINHOOD_CHAIN_ID, PUBLIC_ADDRESS, { timeoutMs: 5_000, maxBytes: 1_000 });
    expect(requested).toBe(`https://proxy.example/rhc/api/v2/addresses/${PUBLIC_ADDRESS}/transactions`);
  });

  it("refuses a redirect, and a final URL with a query", async () => {
    await expect(
      fetchBlockscoutAddressTransactions(
        async () => Response.redirect("https://example.com/escaped", 302),
        ROBINHOOD_CHAIN_ID,
        PUBLIC_ADDRESS,
        { timeoutMs: 5_000, maxBytes: 1_000 },
      ),
    ).rejects.toMatchObject({ code: BlockscoutErrorCodes.REDIRECT_REFUSED });
    const moved = new Response("{}", { headers: json });
    Object.defineProperty(moved, "url", {
      value: `https://${ROBINHOOD_BLOCKSCOUT_HOST}/api/v2/addresses/${PUBLIC_ADDRESS}/transactions?filter=to`,
    });
    await expect(
      fetchBlockscoutAddressTransactions(async () => moved, ROBINHOOD_CHAIN_ID, PUBLIC_ADDRESS, {
        timeoutMs: 5_000,
        maxBytes: 1_000,
      }),
    ).rejects.toMatchObject({ code: BlockscoutErrorCodes.REDIRECT_REFUSED });
  });

  it("fails a body over the cap, and never accepts more than 1 MiB whatever the caller asks", async () => {
    const small = trackedStream([new Uint8Array(40), new Uint8Array(40)]);
    await expect(
      fetchBlockscoutAddressTransactions(
        async () => new Response(small.stream, { status: 200, headers: json }),
        ROBINHOOD_CHAIN_ID,
        PUBLIC_ADDRESS,
        { timeoutMs: 5_000, maxBytes: 50 },
      ),
    ).rejects.toMatchObject({ code: BlockscoutErrorCodes.RESPONSE_OVER_CAP });

    const big = trackedStream([
      new Uint8Array(BLOCKSCOUT_ADDRESS_TRANSACTIONS_MAX_BYTES),
      new Uint8Array(1),
      new Uint8Array(1),
      new Uint8Array(1),
    ]);
    await expect(
      fetchBlockscoutAddressTransactions(
        async () => new Response(big.stream, { status: 200, headers: json }),
        ROBINHOOD_CHAIN_ID,
        PUBLIC_ADDRESS,
        { timeoutMs: 5_000, maxBytes: 10 * BLOCKSCOUT_ADDRESS_TRANSACTIONS_MAX_BYTES },
      ),
    ).rejects.toMatchObject({ code: BlockscoutErrorCodes.RESPONSE_OVER_CAP });
    expect(big.emitted()).toBeLessThan(4);
    expect(big.cancelled()).toBe(true);
  });

  it("rejects an invalid address before the fetch capability is invoked", async () => {
    let invoked = false;
    await expect(
      fetchBlockscoutAddressTransactions(
        async () => {
          invoked = true;
          return new Response("{}");
        },
        ROBINHOOD_CHAIN_ID,
        "0x1234/../../token-balances",
        { timeoutMs: 5_000, maxBytes: 1_000 },
      ),
    ).rejects.toMatchObject({ code: BlockscoutErrorCodes.ADDRESS_INVALID });
    expect(invoked).toBe(false);
  });

  it("owns a hard timeout", async () => {
    vi.useFakeTimers();
    const pending = fetchBlockscoutAddressTransactions(
      async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), {
            once: true,
          });
        }),
      ROBINHOOD_CHAIN_ID,
      PUBLIC_ADDRESS,
      { timeoutMs: 15_000, maxBytes: 1_000 },
    );
    const rejected = expect(pending).rejects.toMatchObject({ code: BlockscoutErrorCodes.TRANSPORT_TIMEOUT });
    await vi.advanceTimersByTimeAsync(15_000);
    await rejected;
  });
});
