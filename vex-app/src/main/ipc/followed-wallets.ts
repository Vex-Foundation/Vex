/**
 * vex.followedWallets.* - the Watchlist page's followed-wallet channels.
 *
 * Every handler waits for the engine database, then calls the ONE engine
 * service the chat tool also uses (`src/vex-agent/followed-wallets/service.ts`),
 * so the limit, the validation and the refusals are identical from the page
 * and from chat. The service is imported dynamically: the engine graph (and
 * its DB client) loads only when the page first asks, never at IPC
 * registration.
 *
 * A refusal (`unsupported_chain`, `wallet_limit`, ...) is a VALUE in the
 * result DTO, shown by name on the page; only a failure to reach the database
 * or an unexpected throw becomes an IPC error. Following only reads public
 * activity: nothing here signs, sends or creates an approval, so no channel
 * is execution-gated.
 */

import { CH } from "@shared/ipc/channels.js";
import { err, ok, type Result, type VexError } from "@shared/ipc/result.js";
import {
  acknowledgeWalletActivityInputSchema,
  acknowledgeWalletActivityResultSchema,
  followWalletInputSchema,
  followWalletResultSchema,
  followedWalletsSnapshotSchema,
  listFollowedWalletsInputSchema,
  unfollowWalletInputSchema,
  unfollowWalletResultSchema,
  type AcknowledgeWalletActivityResult,
  type FollowWalletResult,
  type FollowedWalletsSnapshotDto,
  type UnfollowWalletResult,
} from "@shared/schemas/followed-wallets.js";
import { whenEngineDbReady } from "../database/engine-db-readiness.js";
import { log } from "../logger/index.js";
import { cancelledError, isAbortError } from "./cancel-helpers.js";
import { registerHandler, type HandlerContext } from "./register-handler.js";

function unexpectedError(correlationId: string): VexError {
  return {
    code: "internal.unexpected",
    domain: "followedWallets",
    message: "Unable to reach your followed wallets right now.",
    retryable: true,
    userActionable: false,
    redacted: true,
    correlationId,
  };
}

type FollowedWalletService = typeof import("@vex-agent/followed-wallets/service.js");

/**
 * Wait for the engine database, load the service, run one call. A cancelled
 * wait or call is `internal.cancelled`; anything else is logged with the
 * correlation id and returned as `internal.unexpected`.
 */
async function withService<T>(
  ctx: HandlerContext,
  label: string,
  run: (service: FollowedWalletService) => Promise<T>,
): Promise<Result<T>> {
  try {
    await whenEngineDbReady({ signal: ctx.signal });
    const service = await import("@vex-agent/followed-wallets/service.js");
    return ok(await run(service));
  } catch (cause) {
    if (ctx.signal.aborted || isAbortError(cause)) {
      return err(cancelledError("followedWallets", ctx.requestId));
    }
    log.warn(`[ipc:vex:followedWallets:${label}] failed correlationId=${ctx.requestId}`, cause);
    return err(unexpectedError(ctx.requestId));
  }
}

export function registerFollowedWalletsHandlers(): Array<() => void> {
  return [
    registerHandler({
      channel: CH.followedWallets.list,
      domain: "followedWallets",
      inputSchema: listFollowedWalletsInputSchema,
      outputSchema: followedWalletsSnapshotSchema,
      // Parsed here, not only by the output check: the engine's view types are
      // readonly, and a drift between the two fails as a logged error.
      handle: (_input, ctx): Promise<Result<FollowedWalletsSnapshotDto>> =>
        withService(ctx, "list", async (service) =>
          followedWalletsSnapshotSchema.parse(await service.readFollowedWallets()),
        ),
    }),

    registerHandler({
      channel: CH.followedWallets.follow,
      domain: "followedWallets",
      inputSchema: followWalletInputSchema,
      outputSchema: followWalletResultSchema,
      handle: (input, ctx): Promise<Result<FollowWalletResult>> =>
        withService(ctx, "follow", async (service): Promise<FollowWalletResult> => {
          const result = await service.followWallet({
            chain: input.chain,
            address: input.address,
            ...(input.label === undefined ? {} : { label: input.label }),
            // The page follows it: no session, `app` origin.
            origin: "app",
          });
          return result.ok ? { ok: true, wallet: { ...result.wallet, latestActivity: null } } : result;
        }),
    }),

    registerHandler({
      channel: CH.followedWallets.unfollow,
      domain: "followedWallets",
      inputSchema: unfollowWalletInputSchema,
      outputSchema: unfollowWalletResultSchema,
      handle: (input, ctx): Promise<Result<UnfollowWalletResult>> =>
        withService(ctx, "unfollow", async (service): Promise<UnfollowWalletResult> => {
          const result = await service.unfollowWallet({ id: input.walletId });
          return result.ok ? { ok: true, walletId: result.wallet.id } : result;
        }),
    }),

    registerHandler({
      channel: CH.followedWallets.acknowledgeActivity,
      domain: "followedWallets",
      inputSchema: acknowledgeWalletActivityInputSchema,
      outputSchema: acknowledgeWalletActivityResultSchema,
      handle: (input, ctx): Promise<Result<AcknowledgeWalletActivityResult>> =>
        withService(ctx, "acknowledgeActivity", async (service) => ({
          ok: true as const,
          acknowledged: await service.acknowledgeWalletActivity({ activityIds: input.activityIds }),
        })),
    }),
  ];
}
