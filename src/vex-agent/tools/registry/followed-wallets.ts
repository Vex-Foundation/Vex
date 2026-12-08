/**
 * The FollowedWallets tool: follow any wallet address for a notice when it
 * makes new transactions.
 *
 * A local write over `src/vex-agent/followed-wallets/service.ts`, the same
 * service the Watchlist page calls. Following never signs, sends or trades,
 * so there is no approval card. Hidden in mission setup and in mission runs,
 * where no mission needs it. Kept short on purpose: it is an internal tool, so it is always
 * loaded and paid on every turn.
 */

import type { ToolDef } from "../types.js";
import { READ_ONLY_NO_VEX_FEE } from "../vex-fee-notes.js";

export const FOLLOWED_WALLET_TOOLS: readonly ToolDef[] = [
  {
    name: "FollowedWallets", kind: "internal", mutating: false, pressureSafety: "read_only", actionKind: "local_write",
    visibility: { hiddenInMissionSetup: true, hiddenInMissionRun: true },
    description: "Use this when the user asks to follow (10 max), unfollow or list wallet addresses for a notice when they transact; `list` returns them. Notify only, NO card. Each address goes only to its chain's explorer or RPC. Only on the user's own words.",
    returns: "RETURNS for list: `wallets` (id, chain, address, label, readStatus, readReason, checkedAt, latestActivity with count, capped and direction), `chains.available` and `chains.unavailable` (each with its reason) and `limits`; for follow: the `wallet`; for unfollow: the `walletId`. A refusal is a sentence naming its reason: unsupported_chain, invalid_address, invalid_label, wallet_limit, already_followed or not_found.",
    vexFee: READ_ONLY_NO_VEX_FEE,
    parameters: { type: "object", properties: {
      action: { type: "string", enum: ["list", "follow", "unfollow"] },
      chain: { type: "string" },
      address: { type: "string" },
      label: { type: "string" },
    }, required: ["action"] },
  },
];
