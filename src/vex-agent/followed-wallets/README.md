# Followed wallets

The user follows up to 10 wallet addresses, their own or anyone's, each with an
optional label of up to 40 characters, from chat (`FollowedWallets`) or from
the Followed wallets section of the Watchlist page. About every 5 minutes a
poller reads each wallet's newest transactions and raises one notice per wallet
that has new ones: in the app, and as an OS notification while no Vex window is
focused.

Following never signs, sends, trades or creates an approval. A followed address
goes only to the host that serves its chain: Solana's genesis-checked RPC, or
that chain's Blockscout host. Notices carry public facts only (the chain, the
address, the user's label, the count, the direction, the newest transaction);
while the vault is locked the OS notice says only "A wallet you follow made new
transactions. Unlock Vex to see it."

## Modules

| File | Owns |
| --- | --- |
| `chains.ts` | Which chains can be followed and why the rest cannot (`no_keyless_source`, `override_invalid`) |
| `service.ts` | Every rule and limit; the one entry point for the tool and IPC |
| `activity.ts` | `countNewActivity`: first read, unchanged, or a count ("50+" when capped) |
| `solana-signatures.ts` | Newest signatures `until` the cursor, through a genesis-checked RPC |
| `../../tools/blockscout/transactions.ts` | The Blockscout page parser and `transactionDirection` |
| `wallet-activity-executor.ts` | The poller: one tick at a time, cursor by compare-and-set, emit after the write |
| `wallet-activity-bus.ts` | The in-process notice event |
| `../db/repos/followed-wallets.ts` | Rows, the advisory-locked limit, `recordRead` |
| `../db/migrations/188_followed_wallets.sql` | `followed_wallets`, `followed_wallet_activity` |

In the app: `vex-app/src/main/agent/wallet-activity-worker.ts` runs the poller,
`wallet-activity-bridge.ts` sends each notice to the windows and the OS,
`main/ipc/followed-wallets.ts` serves the page, and the setting
`notifications.walletActivityOs` (on by default) turns the OS notice off.

## Checks already run

- `pnpm --dir vex-app probe:blockscout-tx` (2026-12-07): the address
  transactions read on Robinhood, Arc, Ethereum, Base, Arbitrum, Optimism
  (`explorer.optimism.io`; `optimism.blockscout.com` redirects and is refused)
  and Polygon, each parsed by the real parser. See `tools/blockscout/BLOCKSCOUT.md`.
- `pnpm run test:followed-wallets:live` (2026-12-07): 50 signatures for a
  well-known public Solana address from `api.mainnet-beta.solana.com`, then 0
  new `until` the newest.
- `VEX_FOLLOWED_WALLETS_LIVE=1` on
  `src/__tests__/integration/followed-wallets/wallet-activity-executor.int.test.ts`
  (2026-12-07): one real tick on Postgres stored a cursor from the live RPC.

## The live follow, transfer and notice check

Status: NOT RUN. It needs the owner's own wallets, their vault and the running
app on macOS and Windows, which an automated run must not touch. Record the
date, the platform and what was seen under each step when it is run.

On each of macOS and Windows, with a build of this branch:

1. Start Vex (`pnpm vex:dev`, or the packaged build) and unlock the vault.
2. Open the Watchlist page. In Followed wallets, check that the chain list
   offers Solana, Ethereum, Arbitrum, Polygon, Optimism, Base, Robinhood and
   Arc, and that "Chains you cannot follow yet" lists the rest with a reason.
3. Follow one of your own Solana wallets, with a label. In a chat, ask Vex to
   follow one of your own EVM wallets on Base (or another chain from step 2).
   Both rows appear, at first "Waiting for the first check".
4. Wait for the first check (about 1 minute after start, then about every 5
   minutes). Both rows read "Checked" and no notice is raised: old history is
   never news.
5. From each wallet, send a small transfer through the normal approval card.
6. Within about 5 minutes, with Vex focused: an in-app notice for each,
   "<label> on <chain>: 1 new transaction" (and, on EVM, "the newest sent").
   The row's "View the newest" opens the right transaction on the explorer.
7. Send another from each with Vex in the background (another app focused):
   an OS notification with the same sentence. Clicking it brings Vex forward
   on the Watchlist.
8. Lock the vault and send one more from each with Vex in the background: the
   OS notification says only "A wallet you follow made new transactions.
   Unlock Vex to see it."
9. Turn off Settings > Preferences > Wallet activity notifications and send
   one more: the in-app notice still shows, no OS notification.
10. Close a notice; restart Vex: it does not come back. Leave one open,
    restart: it is shown again.
11. Unfollow both. Quit Vex and check the log shows
    `engine-wallet-activity-worker` stopping before `agent-bridges`.

Evidence:

| Date | Platform | Steps passed | Notes |
| --- | --- | --- | --- |
| | macOS | | |
| | Windows | | |
