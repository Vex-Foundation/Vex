/**
 * The Watchlist page's "Followed wallets" section: one row per followed
 * address with its read status, its last activity (linked to the chain's
 * explorer) and Unfollow, then "+ Follow a wallet", which opens the follow
 * form in place (`FoldedForm`). The first read stands as cover rows; a read
 * that fails says so with Retry. Following only reads public activity;
 * nothing here signs or sends. The privacy words stand in the page's
 * "How this works" (`WatchlistScreen`).
 */

import type { JSX } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { FollowedWalletDto } from "@shared/schemas/followed-wallets.js";
import { alertChainName, shortWalletAddress, walletActivitySentence } from "@shared/alerts-copy.js";
import { explorerTxUrl } from "@shared/explorer-links.js";
import { invalidateFollowedWallets, useFollowedWallets } from "../../../lib/api/followed-wallets.js";
import { StatusMark } from "../screens/agent-scan/StatusMark.js";
import { CoverRows, PageLoading } from "../screens/PageLoading.js";
import { LoadFailedBlock } from "../screens/RefreshNotice.js";
import { FoldedForm } from "./FoldedForm.js";
import { FollowWalletForm } from "./FollowWalletForm.js";
import { RowErrorLine } from "./RowErrorLine.js";
import { useRowAction } from "./useRowAction.js";

export const FOLLOWED_WALLETS_PRIVACY =
  "Each address you follow is checked about every 5 minutes, and only with that chain's own explorer or RPC. Following never signs, sends or approves anything.";

/** The row's status word: when it was last read, or why it could not be. */
export function walletStatusWord(wallet: FollowedWalletDto): string {
  if (wallet.readStatus === "pending") return "Waiting for the first check";
  if (wallet.readStatus === "unavailable") return "Could not check it last time";
  return "Checked";
}

export function FollowedWalletsSection(): JSX.Element | null {
  const query = useFollowedWallets();
  // A preload or harness without the bridge shows the page without this section.
  if (typeof window.vex?.followedWallets?.list !== "function") return null;
  const result = query.data;
  return (
    <section aria-label="Followed wallets" className="vex-mk__sec" data-testid="followed-wallets">
      <div className="vex-mk__hrow">
        <h2 className="vex-mk__h">Followed wallets</h2>
        {result?.ok === true ? (
          <span className="vex-mk__count" data-testid="followed-wallets-counts">
            {result.data.wallets.length} of {result.data.limits.wallets}
          </span>
        ) : null}
      </div>
      {result === undefined && !query.isError ? (
        // The first read in the section's shape: the word over cover rows.
        <PageLoading label="Reading your followed wallets…">
          <CoverRows rows={2} />
        </PageLoading>
      ) : result === undefined || !result.ok ? (
        <LoadFailedBlock
          scope="Followed wallets"
          text="Couldn't load your followed wallets."
          detail={result?.ok === false ? result.error.message : undefined}
          onRetry={query.refetch}
        />
      ) : (
        <>
          {result.data.wallets.length === 0 ? (
            <p className="vex-mk__note" data-testid="followed-wallets-empty">
              No wallets followed.
            </p>
          ) : (
            <div className="vex-mk__table">
              {result.data.wallets.map((wallet) => (
                <WalletRow key={wallet.id} wallet={wallet} />
              ))}
            </div>
          )}
          <FoldedForm label="Follow a wallet" testId="follow-wallet-fold">
            <FollowWalletForm
              available={result.data.chains.available}
              unavailable={result.data.chains.unavailable}
              full={result.data.wallets.length >= result.data.limits.wallets}
              labelChars={result.data.limits.labelChars}
            />
          </FoldedForm>
        </>
      )}
    </section>
  );
}

function WalletRow({ wallet }: { readonly wallet: FollowedWalletDto }): JSX.Element {
  const queryClient = useQueryClient();
  const name = wallet.label ?? shortWalletAddress(wallet.address);
  const unfollow = useRowAction(() => window.vex.followedWallets.unfollow({ walletId: wallet.id }), {
    thrown: `Couldn't unfollow ${name}. Try again.`,
    onDone: () => invalidateFollowedWallets(queryClient),
  });
  const activity = wallet.latestActivity;
  const link = activity === null ? null : explorerTxUrl(wallet.chain, activity.latest);
  return (
    <div className="vex-mk__item" data-testid="followed-wallet-row" data-wallet-id={wallet.id}>
      <div className="vex-mk__row">
        <span className="vex-mk__name">
          <span className="vex-mk__label">{name}</span>
          <span className="vex-mk__sub">
            {alertChainName(wallet.chain)} · <span className="font-mono">{shortWalletAddress(wallet.address)}</span>
          </span>
        </span>
        <span className="vex-mk__r">
          <StatusMark
            status={wallet.readStatus === "ok" ? "filled" : wallet.readStatus === "pending" ? "running" : "unknown"}
            word={walletStatusWord(wallet)}
          />
        </span>
        <span className="vex-mk__keys">
          <button
            type="button"
            className="vex-mk__key"
            onClick={unfollow.start}
            disabled={unfollow.busy}
            aria-busy={unfollow.busy}
          >
            Unfollow
          </button>
        </span>
      </div>
      <RowErrorLine words={unfollow.error} testId="followed-wallet-error" />
      {activity === null ? null : (
        <p className="vex-mk__note" data-testid="followed-wallet-activity">
          {walletActivitySentence(activity)}{" "}
          {link === null ? null : (
            <a href={link} target="_blank" rel="noopener noreferrer" className="vex-step-link">
              View the newest
            </a>
          )}
        </p>
      )}
    </div>
  );
}
