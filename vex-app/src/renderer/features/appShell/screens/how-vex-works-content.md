This page is the whole app in plain words. The first three sections take about five minutes and are the ones to read before you move any real money; everything after them is reference you can come back to.

**Before you start.** You will need: about 1 GB of free disk space for the first start (Vex brings its own database and downloads its local embeddings model, about 330 MB, once); an OpenRouter account with credit and an API key (the AI model is rented per message and **you** pay that bill, not Vex); your master password written down somewhere safe; and, once you attach a wallet, a little of each chain's own coin - ETH on Ethereum and Base, SOL on Solana - to pay network fees. Reading this page costs nothing. A session with no wallets attached costs nothing but model tokens.

## Your first hour

A ladder. Each rung is safe on its own, and each one teaches you the rung above it.

1. **Finish the setup wizard and write down your master password.** Nobody can recover it for you - not Vex, not us.
2. **Save the backup.** Vex writes one automatically when it creates a wallet and tells you where. Move it somewhere safe now, and keep it in a different place from your password. See "Your keys and your backup".
3. **Press New chat and start a session: Agent type, Restricted, no wallets.** Zero risk - no funds are reachable at all. Ask Vex about a token. Cost: model tokens only, a few cents.
4. **Attach a wallet holding a small amount, plus gas.** A wallet holding only USDC cannot trade; it needs the chain's native coin too.
5. **Try a tiny swap.** Read the approval card slowly: the amount, the destination, the chain, the Vex fee. Cost: gas + 0.25%.
6. **Try the two-step send:** prepare, inspect the preview, then confirm.
7. **When comfortable, create your first Mission - Restricted** - and walk through every contract field before you accept and start.
8. **Only after real experience, and only for a contract you fully trust,** consider Full Autonomous.

Everything below explains why each rung is safe.

## What is Vex

Vex is a desk worker who never sleeps. It sits on your computer, watches crypto markets, does research, and - when you allow it - trades with your own wallets.

Two things to hold onto:

- Vex is self-custodial. Your keys (the secret codes that control your crypto) are created on your machine and stay on your machine. No company holds them for you.
- Vex works with real money. On-chain actions - anything written to a blockchain, as opposed to a screen in an app - are irreversible. Once sent, they cannot be undone. By default you approve every transaction before it happens; the one exception is launching your own token, where the launch form you fill in yourself *is* the approval.

**What Vex is not.** It is not a custodian and not an exchange account. There is no support desk that can reverse a trade, no deposit insurance, and no password reset. If you send funds to the wrong place, they are gone.

Vex is preview software (pre-1.0, still evolving - hover the greeting on the welcome screen for the build note, and look for the small version number in the bottom right corner of the start-up, unlock and setup screens). Its market calls are directional research (educated reads on which way things might go), never certainty and never a promise of profit. Verify before moving funds.

## What this costs you

Three separate costs, and they are genuinely separate. None of them is refundable.

| What | Who pays | How much | Where you see it |
| --- | --- | --- | --- |
| The AI model | You, on your own OpenRouter key | Per message; a chat is cents, a long mission is more | Hover the end of a finished reply: that turn's cost in dollars. Your OpenRouter account shows the full bill |
| Network gas | You, in the chain's own coin | Varies by chain and by how busy it is | On the approval card, before you sign |
| The Vex fee | You | 0.25% (25 basis points) of what you spend | Itemised on the approval card, and on every Agent Scan row |

**"Tokens" in a reply's turn line are not crypto tokens.** They are the model's unit of text - roughly, words in and words out. Vex does not keep a running dollar total: the turn line shows that turn's tokens in and out and its cost in dollars, and your OpenRouter account shows the whole bill on your own key.

**The Vex fee, stated plainly.** Vex charges 0.25% on the operations it executes for you: token swaps on any chain (whichever venue it routed through), cross-chain bridges, and pools.fun launches. **Pendle trades carry no Vex fee.** Three rules govern it:

- It is taken on the **input** - the asset you spend, not the one you receive.
- It is charged **only after the operation succeeds**. A failed, reverted, or never-broadcast attempt is never charged. At very small sizes it rounds to zero and no fee is taken at all.
- It is **Vex's own fee**, separate from network gas, from the venue's own protocol fee, and from bridge relayer costs.

**Lighter is the one venue where the fee works differently**, because it is an exchange rather than a pool. There Vex does not send itself a transfer; the exchange deducts Vex's fee from your fill: **0.02% on perpetuals and 0.25% on spot**, on both the maker and the taker side. It only applies to trades that actually fill, and it needs a one-time authorization you approve before your first Lighter order. That authorization is described under Lighter below, and you can revoke it at any time.

The fee goes to the Vex treasury, which the project uses to buy back and burn $VEX - which is why that token's price sits on one line at the bottom of the Portfolio page. You do not need to hold $VEX to use Vex, and Vex will never ask you to.

Read-only actions cost nothing beyond model tokens: quotes, previews, balance reads, research, and every search Vex runs are free. You can always ask Vex "what did that cost?" - every executed move records the exact fee.

## Your keys and your backup

During setup, Vex creates your wallets locally and locks each one in an encrypted keystore (a scrambled file that is useless without a password). The vault (the storage for keys and API credentials) is a safe that only your master password opens. That password lives only in the app's memory while Vex is unlocked - never written to disk, never sent anywhere.

You will be asked for it again after every restart. That is not an error: it is the previous sentence being true.

**The backup, which is the part that matters.** When Vex creates or imports a wallet it also writes a backup archive automatically, and the wallet panel tells you where, with an "Open backup folder" button. The archive holds your encrypted keystores, the vault, and your configuration - everything needed to rebuild this machine somewhere else. The "Open backup folder" button shows right after the wallet is created or imported, so use it then. **Settings → Wallets** also has "Export all wallets" (writes the key files to a folder you choose) and "Restore a full backup", which lists the backups Vex has made.

Three rules:

- **A restore needs both the archive and the master password that sealed it.** If you restore from an older archive, Vex unlocks with *that* archive's password afterwards, and it will tell you so.
- **Store the archive and the password apart.** Together in one place, they are a single point of total loss.
- **"I forgot my password - set up a new vault" is not recovery.** It starts fresh. Funds tied to the old vault come back only from an archive or an exported key you still have.

## What actually leaves your computer

- **Calls to the AI model**, through OpenRouter. Text and tool descriptions go out; your keys never do, and the model never signs anything.
- **Requests to blockchains, trading venues and market-data providers** - price lookups, quotes, token images, web research, and the transactions you approve.
- **The $VEX price ticker**, which keeps polling market APIs in the background so the $VEX line on the Portfolio page is current when you open it, whether or not Vex is working.
- **A version check** against Vex's release server when the app starts, when its window comes back into focus, and every few minutes while it runs. Updates never download or install by themselves: a card in the left sidebar offers Update now, and Restart & install is a second, separate click.
- **One download on the first start** - the local embeddings model (about 330 MB, from Hugging Face). The database and the program that runs the model come inside the app.
- **Crash reports**, and only if you switch them on. They are off by default, carry no personal data, and are stripped before sending.

Your keys, your chat history, the database, your wallet files and Vex's memory never leave.

## How the platform runs

Everything important runs on your own computer:

- The agent engine - the part that thinks and calls tools.
- A Postgres database (a filing cabinet program that keeps sessions, trades, and memories organized locally). It ships inside the app, and Vex starts it, watches it and restarts it on its own; there is nothing else to install.
- A local embeddings model (a small helper that turns text into searchable fingerprints, so memory search works on-device).

Because all of it is local, Vex only works while the app is open. Close it, or let the machine sleep, and a running mission stops making progress until you come back.

To check on the app, click your name at the bottom of the left sidebar. The Runtime row at the bottom of that menu says "Connected" when you are online and setup is finished. "Not ready" means Vex is offline, "Degraded" means setup is not finished, "Connecting" means it is still checking, and "Unavailable" means Vex could not read its own status; see "When something looks wrong".

## Who can move your money, and when

This section stays literal, because it protects your money.

Every session is created with an access level, and it is locked for that session's whole life:

- **Restricted** (the default) - every state-changing action stops and asks you. Nothing moves without your click.
- **Full Autonomous** (labelled "Full access" in the New session dialog, marked in caution amber) - within that session's scope, Vex executes without asking each time. Real money moves without a per-trade confirmation.

### The approval card

In a Restricted session, a fund-moving action pauses the run and shows a card in the chat: the action, the amounts, the destination, the chain, the Vex fee, and a safety verdict.

The card shows exactly the action that will run - the same arguments that get signed, filtered through a fixed list of fields - so it cannot show you one thing and sign another. The safety verdict on it comes from Vex's own stored price-and-safety check, never from anything the model wrote, so a confused or manipulated model cannot disguise what you are approving. If the tool itself changed while the card was waiting (across an app update, say), approving fails safely instead of signing something else.

Approving signs and executes. Rejecting means nothing happens, and you can attach a note saying why.

### The guards around it

- **The price-and-safety check.** Every swap, bridge or Pendle trade must be backed by a matching check taken in the last 15 minutes, from the same venue it will execute on. Missing, stale, mismatched or errored - the trade is blocked rather than sent. This one applies **even in a Full Autonomous session**. "Unverified" is an honest answer it is allowed to give, and a confirmed scam verdict can never be overridden later.
- **Slippage** - the worst price Vex will accept before it walks away, and on a normal trade it is the only thing bounding your loss to the market. Vex uses 1% unless it decides a trade needs more, and it can never go above 10%: a request beyond that is refused by name, never quietly trimmed. You will see the number on the card.
- **Two-step confirm.** High-risk decisions need two clicks: the first arms the button, the second (within 4 seconds) fires. It guards Reject as well as Approve, switching buttons disarms it, and keyboard focus starts on Reject.
- **Expiry.** An unanswered approval auto-rejects after **one hour** - missions and ordinary chats alike. Expired means rejected; nothing executes. The exception is a prepared wallet send, which expires after 10 minutes and takes its approval card with it.
- **The two-step send.** Moving funds out of a wallet is always "prepare" then "confirm": prepare builds and previews the transaction with nothing signed, confirm broadcasts it. This shape survives in Full Autonomous too.
- **Needs you.** The "Needs you" button in the top bar counts every decision waiting on you across all sessions and Studio projects: approvals, and missions that need you to recover, accept a contract or fill in a form. It shows while something waits and steps out of the way when nothing does. If Vex could not read the list it shows "Needs you · ?" with a Retry key instead, so a failed read never looks like an all-clear. Open it and press Review to reach the card.
- **The audit trail.** Every fund-moving attempt - success or failure - is recorded permanently, and you read it on the **Agent Scan** page (the account menu, or the Agent Scan link on the Activity section of the Portfolio page).

Approvals survive an app restart and reappear under Needs you. If you stop a run, its pending approval is auto-rejected and can never be approved later.

### In a Full Autonomous session

The per-action cards do not appear at all - including for transfers out of your wallet, which Vex can send on its own. What still applies: the price-and-safety check, the slippage cap, the two-step send shape, the audit trail, and Stop.

### How to stop

**Use Stop.** The send key turns into a Stop key ("Stop agent" in a chat, "Stop mission" in a mission) whenever Vex can still be stopped - mid-answer, asleep on a timer, waiting on your approval, or holding a form open. Pressing it always takes: the stop is written down first, under a lock, and applied at the next safe point, so it can never land in the middle of a signature; the model call still in flight is cancelled right after.

### The worst case, plainly

Vex can lose your money, and here is how. A token you swap into can go to zero, and no guard prevents that. A fill can come in worse than the quote, up to your slippage tolerance. A swap into a scam token is unrecoverable once signed. An autonomous run can spend everything you allocated to it. Stop-losses, price checks and approval cards reduce risk; none of them guarantees profit. Self-custody means the wins and the losses are genuinely yours.

## Sessions and modes

A session is one conversation notebook. Creating one sets its type and its access level, and both are locked forever once the session exists - to change them, open a new session. Together they form a 2x2 grid:

|  | Restricted | Full Autonomous |
| --- | --- | --- |
| **Agent** | Normal chat; every fund-moving action pauses for your approval card. | Chat where fund-moving tools execute without asking. **No contract bounds this** - see below. |
| **Mission** | Autonomous loop, but every trade still stops for your click. | Vex acts alone within the accepted contract. Real money moves without a per-trade confirmation. |

**Agent** is a plain conversation. Vex may run several tools inside one turn, but the moment it answers in text it stops and waits - "keep going" does nothing by itself. One exception matters: a **Full Autonomous** agent session can park itself on a timer and pick the work back up without you typing, and it resumes on its own after you answer an approval or submit a form it opened.

**Full Autonomous Agent sessions have no contract.** There is no goal, no capital allocation, no stop conditions - nothing but the wallets you attached to that session. Those wallets, and everything in them, are the entire bound. That cell of the grid is the least constrained thing in the product; do not read the mission cell's safety envelope into it.

**Mission** is a contract you both sign, and it freezes while it runs. Setup is a chat where Vex fills a structured draft:

- title and goal;
- the capital source and starting capital;
- which wallets it may use;
- which chains;
- which protocols;
- the risk profile;
- success criteria;
- stop conditions.

When the draft is complete you review and accept it. The app takes a fingerprint of the exact terms, so if the draft changes after you read it your acceptance no longer counts - you re-read and re-accept. Click Start and that run keeps the frozen contract even if you edit the mission later. Starting is always your click; Vex has no tool that starts a run.

During a run your messages do not stop it - they are queued and read at the next safe point. Only real stop conditions end it: goal reached, deadline, capital floor, max loss, no viable opportunity, an emergency stop, or you pressing Stop. One exception: if the run is asleep on a timer, your message wakes it early and becomes its next turn.

**You can also create a session with no wallets attached - a pure research chat where no funds are reachable at all.** For a first session, or for any question you just want answered, this is the right choice.

## A tour of the desk

Three columns on one screen. The left sidebar folds to a thin icon rail on a narrow window, and the vx token in the top bar shows or hides Vex's sidebar on the right.

**Left sidebar - where you are.** "New chat" starts a fresh conversation. Search turns into a field with All / Agent / Mission tabs under New chat (Escape or the Esc key beside the field closes it), and the Missions row opens the Mission tab. Below them are the places you can go: Chat, Missions, Portfolio, Board, Lighter, Studio and Settings. Your sessions are listed by name under Pinned, Today, Yesterday and Older; hover a row to pin or remove it, and double click to rename it. Removing is blocked while a mission has an active or paused run or an approval is waiting - the app says which - and it keeps the history on disk. When a new version is ready, an update card appears above the account row. The account row at the foot opens a menu: Personalize, Memory (when the memory feature is on), Sessions, Agent Scan, How Vex works (this page), Settings, Lock Vex - and the Runtime row at the bottom. On the narrow rail, the Expand key at the top brings the sidebar back, and Chat or Missions opens it on their list.

**Center - the conversation.** With no session open you see Vex above a greeting, the message box below it, and four task rows: "Check wallet balances", "Review the market", "Create a mission", "Analyze BTC 4h". A row only fills the message box ("Create a mission" opens the new mission form instead) and vanishes while you type; nothing sends until you press send. "Analyze BTC 4h" asks for a technical read of the BTC perpetual on Lighter's 4h chart. The Lighter desk is in the left sidebar, and typing "Light it up." and sending it opens the desk too. In a session this column is the transcript: replies stream live, every tool call is a row you can open, a run of six or more finished calls folds into one line, and an approval card appears in the conversation while the message box says "Waiting for approval". Pages - Portfolio, Board, Memory, Settings and the rest - open in this column too, with both sidebars still in place.

**Right - Vex's sidebar.** It shows what Vex is doing and says it in one line, lists anything waiting on you, and shows Kimm in her section; Hide Vex in its corner folds her section to a strip and Show Vex there opens it again, and Settings remembers the same choice as Show Vex. It is open by default in chats, on approvals and on the Memory, Sessions and How Vex works pages and in Studio, and hidden by default on Portfolio, Board, Settings and the Lighter desk; the vx token in the top bar ("Hide Vex" or "Show Vex"), or `Ctrl+Shift+B` (`Cmd+Shift+B` on a Mac), changes that. Your money is on the Portfolio page: the total, Wallets, Balances, Lighter account, Activity and Launchpad, then the $VEX line. Drag a section's handle - or focus it and press Up or Down - to reorder them; the app remembers your order.

### What the states on screen mean

Vex's state is always a small fill and a word, never a colour alone: in the chip in the top bar and in Vex's sidebar. The welcome screen and the start-up screens show her without a word. While she thinks or works, a timer runs beside the word.

| You see | It means |
| --- | --- |
| **Ready** | Nothing is in flight. The word keeps its scope: "This chat: Ready". |
| **Listening** | You are typing in the message box. |
| **Thinking** | Vex is preparing the turn, waiting for the model, or reasoning before it speaks. |
| **Working** | Vex is calling or running a tool, writing the answer, or a mission is running. The live row in the conversation says which step: "Preparing the turn", then "Waiting for the model" once the request is on its way. |
| **Calling …** / **Running …** | The live row names the tool, then runs it. It stays until the result is saved. |
| **Waiting for approval** | Something needs your decision. Click the link on the step to jump to the card, or open Needs you. |
| **Done** | The turn finished and its result is confirmed. The word rests there for a few seconds. |
| **Concerned** | Vex is offline, the provider is limiting requests, or balances are stale. |
| **Error** | A turn failed, or a mission failed or paused on an error. |
| **Sleeping** | You paused it, it parked itself on a timer, or the vault is locked. |
| **Waking up** | Vex is starting; only the start-up screen shows it. |
| **Needs you · N** (top bar) | How many decisions are waiting for you across *all* sessions. |
| **Quote / Requested** | A price was taken, or a trade was sent. Nothing is settled yet. |
| **Pending** / **Submitted, awaiting confirmation** | Broadcast, not yet seen to land. Normal. "Submitted, awaiting confirmation" appears once the row proves something was sent. Rows re-check themselves - about every 5 seconds for the first ten minutes, then every 30. |
| **in mempool** | The healthy pending answer: a node has your transaction and it is waiting to be included. |
| **verification stalled** | Repeated checks could not confirm it yet. Still pending - nothing has failed. |
| **tracking delayed** | The checks themselves have fallen behind. Says nothing about the transaction. |
| **appears superseded** / **superseded** | Another transaction from this wallet reused this one's slot. Vex has stopped tracking it and **the outcome is unproven** - that is not the same as failed, and it does not mean retrying is safe. The row reads "Status unknown" with the ink cross, never red. |
| **Status unknown** | Vex cannot currently establish what happened: its checks could not conclude, fell behind, or another transaction took the slot. It is never shown as Failed, because nobody knows that. |
| **Confirmed** | Settled and seen on-chain. |
| **Failed** | The attempt failed. Amounts are deliberately not shown, because they did not happen. |
| **Refunded** | A bridge did not complete and the funds came back to the origin chain. |
| **in flight - no token address yet** (My Launches) | Your launch was broadcast and no token address is proven yet. Vex will not invent one. |

## Vex Studio

Studio is the second shell inside Vex, for people who already work with a coding agent such as Claude Code, Codex CLI, Gemini CLI or Cursor. Click **Studio** in the left sidebar (Chat takes you back; inside Studio, `Ctrl+Shift+A`, or `Cmd+Shift+A` on a Mac, does too) and Vex becomes a workspace: your projects and a file explorer in the left sidebar, a terminal running real shells in tabs and a file viewer with syntax colouring in the middle, a "This project" block in Vex's sidebar, and one search box that finds projects and files together. Up to four projects stay open at once, each keeping its terminal and its expanded tree; a fifth asks you to close one first. Vex always opens on Chat with the full sidebar, never in Studio; after you close and reopen it, click **Studio** and you land back on the same project, the same file tab and the same terminal.

**What a project is.** A folder under `~/Vex/projects` (you can move that root in Settings before the first project exists), plus a scope you control: a **permission**, `restricted` or `full`, and one EVM wallet and one Solana wallet, or none. Restricted means every read runs freely and every fund-moving call stops at an approval card in Vex. Full means those calls run without a card, the same deliberate autonomy a Full Autonomous session has. No wallet selected means no wallet at all; nothing falls back to your primary one.

**How your agent connects.** When you add a project, Vex writes one small config entry into the repository for each coding agent you tick, pointing at `vex-mcp`, a tiny bridge program that ships with Vex. It also writes four project files: `AGENTS.md` and `.vex/vex-guide.md` (the instructions every agent reads), `CLAUDE.md` (two import lines) and `.vex/protocols.md` (the tool reference). Vex verifies each file before it writes, never deletes one, and reports a file you edited as drift instead of overwriting it. Thirteen of the fifteen agents on the roster get a working setup today; Cline and Warp are named as unsupported because they only read a machine-wide file Vex will not touch.

**What the agent can do.** The same 213 tools the Vex agent uses, over MCP on your own machine: balances, research, quotes, swaps on KyberSwap and Uniswap, bridges, Pendle, Morpho, Jupiter, Virtuals, pools.fun launches, Lighter perpetuals and spot trading, and plain transaction signing. Twenty-nine load at once; the rest are found by a read-only search. The Vex fee is the same 0.25% and it is printed on the card you approve. What never leaves the app: your keys, your memory, missions and the session-only tools.

**Approvals from Studio.** A restricted project's fund-moving call waits for you on the ordinary approval card, for up to one hour, while the agent is told every two seconds that a person is deciding. Approve, reject or let it expire; the agent hears exactly one of seven named outcomes, each saying whether anything moved. What you approve is bound to the card you read: change the project's wallet or permission while a card waits and the card is refused; even an already-approved action is re-checked at the last moment and refused if the scope moved. Locking Vex closes the door for every connected agent and cancels what was waiting.

**When it does not connect.** Studio only works while Vex is open and unlocked. If your agent says the Vex tools are unavailable, unlock Vex and try again. The bridge never retries and never guesses: it prints one sentence and exits with a code that names the problem (locked, unknown project, at capacity, wrong version, nothing listening). Copy the connection command Vex shows for the project rather than typing one.

| Studio limits | |
|---|---|
| Connected agents | 16 at once, 4 more mid-handshake |
| Calls waiting on a card | 32 |
| Approval window | 1 hour, shorter if the action itself expires sooner |
| Projects kept open | 4 |
| Roster | 15 agents, 13 wired |

## What Vex can do

Vex reaches real venues under their real names. Read-only calls run freely; anything that moves funds goes through the approval system above unless the session is Full Autonomous.

### Chains at a glance

| Where | What Vex can do there |
| --- | --- |
| Ethereum, Base, Arbitrum, Optimism, Polygon, BSC, Avalanche, Linea, Mantle, Sonic, Berachain, Ronin, Unichain, HyperEVM, Plasma, Monad, MegaETH, Robinhood Chain | Swap, via KyberSwap (18 chains) |
| Ethereum, Base, Arbitrum, Optimism, Polygon, BSC, Robinhood Chain | Swap directly on Uniswap pools, an equal-standing venue next to KyberSwap (7 chains) |
| Ethereum, Optimism, BSC, Base, Arbitrum, Mantle, Sonic, HyperEVM, Berachain, Monad, Plasma | Pendle yield trading (11 chains) |
| Ethereum, Optimism, Unichain, Polygon, Monad, HyperEVM, Robinhood Chain, Base, Arbitrum | Morpho variable-rate lending (9 chains) |
| Solana | Swap, lend, borrow, prediction markets, via Jupiter |
| Robinhood Chain | pools.fun launches, fee claims and launchpad research |
| Ethereum (Lighter Core), Robinhood Chain (Lighter) | Perpetuals and spot trading on the Lighter exchange, funded from your own wallet |
| More than forty chains, list fetched live from the bridge's own registry | See balances; bridge between them |

### ![Uniswap](/protocols/uniswap.png) Uniswap
One of the oldest token-swap exchanges on Ethereum-style ("EVM") chains. Vex quotes and executes swaps directly on-chain, on Uniswap V2 and V3, with no aggregator in between. It is an equal-standing swap venue next to KyberSwap: KyberSwap is usually the better first choice because it aggregates many exchanges, and Uniswap is the pool itself, for when the aggregator cannot serve a pair, its quote fails, or you ask for Uniswap. Each venue gets its own fresh quote and its own approval. Example: "Swap 0.1 ETH for USDC on Uniswap."

### ![KyberSwap](/protocols/kyberswap.svg) KyberSwap
An aggregator: it shops 18 EVM chains for the best swap price, so it is usually the better first choice for a swap - quotes, execution, and basic token-safety checks. Uniswap is Vex's equal-standing on-chain swap venue for when the aggregator cannot serve a pair or you want the pool itself. Every attempt, pending or confirmed or failed, is recorded with its transaction hash (the receipt id you can look up on a block explorer). Example: "Swap 250 USDC for ETH on Base."

### ![Jupiter](/protocols/jupiter.jpg) Jupiter
The main swap router on Solana. Vex swaps Solana tokens, looks up prices, searches tokens, deposits into and withdraws from Jupiter Lend - it can even borrow against a position - and it can both browse **and trade** Jupiter Predict prediction markets, buying, selling, claiming and closing. Everything except the reads moves real money and goes through approval. Example: "Put half my SOL into USDC."

### ![Pendle](/protocols/pendle.jpg) Pendle
A protocol that splits a yield-bearing token into two: a principal part (**PT**, the principal token) and a yield part (**YT**, the yield token). Vex trades PT and YT, manages LP positions ("liquidity provider" - supplying both sides of a pool and earning from its trades), and claims yield, on 11 chains. Pendle positions can be term-locked; when they are, the approval card says so and names the date. **Pendle is the one venue with no Vex fee.** Example: "Scout Pendle yields and show me the best fixed rates."

### ![Morpho](/protocols/morpho.jpg) Morpho
Variable-rate lending on 9 EVM chains - the opposite shape to Pendle. A rate here floats with demand and never expires, where Pendle locks a fixed rate until a maturity date. Vex screens two things: **markets** (one asset borrowed against one collateral, which you pick yourself) and **curated vaults** (you hand one asset to a curator who spreads it across markets for a fee). It always reads the detail before recommending anything, because only the detail call returns bad debt, the oracle price and the real liquidity. Vex can **deposit into and withdraw from a vault**, and on a market it can **supply and withdraw collateral, borrow and repay**. Every one of those is quoted first: the quote prices that exact amount, names the approval you would have to give, and commits nothing - the execution refuses to run without a fresh one. Depositing into a vault, supplying collateral and repaying each send an approval bound to exactly that amount and then the operation, two transactions behind one confirmation; borrowing and withdrawing collateral are a single direct call with no approval leg at all. Supplying collateral and then borrowing against it are **two separate operations**, each with its own quote and its own confirmation, and Vex never holds standing authorization between them. What keeps that gap safe is the order: collateral goes in before debt comes out, and debt is paid down before collateral comes back out. Vex also refuses to sign anything projected to leave your health factor under 1.25 - a safety buffer taken before signing, not a guarantee the chain enforces, since the price can still move before the transaction lands. **Vex can also claim your Morpho rewards**: one transaction sweeps what has accrued on a chain, and it needs no quote because a claim has no price to agree. Example: "Where can I park 500 USDC on Base at a decent rate?"

### ![DexScreener](/protocols/dexscreener.jpg) DexScreener
A market-data service - read-only, no funds move. Vex pulls pair and token analytics, trending tokens, and current prices across many chains, fetched fresh each time it looks. Example: "What memecoins are trending in the last hour?"

### ![Khalani](/protocols/khalani.svg) Khalani
An intent bridge: you say what should move where, and Khalani works out the route across EVM chains and Solana. Example: "Bridge 500 USDC from Ethereum to Solana" - you never pick the route yourself.

### ![Virtuals](/logo/virtuals.svg) Virtuals
A launchpad (a site where new tokens are first offered) for AI-agent tokens. Vex uses it read-only, to discover new launches. Example: "Any interesting new agent tokens on Virtuals this week?"

### ![pools.fun](/protocols/pools.jpg) pools.fun
The launchpad on Robinhood Chain. There is no bonding curve and no graduation moment. At launch the whole token supply goes straight into a SushiSwap V3 pool and the position is locked there permanently, so the token trades in a real pool from its first block. Every pool charges a 1% fee of its own. Two launchers share this chain, so Vex always says which one a token came from, and it identifies tokens by address - symbols are not unique and copycats are common.

- **Research** costs nothing: Vex browses and screens the launchpad, searches by name or symbol, pulls price candles, deep-reads a single token, and lists the launches made from your own wallet.
- **Launching** uses the pools.fun gateway, and Vex never signs what the gateway hands it on trust. It decodes the transaction first and checks it line by line against what you asked for: the name and symbol, the paired asset, the deployment fee against the contract's own current bounds, the prebuy amount, and the destination. Anything that does not match is refused rather than signed.
- **The launch form has two steps, and the second one is the approval.** Step one takes your inputs and comes back with the finished picture: the token address the launch will actually produce, the fee recipient resolved to a real address, and every cost broken out (deployment fee, your prebuy, the Vex fee, and a gas bound). Step two is the Deploy click, and it authorizes exactly that picture. If anything moves in between, such as the deployment fee changing, you are taken back to step one rather than deploying against numbers you never saw.
- **Pairing and prebuy.** A token is paired with WETH or USDG. Tokenised stocks are not offered: they are not launchable on this factory today, and Vex hides an option it cannot honour. A prebuy, where you buy some of your own token in the same transaction, is optional.
- **Who receives the trading fees.** When Vex launches on its own, the fee recipient is always your session wallet, and the agent has no way to name a different one. Only the form you fill in yourself can change it, to an address or an X username, and the resolved address is shown for you to confirm before Deploy.
- **Claiming** collects the trading fees your locked position has earned. They arrive as two amounts, your own token and the asset it is paired with, and Vex simulates the claim first so the approval card shows both before you agree to it.
- **Trading a pools.fun token needs no new venue.** Because the token sits in an ordinary Sushi V3 pool, Vex quotes and trades it through **KyberSwap** with the usual approval card, and researches the pool itself on **DexScreener**.
- Prices, market caps and volumes from the launchpad's own feed are for reading, not for deciding - the number you approve always comes from the trading venue's quote.

### ![Lighter](/protocols/lighter.svg) Lighter
An order-book exchange for **perpetuals** (a contract that tracks an asset's price with no expiry date) and spot, running as two separate venues: **Lighter Core**, which settles in USDC on Ethereum, and **Lighter on Robinhood Chain**, which settles in USDG. They are two different accounts with two different balances, and Vex never mixes them up or moves money between them on its own.

**What you can do.** Read markets, order books, recent trades, candles and your own positions and order history; preview an order before committing to it; place market, limit and reduce-only protective orders; attach one stop-loss and one take-profit to an existing position as a single linked pair; cancel one order, change one order, cancel everything at once, or close a position fully. On the account side Vex can deposit from your wallet, withdraw, and claim a completed withdrawal. Example: "Show me my Lighter positions and what a 0.1 ETH long would cost."

**Getting set up takes three approvals, once.** Trading on Lighter needs a funded exchange account, a trading key, and a fee authorization. Vex walks you through all three, and each one is its own approval card you read and accept: a **deposit** from your own wallet into your own Lighter account, a **trading key** that Vex generates locally so it can sign your orders, and the **fee authorization** below. Nothing is done in the background and no step is bundled into another.

**Vex never holds your exchange key outside the vault.** The Lighter trading key is generated on your machine and stored in your encrypted vault, exactly like your wallet key. It is decrypted only inside Vex's privileged process at the moment it signs an order you already approved. It never appears in a tool result, in a log, in the database, or in anything the model can read.

**Every order needs your approval, every time.** The fee authorization is not permission to trade. Each order, each cancel, each change, each close, each deposit and each withdrawal raises its own approval card with the exact market, side, size, price and account on it, and Vex re-reads the live market and your live position immediately before signing. If anything moved, it refuses rather than sending a different order than the one you agreed to.

**The fee authorization also changes your account tier, and here is why.** Lighter charges Vex's fee itself rather than letting Vex send a transfer, so it needs a standing authorization naming the rate: 0.02% on perpetuals and 0.25% on spot, maker and taker. From September 14, 2026, Lighter refuses trades carrying an integrator fee from a **Standard** account, so the same approval also upgrades your account: to **Plus** on Lighter Core, and to **Premium** on Robinhood Chain, which has no Plus tier. The card shows the exchange's own fees before and after the change next to Vex's, and states that the change applies to that wallet's Lighter account and its subaccounts. This is a real change on Lighter's side, not a Vex setting: Vex does not switch it back, you can change the account type yourself in the Lighter app, an upgrade takes effect immediately, and a downgrade is allowed once 24 hours have passed since the last change. The authorization runs for ten years and **you can revoke it at any time**; revoking stops future fee-bearing orders and cannot change an order already submitted.

**What Vex will not do here.** TWAP orders, one-triggers-the-other and one-triggers-one-cancels-other brackets, and opening a position with protection attached in the same step are not supported and are not faked. Vex says so instead of approximating them. A deposit is also never treated as done from the settlement-chain receipt alone: Vex waits for Lighter's own evidence that the exact transaction was credited.

### ![Relay](/protocols/relay.png) Relay bridge
A bridge that needs no account or key of its own - that is all "keyless" means here. It still moves your money with your wallet's signature, and it still asks for your approval. Used for certain cross-chain moves.

### X/Twitter research
Read-only research over public tweets, users, and searches - sentiment and news. Vex cannot post, DM, or act on your social accounts. Text-only entry - no bundled logo.

## Inside Vex's toolbox

**What Vex can reach.**

- **Wallet operations** - balances on every chain Vex can reach (more than forty today, from the bridge's own live registry, plus local chains like Robinhood Chain), and the two-step send described under approvals.
- **Chain reads** - on-chain lookups for research and portfolio visibility.
- **Web research** - general internet search for anything outside the built-in venues.

**What runs by itself.**

- **Autonomy timers** - Vex can deliberately sleep and wake when a price or time condition hits, checked every couple of seconds in the background. This works in missions and in Full Autonomous agent sessions alike. It only runs while the app is open.
- **Mission tools** - filling in the mission draft, and stopping a run when a stop condition is met. Starting a run is always your click, never Vex's.

**What keeps the record and the conversation.**

- **The activity record** - the log of what actually executed. It feeds the Activity section of the Portfolio page and the Agent Scan page, which always agree because they read the same source. History from before this record existed no longer appears there.
- **Memory tools** - proposing lessons and searching past ones (see "How Vex learns"), plus a separate search over this conversation's own archived messages once a long chat has been compacted.
- **Compaction** - when a conversation nears the model's limit, Vex archives older messages and writes a summary so it can keep going. Nothing is deleted; old messages move to an archive and become searchable session memory. Near the limit Vex also stops itself from making fund-moving calls until a compaction has happened, so it cannot trade "blind" - quotes and previews still work throughout, and while a summary is being prepared its full tool set comes back. If a summary is ready early you may see an Apply button.

And the part that makes it feel effortless: **Vex finds its own tools.** It searches its own catalog, pulls the full instructions for the ones it picked, and from then on calls them by name like any other tool. You describe intent - "bridge some USDC to Solana" - and Vex works out the venue, the chain and the exact call. You never memorize tool names or pick a protocol from a menu.

## How Vex learns

Vex keeps a memory - a notebook of lessons. **You do not have to do anything here**; it maintains itself.

Vex cannot write into it directly. It can only suggest a lesson, which passes through filters (recognized secrets are refused outright, suggestions made mostly of live prices and balances are refused, duplicates strengthen the existing lesson instead of piling up) and then an AI judge that scores the evidence - so yes, a proposed lesson is text that goes to the model, like everything else in a conversation. Only survivors become long-term memory. Every new lesson starts on probation: Vex can still draw on it, but it carries less weight than a confirmed one until a second confirmation (a later suggestion that matches it) matures it.

Lessons age. Trade, strategy and risk lessons fade over weeks unless they are confirmed again; other kinds, such as a preference, do not fade. Nothing is ever deleted - faded lessons are benched, still searchable, and can earn their way back.

One honest limitation: lessons drawn from trades are **not** re-scored against how those trades actually turned out. That automatic correction was removed and is being rebuilt. Treat a trade-derived lesson as Vex's read at the time, not a verified outcome.

Most important: memory is advisory only. A memory only ever reaches Vex as text it reads while thinking. Sizing, approval and signing run on separate paths that never read the memory store - so a lesson can shape what Vex considers, but it cannot size a trade, approve one, or sign anything. The Memory page (account menu → Memory) lets you inspect all of it, read-only.

## Personalize

In the account menu, Personalize is where you tell Vex about yourself: what to call you, what your work looks like, the tone you want (and a few style traits), how bold or careful its ideas should sound, and any standing instructions. These shape how Vex talks to you. They never loosen safety or approval rules - those are separate on purpose.

## Common questions

### How much money do I need to start?
Nothing for a research session with no wallets. For a first real trade: enough of the chain's native coin to pay gas, plus whatever you are actually swapping. Start with an amount you would not mind losing entirely.

### Why did I receive less than the quote said?
Three things, in this order: network gas, the 0.25% Vex fee, and slippage - the market moving between the quote and the moment your transaction landed. All three are visible before you sign: gas and the fee on the approval card, slippage as the tolerance number on the same card.

### Does Vex trade while my computer is off?
No. Everything runs locally, so a mission only progresses while the app is open and the machine is awake. Come back and it picks up where it stopped.

### Can I undo a trade?
No. Before signing, Reject costs nothing. After broadcast there is nothing to undo - that is what "irreversible" means. What you *can* do is Stop, which prevents the next action.

### What happens if I walk away from a pending approval?
It auto-rejects after one hour and nothing executes. A prepared wallet send expires sooner, after 10 minutes. In a mission, the run resumes from the rejection and decides what to do next under its own contract.

### What if Vex says something wrong?
It can. Trust the approval card, not the chat text: the card carries the arguments that will actually be signed, and its safety verdict comes from Vex's own check rather than the model. For anything already executed, open Agent Scan and follow the explorer link - a block explorer is a public website that shows the chain's own record, and it is the one source neither Vex nor the model can influence.

### Why is there a $VEX price on my Portfolio page?
Because the 0.25% fee you pay funds the treasury that buys back and burns that token. You are not required to hold it and Vex will never route you into it.

### Do I need my own AI subscription?
Yes - an OpenRouter key with credit on it. That bill is yours: each finished reply shows its own cost when you hover its end, and your OpenRouter account shows the whole bill.

## When something looks wrong

### The Runtime row isn't "Connected"
"Not ready" means Vex is offline, so check your connection. "Degraded" means setup is not finished, so some things will not work yet. "Connecting" is Vex still checking and clears by itself. "Unavailable" means Vex could not read its own status: use Restart runtime under Settings > Local runtime, or restart the app - the database and its data are on your disk and survive both.

### A transaction has been pending for a long time
That is often normal - a busy chain can take a while. The row keeps re-checking itself and will tell you what it knows: "in mempool" means a node has it, "verification stalled" means the checks have not concluded and nothing has failed. If it ends up as "Status unknown" with the note "superseded", another transaction from the same wallet used its slot: Vex stopped tracking it and the outcome is unproven. Look it up on the explorer before assuming anything, and do not retry blind.

### Vex says it can't execute because the conversation is nearly full
It is compacting first, on purpose, so it does not act on a half-remembered conversation. It resolves itself within a turn or two and you need do nothing.

### A swap failed and the message mentioned slippage
The price moved more than the tolerance allowed, so Vex walked away instead of taking a worse fill. Usually this costs nothing - the refusal happens before signing. Ask for the trade again with more tolerance if you accept the worse price; Vex will never go above 10%.

### A mission stopped early
Look at the stop reason: goal reached, deadline, capital floor, max loss, no viable opportunity, emergency stop, or your own Stop. The contract is frozen per run, so to change the terms you edit the mission and start a new run.

### I closed the app during a mission
Nothing was lost and nothing kept running. Reopen, unlock, and the session is where you left it; pending approvals reappear under Needs you.

### I forgot my master password
There is no reset. Restore from a backup archive whose password you still have. If you have neither, the funds in those wallets are not recoverable by any means.

## Words you'll see

| Word | What it means here |
| --- | --- |
| on-chain | Written to a blockchain, as opposed to shown in an app. Irreversible. |
| gas | The fee a chain charges to process your transaction, paid in that chain's own coin. |
| native token | That coin - ETH on Ethereum and Base, SOL on Solana. You need some to do anything. |
| slippage | How much worse than quoted a fill may be before Vex refuses it. Default 1%, hard cap 10%. |
| basis points (bps) | Hundredths of a percent. 25 bps = 0.25%. |
| quote | A priced route with a short shelf life. Vex requires one no older than 15 minutes to execute. |
| EVM | "Ethereum-style" chains that speak the same language as Ethereum - Base, Arbitrum, Polygon and the rest. |
| PT / YT | Pendle's principal token and yield token - the two halves of a split yield-bearing asset. |
| LP position | Liquidity provider: supplying both sides of a pool and earning a share of its trading. |
| bonding curve | A formula that sets a new token's price directly from how much has been bought. |
| launchpad | A venue where new tokens are first offered. |
| block explorer | A public website showing the chain's own record. The way to check Vex independently. |
| transaction hash | A transaction's unique id - what you paste into an explorer. |
| tokens (model) | Units of text the AI reads and writes. Not crypto tokens. |
| self-custody | You hold the keys. No company can help you, and none can take it from you either. |

## Tips and gotchas

- Session type, access level, and wallets are locked at creation. Wrong pick? Open a new session.
- In Agent sessions, a text reply ends Vex's turn. Send the next instruction to continue.
- Check Needs you in the top bar when several sessions are open - an approval may be waiting where you aren't looking.
- The most useful sentence you can type is "what did that cost me?" - Vex can answer it exactly, from the record.
- Stop-losses, price checks, and approval cards reduce risk; none of them guarantees profit. Self-custody means the wins and the losses are genuinely yours.
