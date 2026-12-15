Release 024 · December 2026 · Current

# VEX v0.5.0

## Your model. Your limits. *Your Vex.*

The biggest VEX since launch. Run the agent on the model you already pay for: Claude, GPT and Gemini, straight from Anthropic, OpenAI and Google. Give it Full access and decide exactly how much it may spend on its own, per trade and per day, with one key to pause it all. Unlock with a touch, and see every chat at once: the ones working, the ones waiting for you, and the ones with something new to say.

Around it, every screen is rebuilt on one design: dark, square, ruled, with one blue key per view. Kimm takes over from K2. She lives in a panel at the top right and in a small circle in the header, and she comes alive while you work. When a decision is yours, the header tells you once, with a real count.

And there's more: a new Models page and model picker, Change password, a notification when VEX needs you, a Portfolio chart, an audit log of everything that changed in your account, a profile picture, questions with options, your name and time zone, Lighter markets and any wallet on your watchlist, the whole market on one page, and a PnL card for a Lighter position.

Nothing here weakens a money decision. On every approval card, Approve still takes two presses, Reject still has the first focus, and nothing that is signed has changed.

This release covers the work merged after **0.4.3**.

**1,109 commits · Your own keys: Anthropic, OpenAI and Google · Spending limits and Pause all · Touch ID and Change password · Notifications when VEX needs you · A new look · Kimm, animated · Chats that show what they are doing · Audit log · Questions with options · Followed wallets · Market overview · PnL cards · Nine database migrations, applied on first launch**

---

## 01 · Your own keys
### Bring the key you already have.

![Settings · Models on the Own key side: Anthropic as the default key, OpenAI and OpenRouter, all verified, and Add key with the provider menu open](https://raw.githubusercontent.com/Vex-Foundation/Vex/59f2b13ba4ae0058a33b63bfde86537f1153fb8e/vex-app/docs/release/v0.5.0/0.5.0-models-own-keys.jpg)

**01 · Anthropic, OpenAI and Google, direct.** Bring a key straight from **Anthropic**, **OpenAI** or **Google Gemini** and VEX talks to Claude, GPT or Gemini directly, with no middleman in between: Claude and Gemini through each provider's official SDK, GPT through OpenAI's own API. Streaming, tools, Claude's prompt caching and each model's reasoning levels all work on your key.

**02 · And the providers you already use.** **DeepSeek, Groq, Mistral and xAI** sit next to OpenRouter. **Ollama** and **LM Studio** run a model on your own computer, with no key and nothing leaving your machine for the model. **Custom** takes any OpenAI-compatible address: https only, plain http only for `localhost` and `127.0.0.1`.

**03 · Settings, Models.** The Inference tab is now **Models**: a switch between **Vex Inference** (recommended) and **Own key**. The Vex Inference side shows your connected wallet, your balance and a **Quick top-up** with $5, $10, $25 or Max. The top-up still goes through the same deposit approval card, two presses as before.

**04 · Several keys, one default.** Save as many keys as you like. Each row shows its provider, its model, the last four characters of the key and whether it is verified. The **default** answers first. Make another the default, check it again or remove it from its menu.

**05 · When a key fails.** If the default refuses a turn before anything is charged (a revoked key, no credit, a rate limit, the provider down), the next verified key answers, and the turn says so. A call that may have been charged is never sent again.

**06 · Fallback.** Turn on **Use the built-in model when my keys fail** and, when every key fails, the chat continues on Vex Inference, paid from your VEX balance. It is off by default. Missions never switch.

**07 · Checked before it's saved.** **Check key** makes one real call to the provider before the key is saved, so a wrong key or address tells you right away instead of in the middle of a chat.

**08 · Your key stays yours.** Keys go into your vault, the same place as your wallets, and are sent only to the provider you picked, never in an address and never to anyone else. Key shapes are scrubbed from every log.

**09 · Honest costs.** Context sizes and prices come from a models.dev snapshot dated 7 December 2026, including Claude's and Gemini's long-prompt prices. A model with no known price shows **Cost unknown**, never $0, and usage totals count those requests beside the priced total.

## 02 · Spending limits
### Full access, with a ceiling.

![Settings · Spending: Per trade $100, Per day $500, the last 24 hours, Pause all, and PAUSE ALL in the header](https://raw.githubusercontent.com/Vex-Foundation/Vex/59f2b13ba4ae0058a33b63bfde86537f1153fb8e/vex-app/docs/release/v0.5.0/0.5.0-spending-limits.jpg)

**01 · Two limits you set.** In Settings, **Spending**: **Per trade**, $100 to start, and **Per day**, $500 over the last 24 hours. Above either one, VEX stops and asks with the usual approval card, and a mission pauses until you decide. A line shows how much VEX has spent on its own in the last 24 hours.

**02 · Pause all.** One key in the header stops every trade VEX would make on its own, at once. It reads **PAUSED · RESUME** until you turn it back on.

**03 · Only you can loosen them.** Lowering a limit or pausing takes effect at once. Raising a limit, turning one off or resuming asks for your master password or Touch ID. VEX itself can never change your limits, and every change is in the Audit log.

**04 · When in doubt, it asks.** If VEX can't price an action before it runs, it asks you. Closing a position, cancelling an order, reduce-only orders, OCO protection legs, and withdrawals or claims to your own wallet never count against a limit, so VEX can always reduce risk. A token launch has no approval card, so in Full access a launch over a limit is refused and points you to the launch form.

**05 · Shown before you start.** The first time you choose Full access, for a chat or a Studio project, VEX shows you the limits to confirm.

**06 · Practice means practice.** If VEX asks for a practice run of something that can't do one, it is refused and nothing is signed, in every mode, instead of quietly running for real.

Limits cover what VEX does on its own in Full access. Anything you approve on a card, and anything you do yourself on the Lighter desk or a deposit screen, is yours and never counted.

## 03 · Touch ID and your password
### Just touch.

![The lock screen: Touch ID or your password, with the fingerprint in the password field](https://raw.githubusercontent.com/Vex-Foundation/Vex/59f2b13ba4ae0058a33b63bfde86537f1153fb8e/vex-app/docs/release/v0.5.0/0.5.0-touch-id-unlock.jpg)

**01 · Unlock with a touch.** Turn on **Unlock with Touch ID** in Settings, Vault (Windows Hello on Windows). On a Mac the lock screen listens quietly, with no popup: touch the sensor and you're in. On Windows, Windows Hello opens its own dialog by itself. Type your password once after each launch, and Touch ID does the rest.

**02 · Confirm with a touch.** Raising a spending limit works the same way, with the fingerprint right in the password field.

**03 · Five tries.** After five failed touches, Touch ID steps aside until you use your password. If your fingerprints change, it switches itself off and tells you why. When you change your password, Touch ID moves over to the new one by itself (Windows Hello asks you to set it up again).

**04 · A recovery code.** Settings, Vault can show you a recovery code, once, to write down and keep offline. If you forget your master password, **I forgot my password** takes the code, opens your vault and asks for a new password. Your wallets, chats and settings stay. Keep it like a seed phrase: anyone with the code and this computer can open your vault.

**05 · Change password.** Settings, Vault now has **Change password**, with the same rules as setup. It re-seals the vault and every wallet's keystore, and survives being interrupted halfway. It is refused while anything could still sign, and offers a fresh backup when it's done. A wallet backup made before the change still restores with its old password.

**06 · Asked at setup.** A new vault asks you to save its recovery code and type its last group back, so the code is written down before you need it.

**07 · A tip, once.** When this computer has Touch ID or Windows Hello but you haven't turned it on, one quiet line under Unlock says where to.

## 04 · The model picker
### Every model, one menu.

![The model picker on an Anthropic key: search, prices per million tokens, and the reasoning levels](https://raw.githubusercontent.com/Vex-Foundation/Vex/59f2b13ba4ae0058a33b63bfde86537f1153fb8e/vex-app/docs/release/v0.5.0/0.5.0-model-picker.jpg)

**01 · Know what you're running.** The composer's model key shows the maker's mark and the model's name, like `claude-sonnet-5-5` with Anthropic's mark. Press it for the picker.

**02 · Everything in view.** Search at the top, then the models: **Default** first, then grouped by maker, each with its context size, input and output price per million tokens, and its reasoning level.

**03 · Reasoning lives here.** Under the list, **Reasoning for** the chosen model offers only the levels that model has, its default marked.

**04 · Each chat picks its key.** The source at the top of the picker is a switch: **Run this chat on** your default key, any other verified key, or Vex Inference. The list follows the key you choose. A key that failed its check is shown but can't be chosen, with the reason.

**05 · Checked before it runs.** VEX checks the chosen key and model before the message goes out. If a key was removed or stopped working, the chat runs on your default and tells you why. Missions keep the model they were accepted with.

**06 · Manage keys.** The foot of the picker opens Settings, Models.

**07 · Choose before you start.** The new-chat screen has the picker too, so you can pick a model before the first message.

**08 · Long lists, kept short.** A source with more than 30 models shows a short list first, then **Show all N models**. A provider you have no key for shows **Connect**. Models that only run in batches or only make images are left out.

## 05 · The new look
### One design, every screen.

![The main window: chats on the left, the conversation in the middle, Kimm's panel at the top right](https://raw.githubusercontent.com/Vex-Foundation/Vex/59f2b13ba4ae0058a33b63bfde86537f1153fb8e/vex-app/docs/release/v0.5.0/0.5.0-new-look.jpg)

**01 · Square and ruled.** Square cells cut by fine rules, Be Vietnam Pro for words and Roboto Mono for figures, caps labels, and one blue key per view: the one thing you are most likely to press. Status words come in green and red with a pattern too, so colour never carries the meaning alone.

**02 · The room.** Your chats are on the left. The conversation sits in one wide column in the middle. Kimm's panel is at the top right: her portrait, what she is doing and for how long, this chat, Needs you with a **Review** key, your missions and **Open activity**. Hiding her panel never moves a card that is waiting for you.

**03 · One composer.** One framed box holds the field, the model picker, AI permission, the funds note, the context meter and Send. When a money card waits, its decision band takes the composer's seat, and Send steps down to an outline so the card's key is the one that stands out.

**04 · Pages with a name.** Portfolio, Agent Scan, Watchlist, Memory, Vex Inference funds and Settings now share one page kit. Every page shows its title and a line saying what it is for, in a centred column up to 1440 wide. A refresh that fails keeps the last figures on screen with **Retry**.

**05 · A quieter chat.** Your message is the bubble alone. The day line appears only in a chat that spans more than one day. Keys under earlier answers take no room until you hover. The agent's trace says **Thinking** while it works and **Thought** when it is done.

**06 · The lock screen.** Kimm on her field on one side, your master password on the other. The wake, system check, migrations and setup wizard use the same stage.

**07 · The account menu.** Your account cell at the foot of the chats column opens a menu that rises inside the column: one-line rows, **Lock Vex** with its shortcut on keycaps, and the runtime at the foot.

**08 · Short windows.** Under about 820 pixels tall, the chats column folds its navigation to one row.

**09 · Wide windows read bigger.** On a wide screen, chat text and cards scale up, to one and a half times at most.

**10 · Code you can use.** Code blocks get a bar that stays in view, with **Wrap** and **Copy**.

**11 · Missions say what's next.** A mission shows its next step as a bar with one key: **Review & accept contract**, **Start mission** or **Renew mission**.

**12 · Settings, tidied.** Preferences is now four groups: Appearance, Chat, Notifications and Studio, with fuller help behind **More**. No setting was lost. Tools (MCP) puts **Add a server** first.

**13 · Studio remembers.** Studio reopens the project you had open last.

Dark only: the light theme and the System choice are gone. See Before you update.

## 06 · Kimm
### She moves now.

![Kimm's panel and her header circle showing NEEDS YOU while a swap waits](https://raw.githubusercontent.com/Vex-Foundation/Vex/59f2b13ba4ae0058a33b63bfde86537f1153fb8e/vex-app/docs/release/v0.5.0/0.5.0-kimm-needs-you.jpg)

**01 · Animated.** Kimm's figure is now a live Live2D model. She blinks and moves on her own, follows your pointer with her eyes, smiles when it rests on her panel, and reacts when you click her. On the lock screen she's livelier still.

**02 · A circle in the header.** The header's VEX cell is now her 46 pixel circle. Press it to show or hide her panel. While she thinks it carries a thin ink ring, and the word **Thinking** says so too.

**03 · She tells you when it's your turn.** While a decision waits, her circle shows **NEEDS YOU** in reversed type.

**04 · She sleeps when you can't see her.** The animation stops when she is off screen, when the window is hidden or locked, and when her panel is closed. At rest she runs at 30 frames a second. With reduced motion or Save-Data turned on, she stays still. On a lighter computer (under 4 GB of memory or 4 processor cores, or without WebGL2) she stays still too.

**05 · On the lock screen.** She says hello, leans in while you type your password, looks away while it's shown, and shakes her head at a wrong one. She gets sleepy after 45 seconds and is calmer between 22:00 and 06:00.

**06 · A new shortcut.** **Cmd+Shift+B** (Ctrl+Shift+B on Windows and Linux) shows or hides her. The old Cmd+Shift+Period still works in this release only.

## 07 · Needs you
### A count only when it counts.

**01 · Said once.** The header shows how many decisions wait for you: 1, 2, 3. When nothing waits it reads just **NEEDS YOU**, with no zero. While her circle shows the plate, the header cell shows only the figure, so the words aren't on screen twice.

**02 · A band when it's out of sight.** If a decision waits somewhere you can't see it (another chat, a page, with her panel closed), a **Needs you** band appears from 1024 pixels wide, in the main window and in Studio. Its **Review** key opens the Needs you page at that item. The band never approves or rejects anything.

**03 · Under 1024.** Her circle stands alone, and **REAL FUNDS** returns to the header.

## 08 · Notifications
### Told, even when VEX is in the background.

![Settings · Preferences · Notifications: When Vex needs you, Count on the app icon, Turn finished, Price alerts and Wallet activity](https://raw.githubusercontent.com/Vex-Foundation/Vex/e6af0248ff0dfd407473036c482fd9290d5166d2/vex-app/docs/release/v0.5.0/0.5.0-notifications.jpg)

**01 · When VEX needs you.** A system notification tells you the moment something waits for you, even while you're in another app:

- "1 approval waiting in a chat" (or "in a mission");
- "Vex has a question for you";
- "A mission stopped and needs you";
- "A withdrawal you did not start needs a check";
- "An approval expires in 10 minutes", before a waiting approval runs out;
- "3 things are waiting", when several arrive at once.

**02 · Only while you're away.** While a VEX window is in front, VEX stays quiet: the app already shows you what waits. Things that arrive within a few seconds of each other come as one notification, like "3 things are waiting", not a stack of them.

**03 · Generic on purpose.** A notification never shows an amount, a token, an address or a chat's title, so nothing sensitive sits on your lock screen. Each item notifies you once, even across a restart. If a mission stops again later, that's new, and you're told again.

**04 · One click to the decision.** Clicking a notification brings VEX forward, even when it was minimized or every window was closed, and opens that item. If you've already dealt with it, you land on the Needs you page instead. A notification never approves or rejects anything.

**05 · A count on the app icon.** The Dock icon on a Mac shows how many things wait for you. On Windows, the taskbar button carries a blue square with the count, "9+" past nine. The count clears when nothing waits.

**06 · Yours to switch.** Settings, Preferences has a **Notifications** group: **When Vex needs you**, **Count on the app icon**, **Turn finished**, **Price alerts** and **Wallet activity**, each with its own switch.

**07 · If nothing appears.** On Windows, when the system refuses a notification, a line under the switch says so. A Mac doesn't tell apps that their notifications are off, so check System Settings, Notifications, Vex: notifications must be allowed there, and **Badge app icon** on for the Dock count.

## 09 · The chat list
### Every chat, at a glance.

![The chats column: a working chat with pulsing squares, one that needs you, and a new reply](https://raw.githubusercontent.com/Vex-Foundation/Vex/59f2b13ba4ae0058a33b63bfde86537f1153fb8e/vex-app/docs/release/v0.5.0/0.5.0-chat-marks.jpg)

**01 · Working.** Switch away from a chat while VEX is replying and its row shows three small squares, pulsing gently where the time was.

**02 · Needs you.** A chat with an approval or a question waiting shows a still mark instead.

**03 · New reply.** A reply that landed while you were elsewhere brightens the chat's title until you open it.

**04 · Quiet by design.** The marks never change a row's width, and with reduced motion turned on the squares hold still.

**05 · Grouped by day.** Chats sit under **Pinned**, **Today**, **Yesterday** and **Earlier**. Each row shows its time, or a **RUNNING** or **WAITING** tag for a mission, and its actions take that spot when you hover.

**06 · Search that stays.** **Search chats** stays open while you read, has **Clear search** while there's a query, and says how many chats it found. A **Menu** key leads back to the sections.

**07 · Says what's going on.** The list says plainly when it's loading, empty, has no match for your search, or couldn't load, with **Retry**.

**08 · Your account.** The account cell at the foot shows your picture and opens a menu with **Lock Vex** and its shortcut on keycaps.

VEX also opens straight on Chat.

## 10 · Approval cards
### Same decision. Clearer card.

![A swap approval card in the composer's seat, with its status square, expiry and Approve swap](https://raw.githubusercontent.com/Vex-Foundation/Vex/59f2b13ba4ae0058a33b63bfde86537f1153fb8e/vex-app/docs/release/v0.5.0/0.5.0-approval-card.jpg)

**01 · One grammar.** Every card has a status square and a live expiry in your local time, a failure line right above the keys, and a true **N more lines below** cue when it is taller than its room. Swaps, transfers and bridges end with a receipt.

**02 · A reason goes with a rejection.** Type a reason and the band offers **Reject and send** in place of Approve.

**03 · One key row.** With several approvals in one chat, only the docked card's keys sit on the bottom edge, so you never see two Approve rows.

**04 · Words, not ids.** Card titles and toasts read like "pools.fun · Launch" and "EVM transaction · confirm". Lighter prices, triggers and notionals group their digits.

**05 · Only fees we can stand behind.** Swap and bridge cards drop the Network fee row until VEX can bind a real estimate to it. A plain transfer keeps its single "Fees: Not available" row.

**06 · Review lands on Reject.** **Review** brings you to the card with Reject focused, never Approve.

**07 · Plain warnings.** A transfer card says a transfer can't be reversed, and a bridge card says the funds move between chains. A Lighter order that can still be cancelled no longer says it can't be undone.

**08 · Keys that say what they're doing.** Approve and Reject read **Approving…** and **Rejecting…** while they work, and the reason field asks you to **Tell Vex what to do instead**.

**09 · A clear ending.** When a card stops waiting, it leaves a closed card that says only what happened, like "Rejected. Nothing was run." or "Expired. Nothing was run.", with **Dismiss** and a way to Agent Scan.

Nothing about deciding has changed: two presses to approve, Reject focused first, and the same fields signed.

## 11 · VEX can ask
### A question, with options.

![VEX asking a question with three options, in the composer's seat](https://raw.githubusercontent.com/Vex-Foundation/Vex/59f2b13ba4ae0058a33b63bfde86537f1153fb8e/vex-app/docs/release/v0.5.0/0.5.0-ask-user.jpg)

**01 · Pick an answer.** When the agent needs your call, it asks with clickable options, up to four questions on one card, with or without choices. The card takes the composer's seat, Needs you lists it, and the chat keeps the question and your answer.

**02 · An answer is not an approval.** Saying "yes" to a question never moves funds. A swap or a transfer still raises its own approval card.

**03 · Easy to skip.** Type a message instead and the question is dismissed. A question waits at most 24 hours, and only one waits per chat at a time.

**04 · Where it asks.** In chats and while setting up a mission. Running missions can't ask.

## 12 · Profile
### Your picture, your name, your time.

![Personalize Vex with a picture set: Change picture, the name Vex calls you, tone, traits and risk appetite](https://raw.githubusercontent.com/Vex-Foundation/Vex/e6af0248ff0dfd407473036c482fd9290d5166d2/vex-app/docs/release/v0.5.0/0.5.0-profile.jpg)

**01 · In Settings.** A new **Profile** section holds your picture, the name VEX calls you, and your time zone, or follows this device's zone.

**02 · Your picture.** Upload a PNG, JPEG or WebP; VEX crops the centre square to 256 pixels and shows it in your account cell. It stays on this computer and never reaches the model.

**03 · The clock is yours.** The agent reads the current time in your zone.

**04 · Changed only with your OK.** Say "call me Ada" or "I'm on Lagos time" and VEX raises a card. Nothing changes until you approve it, in Full access as well as Restricted.

**05 · Safe in the prompt.** A name with a line break or a link never reaches the model.

**06 · Also in Personalize Vex.** The Personalize Vex dialog takes your picture too, next to the name, tone and traits. The picture is held until you press **Save**, and Save waits while it's still being cropped.

**07 · Updated everywhere at once.** When VEX changes your name or time zone after your OK, Settings and your account cell update straight away. Saving changes only the fields you edited.

## 13 · Audit log
### Everything that changed, on the record.

![Settings · Records · Audit log: every change, newest first, with who made it](https://raw.githubusercontent.com/Vex-Foundation/Vex/59f2b13ba4ae0058a33b63bfde86537f1153fb8e/vex-app/docs/release/v0.5.0/0.5.0-audit-log.jpg)

**01 · In Settings.** A new **Records** group holds the **Audit log**: every change in your account, newest first, with its time, what changed ("Exchange key verified (unverified → verified)"), and who did it: you, Vex after your approval, or a service such as approval expiry.

**02 · What it records.** Wallets created, imported, removed or restored; exchange keys; AI permission, risk and trading limits; spending limits and Pause all; mission contracts accepted, renewed, paused or stopped; approval decisions; auto top-up rules and withdrawals; MCP servers and tools; followed wallets and price alerts; profile changes; password changes, recovery codes created or used to open the vault; and your model keys. **Show** narrows it to one group.

**03 · Can't be rewritten.** The log can only be added to. The database itself refuses any edit or delete.

**04 · Nothing secret.** No key, password or seed phrase is ever written to it, and the agent can't read it.

**05 · Easy to read.** Each row is a sentence with its before and after, wallet addresses are shown short, and **Show older** pages back through the history.

**06 · Never in the way.** Writing the log never slows down or blocks the change itself.

The log starts on the day you update.

## 14 · Watchlist: Lighter markets
### Perps and spot, next to your tokens.

**01 · Follow a market.** Follow, and set price alerts on, Lighter perp and spot markets, on Core and RHC, in the same list as your DEX tokens.

**02 · In its own money.** A market's price is in its own quote: USDC on Core perps, USDG on RHC perps, and the pair's own quote on spot. Markets traded in bundles, such as 1000x, keep their own units.

**03 · One read for all.** Every Lighter row is priced from one shared catalogue read, with no extra polling.

**04 · Several at once.** Ask "add BTC and ETH perps on RHC" and the agent can add or alert on up to 10 assets in one go. Once a list passes 10 rows, a filter appears.

**05 · One column.** The Watchlist is a single column now: each alert sits under its token, and the add forms stay folded until you need them.

## 15 · Followed wallets
### Watch any address.

![Followed wallets on the Watchlist: a labelled wallet with new activity](https://raw.githubusercontent.com/Vex-Foundation/Vex/59f2b13ba4ae0058a33b63bfde86537f1153fb8e/vex-app/docs/release/v0.5.0/0.5.0-followed-wallets.jpg)

**01 · Any wallet.** Follow up to **10 addresses**, yours or anyone's, with a label of up to 40 characters. From the Watchlist page or from chat.

**02 · Chains.** Ethereum, Base, Arbitrum, Optimism, Polygon, Robinhood Chain, Arc and Solana. Other EVM chains VEX knows become followable once you set their Blockscout address in Settings, API keys, Chain endpoints.

**03 · News, not history.** About every 5 minutes VEX checks for new transactions. The first read only marks where you started, so old history never arrives as news.

**04 · Told, quietly.** New activity raises a notice in VEX, and a system notification when no VEX window is in front (you can turn that off in Settings). While your vault is locked, the notification says only that a wallet you follow made new transactions.

**05 · Kept private.** An address is sent only to the service that serves its chain.

Following a wallet never signs, sends, trades or creates an approval.

## 16 · Market overview
### The whole market, one page.

![Overview · Heatmap: the most traded markets coloured by their 24 hour change](https://raw.githubusercontent.com/Vex-Foundation/Vex/59f2b13ba4ae0058a33b63bfde86537f1153fb8e/vex-app/docs/release/v0.5.0/0.5.0-market-overview.jpg)

**01 · Movers.** The top movers across Binance (spot and USDⓈ-M), Bybit, OKX, Lighter and Hyperliquid. No keys, read only.

**02 · Heatmap.** The most traded markets, each tile coloured by its 24 hour change, and readable by keyboard and screen reader.

**03 · Lookup.** Type a coin and see where it trades.

**04 · Polite.** The page refreshes every 60 seconds and only while it is open. A venue that is down gets its own notice while the rest keep working. Stock contracts are hidden unless you turn on **Stocks**.

**05 · A coin up close.** Click a mover, a tile or a lookup result for its price, 24 h change, volume and venues, with **Add to watchlist** and **Ask Vex**, which writes a question for you to send, and never sends it itself.

**06 · Easier to read.** The heatmap has a legend on a fixed ±5% scale. Movers sit in two columns with a change bar, and tiny prices are written short, like $0.0₇4428.

**07 · In chat too.** Ask for movers, a heatmap or where a coin trades, and the answer comes with the same card.

Find it under Watchlist in the sidebar, as **Overview**.

## 17 · Portfolio
### Your money, over time.

![Portfolio: Wallet total, the change since the last snapshot, Lighter equity and unrealized PnL, over the Wallet total chart for 30 days](https://raw.githubusercontent.com/Vex-Foundation/Vex/e6af0248ff0dfd407473036c482fd9290d5166d2/vex-app/docs/release/v0.5.0/0.5.0-portfolio.jpg)

**01 · A Wallet total chart.** Portfolio opens with a chart of your wallet total over **24 h**, **7 d**, **30 d** or **All**, drawn from the balance snapshots VEX already keeps on this computer.

**02 · Real figures only.** Four tiles: **Wallet total**, the change **since the snapshot before**, **Lighter equity** and **unrealized PnL**. Lighter is shown on its own, never mixed into the wallet total.

**03 · One wallet or all.** Tabs at the top switch between all your wallets and each one alone.

**04 · Clear tables.** Balances, all assets, open Lighter positions and activity sit in tables, each activity row with a status word and square. Estimates read "about $X".

**05 · Nothing wiped.** If a refresh fails, the figures already on screen stay, with a note and **Retry**.

**06 · Share a position.** A Lighter position's menu opens its **PnL card**, below.

## 18 · PnL card
### Share a Lighter position.

![The PnL card for a Lighter BTC long, with Save picture](https://raw.githubusercontent.com/Vex-Foundation/Vex/59f2b13ba4ae0058a33b63bfde86537f1153fb8e/vex-app/docs/release/v0.5.0/0.5.0-pnl-card.jpg)

**01 · From the position.** Press the **%** key on a position row on the Lighter desk, or choose **PnL card** from a row's menu on Portfolio.

**02 · What it shows.** Side, market, leverage and margin mode, the return (on a cross position it is labelled "Return on initial margin"), unrealized PnL, entry and the mark with its time. **Funding so far** is its own row and never added into PnL. **Open for** shows when VEX saw the position open. A figure VEX can't read is marked as missing, not guessed.

**03 · Save picture.** Writes a 1200 x 630 PNG with Kimm and the vx mark, to the place you pick in the save dialog. The dollar amount is left out unless you tick **Include the amount**. Funding and position size never appear on the picture.

The card only reads your position. It can't trade.

## 19 · The Lighter desk
### Every figure under its header.

**01 · Aligned.** The positions table's header and rows share one grid, so every figure sits under its own column. TP / SL stays whole.

**02 · Narrow windows.** From 1000 to 1440 wide, the market bar, the ticket and the summary strip drop whole items rather than cutting figures to "…". REDUCE-ONLY and TP/SL stay whole on short windows.

**03 · The desk chat.** The chat on the desk starts below Kimm, and opening or closing her moves no message. VEX answers there in plain text across the column, without bubbles.

**04 · A calmer panel.** When nothing needs you and no mission runs, the desk's VEX panel folds to one quiet line, **All clear · No mission running**.

**05 · One key for the panel.** The panel has one **Show / Hide** key (⇧⌘B), a two-row composer and a smaller jump-to-latest key.

**06 · Zen, redesigned.** In Zen the chart fills the window with its own toolbar (**Ask Vex**, **Exit Zen**), and the desk chat sits over the chart. Esc closes Zen's panels first, then Zen.

**07 · More on each position.** A position shows the funding paid on it so far, and when it was opened, once VEX has seen every fill since.

**08 · Words, not colours.** Buy, Sell, Long and Short read as words in plain text, on the desk and in Portfolio.

## 20 · Performance and verification
### Checked before it ships.

All nine CI checks passed on main before release: **26,717 core tests**, desktop suites on **Linux (18,755), macOS (18,656) and Windows (18,684)**, **1,027 real PostgreSQL tests**, packaging and bridge checks, and **235 end-to-end tests**. [Main CI results](https://github.com/Vex-Foundation/Vex/actions/runs/49299116449).

Each installer is first run on a clean machine, quit and relaunched before anything is signed. This time the Windows on ARM installer skipped that run on a real ARM machine: GitHub's ARM machines were too slow for it to finish. That installer is built and signed as usual, and the same check runs on Windows x64, macOS and Linux.

Every approval card was checked by a layout proof at five window sizes: a waiting card never moves while Kimm's panel opens or closes, a band appears or a decision arrives (58 checks). 338 screen captures were checked against the design.

We also tried it in the running app: raising a spending limit with Touch ID, the fingerprint in the field and no system popup, and the chats column marking a chat that was still working while another one was open.

## 21 · Before you update
### What to know.

**Dark only.** VEX 0.5.0 has one theme. If you used Celeris (light) or System, VEX opens in the dark theme, and the theme picker is gone from Settings.

**Spending limits are on.** If you use Full access, VEX now asks you before any trade above **$100**, or once it has spent **$500** in 24 hours. If it traded larger amounts on its own before, raise or remove the limits in Settings, Spending (your password or Touch ID confirms it).

**Nine migrations, 185 through 193,** apply automatically on first launch:

- **185** lets watchlist rows and price alerts follow Lighter markets.
- **186** adds your time zone to your profile.
- **187** adds a table for questions VEX asks you.
- **188** adds two tables for followed wallets and their activity.
- **189** lets a usage row record an unknown cost instead of $0.
- **190** keeps your profile picture.
- **191** adds the audit log, which can only be added to.
- **192** records the key a chat runs on, next to its model.
- **193** adds your spending limits and the record of what VEX spent on its own.

Nothing existing is removed, and existing rows keep their values.

**Everything carries over.** Sessions, missions, memory, wallets, your watchlist and alerts, and your settings. If you run on your own OpenRouter key today, it becomes the first key in Settings, Models, set as the default. If you run on Vex Inference, nothing changes.

**Settings, Inference is now Settings, Models.**

**Gone from Settings.** The **Background image** setting is gone; an image you set is kept but no longer shown. **Show avatar** is now part of showing or hiding Kimm, which VEX remembers.

**A new shortcut for Kimm.** Cmd+Shift+B (Ctrl+Shift+B). The old Cmd+Shift+Period works for this release only.

**A little bigger.** Animated Kimm adds about 15 MB to the app, about 10 MB to the download.

## 22 · Bug fixes
### Fixed since 0.4.3.

### The app

- A log that could grow without end and fill your disk is fixed. Logs now rotate.
- The model list closes when you pick a model, and a model picked on an OpenAI-compatible default key is the one the message is sent with.
- After you make a backup, the dialog says you're done instead of asking again.
- A greyed-out confirm key no longer shows a stray blue line.
- On a Mac, the window buttons no longer overlap the folded sidebar at any zoom.
- The update card no longer sits over the sidebar.
- Sidebar search has a Menu key back to the sections.
- Vault, Wallets, Memory and Models no longer show a Done key that saved nothing.
- Saving a profile picture waits until the picture is cropped.

### Approvals

- **Review** on a Studio approval opened "Session not found". It now opens the card on the Needs you page.
- A stack of approvals no longer shows two Approve rows.
- An approval's expiry shows in your local time.

### Pages and lists

- Remove, Unfollow, Cancel, Clear and Follow no longer fail silently. A refusal shows under the row, the row stays, and the key works again.
- A fired alert on the Watchlist itself no longer raises a toast; it's announced to screen readers instead. The Fired row shows its time under the words and states the price once.
- Agent Scan, its token history and the chat's activity card write estimates as "about $X".
- Saving your profile no longer clears fields you didn't change.

### Lighter desk

- Position figures line up under their headers, and the desk no longer cuts figures to "…" at common window sizes.
- Esc in Zen no longer closes the VEX panel.
- The market list no longer fails on spot markets that report open interest as text.

### Studio

- The terminal no longer leaves empty columns after it starts; it refits to its pane once its font loads.

### Market overview

- Pool search falls back to a second source when the first is down.

### Names

- The market page is **Overview** in the sidebar, its title and its breadcrumb. The console key reads **Open Agent Scan**. The header says **Mainnet** at every width. **Primary** shows only where a chain family has two wallets.

### Security

- Dependency updates clear published advisories: cross-spawn 7.1.1, ws 7.5.14 and 8.23.0, css-what 8.1.0, and follow-redirects 1.16.2.
