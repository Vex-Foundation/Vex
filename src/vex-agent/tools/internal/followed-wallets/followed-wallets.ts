/**
 * FollowedWallets - list, follow or unfollow a wallet address.
 *
 * A thin parser over `@vex-agent/followed-wallets/service`, the same service
 * the Watchlist page calls. Following only reads public activity and raises a
 * notice, so this is a local write with no approval card (`actionKind:
 * local_write`); `list` reports itself as a read. A chat follow records
 * `origin: 'chat'` and its session.
 */

import { z } from "zod";

import {
  followWallet,
  readFollowedWallets,
  unfollowWallet,
  type FollowedWalletRefusal,
} from "@vex-agent/followed-wallets/service.js";
import type { ToolResult } from "../../types.js";
import type { InternalToolContext } from "../types.js";
import { fail, ok } from "../types.js";
import { formatZodIssueForModel } from "../arg-validation.js";

const walletFields = {
  chain: z.string().trim().min(1, { message: "chain is required ('base', 'solana', a chain id)" }).max(64),
  address: z.string().trim().min(1, { message: "address is required" }).max(128),
};

const FollowedWalletsArgs = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }).strict(),
  z.object({ action: z.literal("follow"), ...walletFields, label: z.string().max(200).optional() }).strict(),
  z.object({ action: z.literal("unfollow"), ...walletFields }).strict(),
]);

function refusalText(refusal: FollowedWalletRefusal): string {
  return `FollowedWallets: ${refusal.reason}. ${refusal.message}`;
}

export async function handleFollowedWallets(
  params: Record<string, unknown>,
  context: InternalToolContext,
): Promise<ToolResult> {
  const parsed = FollowedWalletsArgs.safeParse(params);
  if (!parsed.success) {
    return fail(`FollowedWallets: ${formatZodIssueForModel(parsed.error.issues[0], params)}`);
  }
  const args = parsed.data;

  if (args.action === "list") {
    const snapshot = await readFollowedWallets();
    return { ...ok({ wallets: snapshot.wallets, chains: snapshot.chains, limits: snapshot.limits }), actionKind: "read" };
  }
  if (args.action === "follow") {
    const result = await followWallet({
      chain: args.chain,
      address: args.address,
      ...(args.label === undefined ? {} : { label: args.label }),
      origin: "chat",
      sessionId: context.sessionId,
    });
    return result.ok ? ok({ wallet: result.wallet }) : fail(refusalText(result));
  }
  const removed = await unfollowWallet({ chain: args.chain, address: args.address, origin: "chat" });
  return removed.ok ? ok({ walletId: removed.wallet.id }) : fail(refusalText(removed));
}
