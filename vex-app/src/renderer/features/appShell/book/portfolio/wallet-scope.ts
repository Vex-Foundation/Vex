/**
 * Wallet-inventory presentation model for the Portfolio page: pure
 * derivations shared by the scope chips (`portfolio-page-scope.ts`) and the
 * Wallets table (`WalletsCard`):
 *
 *  - flattening the family-grouped `AvailableWalletsDto` into ONE ordered
 *    list (EVM entries first, then Solana: the inventory's own insertion
 *    order, never re-sorted);
 *  - the family-primary flag: index 0 per family, and its badge only where
 *    that family holds two wallets or more;
 *  - the display label (user label when set, else the truncated address)
 *    and the family's representative chain id for `ChainIcon`.
 */

import {
  ETHEREUM_CHAIN_ID,
  SOLANA_CHAIN_ID,
} from "@shared/chains/display.js";
import type {
  AvailableWalletDto,
  AvailableWalletsDto,
} from "@shared/schemas/wallets.js";
import { truncateAddress } from "../../../../lib/format.js";

export interface PortfolioWallet {
  readonly wallet: AvailableWalletDto;
  /** First inventory entry of its family - wears the Primary badge. */
  readonly isPrimary: boolean;
  /**
   * `isPrimary` minus redundancy: the badge shows only when it adds
   * information. It tells two wallets of one family apart, so a family with
   * a single wallet shows none (an EVM and a Solana wallet never both say
   * PRIMARY), and when the user's own label already SAYS "Primary" it would
   * render "Primary PRIMARY" (owner screenshot review).
   */
  readonly showPrimaryBadge: boolean;
  /** User label when set, else the truncated address (chip text). */
  readonly displayLabel: string;
  /** Representative chain id for the family mark (`ChainIcon`). */
  readonly chainId: number;
}

export function flattenPortfolioWallets(
  inventory: AvailableWalletsDto,
): readonly PortfolioWallet[] {
  const toEntry = (
    wallet: AvailableWalletDto,
    index: number,
    family: readonly AvailableWalletDto[],
  ): PortfolioWallet => {
    const isPrimary = index === 0;
    const displayLabel =
      wallet.label.length > 0 ? wallet.label : truncateAddress(wallet.address);
    return {
      wallet,
      isPrimary,
      showPrimaryBadge:
        isPrimary &&
        family.length > 1 &&
        displayLabel.trim().toLowerCase() !== "primary",
      displayLabel,
      chainId: wallet.family === "evm" ? ETHEREUM_CHAIN_ID : SOLANA_CHAIN_ID,
    };
  };
  return [...inventory.evm.map(toEntry), ...inventory.solana.map(toEntry)];
}
