import { describe, expect, it } from "vitest";

import {
  createSolanaSignaturesReader,
  type SolanaSignaturesDeps,
} from "@vex-agent/followed-wallets/solana-signatures.js";

const WALLET = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const SIG_A = "5".repeat(88);
const SIG_B = "4".repeat(87);

interface Call {
  readonly url: string;
  readonly method: string;
  readonly params: unknown[];
}

function fakeDeps(over: Partial<SolanaSignaturesDeps> & { result?: unknown } = {}): {
  deps: SolanaSignaturesDeps;
  calls: Call[];
  genesisChecks: string[];
} {
  const calls: Call[] = [];
  const genesisChecks: string[] = [];
  const deps: SolanaSignaturesDeps = {
    resolveRpcUrl: () => "https://rpc.example",
    confirmGenesis: async (url) => {
      genesisChecks.push(url);
      return true;
    },
    call: async (url, method, params) => {
      calls.push({ url, method, params });
      return "result" in over ? over.result : [];
    },
    ...over,
  };
  return { deps, calls, genesisChecks };
}

describe("createSolanaSignaturesReader", () => {
  it("checks the genesis once per URL, then asks for 50 signatures until the cursor", async () => {
    const fake = fakeDeps({
      result: [
        { signature: SIG_A, err: null, blockTime: 1_765_000_000 },
        { signature: SIG_B, err: { InstructionError: [0, "Custom"] }, blockTime: null },
      ],
    });
    const reader = createSolanaSignaturesReader(fake.deps);
    const first = await reader.read(WALLET, { until: "cursorSig" });
    await reader.read(WALLET);
    expect(fake.genesisChecks).toEqual(["https://rpc.example"]);
    expect(fake.calls).toEqual([
      { url: "https://rpc.example", method: "getSignaturesForAddress", params: [WALLET, { limit: 50, until: "cursorSig" }] },
      { url: "https://rpc.example", method: "getSignaturesForAddress", params: [WALLET, { limit: 50 }] },
    ]);
    expect(first).toEqual({
      status: "ok",
      hasMore: false,
      items: [
        { signature: SIG_A, failed: false, blockTime: 1_765_000_000 },
        { signature: SIG_B, failed: true, blockTime: null },
      ],
    });
  });

  it("checks again when the URL changes", async () => {
    let url = "https://one.example";
    const fake = fakeDeps({ resolveRpcUrl: () => url });
    const reader = createSolanaSignaturesReader(fake.deps);
    await reader.read(WALLET);
    url = "https://two.example";
    await reader.read(WALLET);
    expect(fake.genesisChecks).toEqual(["https://one.example", "https://two.example"]);
  });

  it("fails closed on a genesis mismatch, never reading, and retries the check next time", async () => {
    let genesisOk = false;
    const fake = fakeDeps({ confirmGenesis: async () => genesisOk });
    const reader = createSolanaSignaturesReader(fake.deps);
    expect(await reader.read(WALLET)).toEqual({ status: "unavailable", reason: "genesis_mismatch" });
    expect(fake.calls).toEqual([]);
    genesisOk = true;
    expect(await reader.read(WALLET)).toMatchObject({ status: "ok" });
  });

  it("reports a full page as possibly having more", async () => {
    const page = Array.from({ length: 50 }, () => ({ signature: SIG_A, err: null, blockTime: 1 }));
    const reader = createSolanaSignaturesReader(fakeDeps({ result: page }).deps);
    expect(await reader.read(WALLET)).toMatchObject({ status: "ok", hasMore: true });
  });

  it("returns unavailable on an RPC error or a response that does not fit", async () => {
    const failing = createSolanaSignaturesReader(
      fakeDeps({
        call: async () => {
          throw new Error("solana rpc getSignaturesForAddress: http 429");
        },
      }).deps,
    );
    expect(await failing.read(WALLET)).toEqual({ status: "unavailable", reason: "rpc_error" });
    for (const result of [null, {}, [{ signature: "short" }], [{ err: null }], Array(51).fill({ signature: SIG_A })]) {
      const reader = createSolanaSignaturesReader(fakeDeps({ result }).deps);
      expect(await reader.read(WALLET)).toEqual({ status: "unavailable", reason: "invalid_response" });
    }
  });

  it("propagates the caller's own cancellation", async () => {
    const controller = new AbortController();
    const reader = createSolanaSignaturesReader(
      fakeDeps({
        call: async () => {
          controller.abort();
          throw new DOMException("aborted", "AbortError");
        },
      }).deps,
    );
    await expect(reader.read(WALLET, { signal: controller.signal })).rejects.toThrow("aborted");
  });
});
