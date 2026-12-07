/**
 * Live probe: does each candidate Blockscout host serve
 * `GET /api/v2/addresses/{address}/transactions` to the app's own request?
 *
 * Followed wallets read EVM activity from this one endpoint. A host goes into
 * the built-in table only if this probe shows it answering the app's exact
 * request: Electron's `net.fetch` (Chromium's network stack, which is what
 * passes Cloudflare where plain curl does not), the same headers as
 * `src/main/blockscout-bridge/http.ts`, `redirect: "error"`, no credentials,
 * a 15-second deadline and a 1 MiB cap. The body is then run through the real
 * parser (`src/tools/blockscout/transactions.ts`, loaded with tsx), so "passes"
 * means the app would accept it.
 *
 * Traffic: one GET per host, sequential, 2.5 s apart, keyless. Each address is
 * a well-known public one (a public figure's published wallet or a public
 * token contract), never a user's wallet, and goes only to its own chain's
 * host.
 *
 *   pnpm --dir vex-app probe:blockscout-tx
 *   pnpm --dir vex-app probe:blockscout-tx -- --json scripts/probes/artifacts/x.json
 *
 * Wrap it in `xvfb-run -a` on a headless Linux host. Exits 0 when every host
 * was probed (whatever each answered), non-zero only when the probe itself
 * could not run.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, net } from "electron";
import { tsImport } from "tsx/esm/api";

const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ARTIFACT = path.join(here, "artifacts", "blockscout-transactions.json");
const TIMEOUT_MS = 15_000;
const MAX_BYTES = 1024 * 1024;
const GAP_MS = 2_500;

/** Vitalik Buterin's published address: public, and active on every big EVM chain. */
const VITALIK = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";

const CANDIDATES = [
  // A public ERC-20 contract from the committed Robinhood fixtures (token-priced.json).
  { chain: "robinhood", chainId: 4663, origin: "https://robinhoodchain.blockscout.com", address: "0x8Ff92566f2e81BDd68EDfAa8cde73942A723796b" },
  { chain: "arc", chainId: 5042, origin: "https://explorer.arc.io", address: VITALIK },
  { chain: "ethereum", chainId: 1, origin: "https://eth.blockscout.com", address: VITALIK },
  { chain: "base", chainId: 8453, origin: "https://base.blockscout.com", address: VITALIK },
  { chain: "arbitrum", chainId: 42161, origin: "https://arbitrum.blockscout.com", address: VITALIK },
  { chain: "optimism", chainId: 10, origin: "https://optimism.blockscout.com", address: VITALIK },
  // optimism.blockscout.com answers 301 to Optimism's own Blockscout explorer
  // (measured 2026-12-07); the app refuses redirects, so the target is probed
  // as its own candidate.
  { chain: "optimism", chainId: 10, origin: "https://explorer.optimism.io", address: VITALIK },
  { chain: "polygon", chainId: 137, origin: "https://polygon.blockscout.com", address: VITALIK },
];

/** The measured request context, copied from `src/main/blockscout-bridge/http.ts`. */
function headersFor(origin) {
  return {
    Accept: "application/json",
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
    Origin: origin,
    Referer: `${origin}/`,
  };
}

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  return index === -1 ? null : process.argv[index + 1] ?? null;
}

async function readCapped(response) {
  const reader = response.body?.getReader();
  if (reader === undefined) return { bytes: 0, body: new Uint8Array(0), overCap: false };
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BYTES) return { bytes: total, body: null, overCap: true };
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes: total, body, overCap: false };
}

async function probe(candidate, parse) {
  const url = `${candidate.origin}/api/v2/addresses/${candidate.address}/transactions`;
  const started = Date.now();
  const result = {
    chain: candidate.chain,
    chainId: candidate.chainId,
    host: new URL(candidate.origin).host,
    address: candidate.address,
    status: null,
    contentType: null,
    cfMitigated: null,
    finalUrlExact: null,
    bytes: null,
    overCap: false,
    itemCount: null,
    hasMore: null,
    newest: null,
    parser: "not_run",
    error: null,
    ms: null,
  };
  try {
    const response = await net.fetch(url, {
      method: "GET",
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: headersFor(candidate.origin),
    });
    result.status = response.status;
    result.contentType = response.headers.get("content-type");
    result.cfMitigated = response.headers.get("cf-mitigated");
    result.finalUrlExact = response.url === "" || response.url === url;
    const read = await readCapped(response);
    result.bytes = read.bytes;
    result.overCap = read.overCap;
    if (read.body !== null && response.status === 200) {
      let document;
      try {
        document = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(read.body));
      } catch {
        result.parser = "not_json";
      }
      if (document !== undefined) {
        const parsed = parse(document);
        result.parser = parsed.status === "ok" ? "pass" : "fail";
        if (parsed.status === "ok") {
          result.itemCount = parsed.items.length;
          result.hasMore = parsed.hasMore;
          const newest = parsed.items[0];
          result.newest = newest === undefined ? null : { hash: newest.hash, timestamp: newest.timestamp };
        }
      }
    }
  } catch (error) {
    result.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
  result.ms = Date.now() - started;
  return result;
}

function verdict(r) {
  if (r.cfMitigated === "challenge") return "drop (Cloudflare challenge)";
  if (r.error !== null) return `drop (${r.error})`;
  if (r.overCap) return "drop (over 1 MiB)";
  if (r.status !== 200) return `drop (HTTP ${r.status})`;
  if (r.finalUrlExact !== true) return "drop (moved)";
  if (r.parser !== "pass") return `drop (parser ${r.parser})`;
  if (r.itemCount === 0) return "unproven (no transactions on the page)";
  return "pass";
}

async function main() {
  const parserModule = await tsImport("../../../src/tools/blockscout/transactions.ts", import.meta.url);
  const parse = parserModule.parseBlockscoutAddressTransactions;
  if (typeof parse !== "function") throw new Error("parser did not load");

  const results = [];
  for (const [index, candidate] of CANDIDATES.entries()) {
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, GAP_MS));
    const r = await probe(candidate, parse);
    r.verdict = verdict(r);
    results.push(r);
    console.log(
      `${r.chain.padEnd(9)} ${r.host.padEnd(32)} status=${r.status} bytes=${r.bytes} items=${r.itemCount} more=${r.hasMore} parser=${r.parser} cf=${r.cfMitigated ?? "-"} ${r.ms}ms -> ${r.verdict}`,
    );
  }

  const artifact = {
    probe: "blockscout-transactions",
    capturedAt: new Date().toISOString(),
    electron: process.versions.electron,
    platform: `${process.platform}-${process.arch}`,
    request: { timeoutMs: TIMEOUT_MS, maxBytes: MAX_BYTES, gapMs: GAP_MS, redirect: "error", credentials: "omit" },
    results,
  };
  const out = path.resolve(argValue("--json") ?? DEFAULT_ARTIFACT);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(artifact, null, 2)}\n`);
  console.log(`artifact: ${out}`);
}

app.whenReady()
  .then(main)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
