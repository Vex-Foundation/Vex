/**
 * LIVE, opt-in: the followed-wallet Solana reader against the public
 * mainnet-beta RPC, keyless. Run with `pnpm test:followed-wallets:live`
 * (`VEX_FOLLOWED_WALLETS_LIVE=1`). Skipped otherwise.
 *
 * The RPC URL is pinned to the public endpoint rather than resolved from the
 * app's config, so this test never reads the user's settings. The address is
 * a well-known public wallet (Solana co-founder Anatoly Yakovenko's published
 * `toly.sol`), never a user's own.
 */

import { describe, expect, it } from "vitest";

import { createSolanaSignaturesReader } from "@vex-agent/followed-wallets/solana-signatures.js";
import {
  SOLANA_MAINNET_GENESIS,
  confirmSolanaMainnetGenesis,
  solanaRpcCall,
} from "@vex-agent/sync/solana-rpc-safety.js";

const RUN_LIVE = process.env.VEX_FOLLOWED_WALLETS_LIVE === "1";
const describeLive = RUN_LIVE ? describe : describe.skip;

const PUBLIC_RPC = "https://api.mainnet-beta.solana.com";
const PUBLIC_WALLET = "86xCnPeV69n6t3DnyGvkKobf9FdN2H9oiVDdaMpo2MMY";

describeLive("followed wallets: Solana signatures, live", () => {
  it("confirms mainnet-beta, reads real signatures, then reads 0 new until the newest", async () => {
    expect(await solanaRpcCall(PUBLIC_RPC, "getGenesisHash", [])).toBe(SOLANA_MAINNET_GENESIS);
    const genesisChecks: string[] = [];
    const reader = createSolanaSignaturesReader({
      resolveRpcUrl: () => PUBLIC_RPC,
      confirmGenesis: async (url) => {
        genesisChecks.push(url);
        return confirmSolanaMainnetGenesis(url);
      },
      call: solanaRpcCall,
    });

    const first = await reader.read(PUBLIC_WALLET);
    if (first.status !== "ok") throw new Error(`first read unavailable: ${first.reason}`);
    expect(first.items.length).toBeGreaterThan(0);
    expect(first.items.length).toBeLessThanOrEqual(50);
    const newest = first.items[0];
    if (newest === undefined) throw new Error("no signature");
    expect(newest.signature).toMatch(/^[1-9A-HJ-NP-Za-km-z]{64,90}$/);
    console.log(
      `live: ${first.items.length} signatures, hasMore=${first.hasMore}, newest=${newest.signature} blockTime=${newest.blockTime}`,
    );

    const again = await reader.read(PUBLIC_WALLET, { until: newest.signature });
    expect(again).toEqual({ status: "ok", items: [], hasMore: false });
    expect(genesisChecks).toEqual([PUBLIC_RPC]);
  }, 60_000);
});
