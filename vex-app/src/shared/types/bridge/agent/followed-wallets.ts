import type { Result } from "../../../ipc/result.js";
import type {
  AcknowledgeWalletActivityInput,
  AcknowledgeWalletActivityResult,
  FollowWalletInput,
  FollowWalletResult,
  FollowedWalletsSnapshotDto,
  UnfollowWalletInput,
  UnfollowWalletResult,
  WalletActivityEventDto,
} from "../../../schemas/followed-wallets.js";

/**
 * Followed wallets - the Watchlist page's surface.
 *
 * Every call reaches the one engine service the chat tool also uses. A
 * refusal (`unsupported_chain`, `invalid_address`, `wallet_limit`, ...) is a
 * value in the result, `{ ok: false, reason, message }`, which the page shows
 * by name; an IPC error means the database could not be reached. Following
 * only reads public activity: nothing here signs or sends.
 */
export interface FollowedWalletsBridge {
  /** The followed wallets, the chains on offer (and why the rest are not), the limits and unacknowledged notices. */
  readonly list: () => Promise<Result<FollowedWalletsSnapshotDto>>;
  readonly follow: (input: FollowWalletInput) => Promise<Result<FollowWalletResult>>;
  readonly unfollow: (input: UnfollowWalletInput) => Promise<Result<UnfollowWalletResult>>;
  readonly acknowledgeActivity: (
    input: AcknowledgeWalletActivityInput,
  ) => Promise<Result<AcknowledgeWalletActivityResult>>;
  /** One notice, pushed after the poller stored it. Returns the unsubscribe. */
  readonly onActivity: (cb: (event: WalletActivityEventDto) => void) => () => void;
}
