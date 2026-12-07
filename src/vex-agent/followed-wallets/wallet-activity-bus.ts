/**
 * In-process followed-wallet activity event bus.
 *
 * Same shape as `alerts/price-alert-bus.ts`: a `Set<listener>`, idempotent
 * unsubscribe, misbehaving-listener isolation. The poller emits only AFTER the
 * write that stored the notice has committed, so every event is a
 * `followed_wallet_activity` row the app can read back and acknowledge.
 *
 * The `vex-app` main process subscribes through its agent bridges,
 * re-validates against `walletActivityEventSchema`
 * (`vex-app/src/shared/schemas/followed-wallets.ts`), broadcasts to the windows
 * and raises the OS notification. The payload is bounded: ids, the chain, the
 * public address and the user's own label, the newest transaction, the count
 * and the direction. No provider text, no error strings and no secrets ride
 * this bus.
 */

import type { WalletActivityDirection } from "../db/repos/followed-wallets.js";

/** Literal kept in sync with the shared schema's `WALLET_ACTIVITY_EVENT_TYPE`. */
export const WALLET_ACTIVITY_EVENT_TYPE = "engine.followed_wallets.activity" as const;

export interface WalletActivityEvent {
  readonly type: typeof WALLET_ACTIVITY_EVENT_TYPE;
  readonly activityId: string;
  readonly walletId: string;
  /** The canonical slug: an EVM slug or 'solana'. */
  readonly chain: string;
  /** The EVM chain id; `null` on Solana. */
  readonly chainId: number | null;
  readonly address: string;
  readonly label: string | null;
  /** The newest new transaction: a hash on EVM, a signature on Solana. */
  readonly latest: string;
  readonly count: number;
  /** The count is a lower bound ("50+"). */
  readonly capped: boolean;
  /** The newest one's direction on EVM; `null` on Solana. */
  readonly direction: WalletActivityDirection | null;
  readonly detectedAt: string;
}

export type WalletActivityListener = (event: WalletActivityEvent) => void;

export class WalletActivityBus {
  private readonly listeners = new Set<WalletActivityListener>();

  emit(event: WalletActivityEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // a misbehaving listener must not poison the rest of the bus
      }
    }
  }

  subscribe(listener: WalletActivityListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  size(): number {
    return this.listeners.size;
  }

  clear(): void {
    this.listeners.clear();
  }
}

export const walletActivityBus = new WalletActivityBus();

/** Emit after the write committed. Stamps `type`. */
export function emitWalletActivity(event: Omit<WalletActivityEvent, "type">): void {
  walletActivityBus.emit({ type: WALLET_ACTIVITY_EVENT_TYPE, ...event });
}

/** Subscribe; returns the unsubscribe. */
export function onWalletActivity(listener: WalletActivityListener): () => void {
  return walletActivityBus.subscribe(listener);
}
