/**
 * Engine -> renderer followed-wallet activity bridge.
 *
 * Copied from `price-alert-bridge.ts`. Subscribes to the in-process wallet
 * activity bus (`src/vex-agent/followed-wallets/wallet-activity-bus.ts`), which
 * the poller emits on only AFTER the write that stored the notice, and for
 * each notice:
 *
 *  1. Projects the event field by field into the shared DTO and validates it
 *     (an internal field added tomorrow can neither leak nor drop the push),
 *     then broadcasts it to every window on `EV.followedWallets.activity`. The
 *     renderer raises the in-app notice and re-reads the list.
 *  2. Raises an OS notification when no Vex window is focused and the user
 *     has not turned them off (`preferences.notifications.walletActivityOs`).
 *     While the vault is locked the body says only that a followed wallet
 *     moved: a locked screen shows no address, label or count. A click brings
 *     Vex forward on the Watchlist.
 *
 * The notice carries public facts only: no amount, no key, no provider text.
 * Import discipline: the bus module is a leaf with no DB import.
 */

import { EV } from "@shared/ipc/channels.js";
import {
  LOCKED_WALLET_ACTIVITY_BODY,
  WALLET_ACTIVITY_TITLE,
  walletActivitySentence,
} from "@shared/alerts-copy.js";
import { walletActivityEventSchema, type WalletActivityEventDto } from "@shared/schemas/followed-wallets.js";
import { onWalletActivity, type WalletActivityEvent } from "@vex-agent/followed-wallets/wallet-activity-bus.js";
import { broadcastToAllWindows } from "../lifecycle/broadcast.js";
import { log } from "../logger/index.js";
import { showBackgroundNotice } from "../notifications/background-notice.js";
import { preferencesStore } from "../preferences/store.js";
import { isSecretSessionUnlocked } from "../secrets/session.js";
import { getMainWindow, openMainWindow } from "../windows/main-window-ref.js";
import { openWatchlistWindow, type WatchlistWindow } from "./price-alert-bridge.js";

export interface WalletActivityBridgeDeps {
  readonly subscribe: typeof onWalletActivity;
  readonly broadcast: typeof broadcastToAllWindows;
  readonly showNotice: typeof showBackgroundNotice;
  readonly osNoticesEnabled: () => Promise<boolean>;
  readonly isUnlocked: () => boolean;
  readonly getWindow: () => WatchlistWindow | null;
  readonly createWindow: () => Promise<WatchlistWindow | null>;
}

const DEFAULT_DEPS: WalletActivityBridgeDeps = {
  subscribe: onWalletActivity,
  broadcast: broadcastToAllWindows,
  showNotice: showBackgroundNotice,
  osNoticesEnabled: async () => (await preferencesStore.load()).notifications.walletActivityOs,
  isUnlocked: isSecretSessionUnlocked,
  getWindow: getMainWindow,
  createWindow: openMainWindow,
};

/** The DTO, named field by field: never `...event`. */
function project(event: WalletActivityEvent): unknown {
  return {
    type: event.type,
    activityId: event.activityId,
    walletId: event.walletId,
    chain: event.chain,
    chainId: event.chainId,
    address: event.address,
    label: event.label,
    latest: event.latest,
    count: event.count,
    capped: event.capped,
    direction: event.direction,
    detectedAt: event.detectedAt,
  };
}

async function deliver(event: WalletActivityEventDto, deps: WalletActivityBridgeDeps): Promise<void> {
  deps.broadcast(EV.followedWallets.activity, event);
  if (!(await deps.osNoticesEnabled())) return;
  deps.showNotice({
    title: WALLET_ACTIVITY_TITLE,
    body: deps.isUnlocked() ? walletActivitySentence(event) : LOCKED_WALLET_ACTIVITY_BODY,
    onClick: () => {
      void openWatchlistWindow(deps).catch((cause: unknown) => {
        log.warn("[agent:wallet-activity-bridge] could not open the watchlist", cause);
      });
    },
  });
}

/** Subscribe the bus. Returns the teardown the caller pushes into its cleanup. */
export function setupWalletActivityBridge(deps: WalletActivityBridgeDeps = DEFAULT_DEPS): () => void {
  return deps.subscribe((event) => {
    const parsed = walletActivityEventSchema.safeParse(project(event));
    if (!parsed.success) {
      log.warn("[agent:wallet-activity-bridge] dropped invalid payload", { issues: parsed.error.issues });
      return;
    }
    void deliver(parsed.data, deps).catch((cause: unknown) => {
      log.warn("[agent:wallet-activity-bridge] delivery failed", cause);
    });
  });
}
