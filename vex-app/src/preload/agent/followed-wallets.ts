import { CH, EV } from "../../shared/ipc/channels.js";
import {
  acknowledgeWalletActivityInputSchema,
  followWalletInputSchema,
  listFollowedWalletsInputSchema,
  unfollowWalletInputSchema,
  walletActivityEventSchema,
} from "../../shared/schemas/followed-wallets.js";
import type {
  AcknowledgeWalletActivityInput,
  FollowWalletInput,
  UnfollowWalletInput,
} from "../../shared/schemas/followed-wallets.js";
import type { FollowedWalletsBridge } from "../../shared/types/bridge/agent/followed-wallets.js";
import { invokeWithSchema, subscribe } from "../_dispatch.js";

/** vex.followedWallets.* - the Watchlist page's calls; inputs validated here and again in main. */
export const followedWallets = {
  list() {
    return invokeWithSchema(CH.followedWallets.list, {}, listFollowedWalletsInputSchema);
  },
  follow(input: FollowWalletInput) {
    return invokeWithSchema(CH.followedWallets.follow, input, followWalletInputSchema);
  },
  unfollow(input: UnfollowWalletInput) {
    return invokeWithSchema(CH.followedWallets.unfollow, input, unfollowWalletInputSchema);
  },
  acknowledgeActivity(input: AcknowledgeWalletActivityInput) {
    return invokeWithSchema(CH.followedWallets.acknowledgeActivity, input, acknowledgeWalletActivityInputSchema);
  },
  onActivity(cb) {
    return subscribe(EV.followedWallets.activity, walletActivityEventSchema, cb);
  },
} satisfies FollowedWalletsBridge;
