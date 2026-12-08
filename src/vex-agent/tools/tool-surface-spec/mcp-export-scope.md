# Studio MCP Export Scope

Owner decision, 2026-08-21; reviewed for the Lighter surface on 2026-09-02.
Records which parts of the agent tool surface the
future local MCP server (vex-studio.plan.md) exports to external coding
agents (Claude Code, Codex CLI) running in Studio terminals. This is a scope
record for the Studio phase; nothing here is implemented in Batch 1.

## Decision

The MCP server exports the tool surface EXCEPT the session-bound groups:

| Group | Export | Tools (current names) |
| --- | --- | --- |
| Trading aliases | YES | token_find, token_check, swap_quote, swap_execute, swap_quote_uniswap, swap_execute_uniswap, bridge, bridge_quote, bridge_status, bridge_quote_relay, bridge_execute_relay |
| Wallet / on-chain | YES | wallet_balances, wallet_track_token, wallet_send_prepare, wallet_send_confirm, chain_read, agent_scan |
| Generic transaction signing | YES | wallet_evm_transaction_prepare, wallet_evm_transaction_confirm, wallet_solana_transaction_prepare, wallet_solana_transaction_confirm |
| Native wrap conversion | YES | wallet_wrap_prepare, wallet_wrap_confirm |
| Research | YES | twitter_account |
| Web research | NO | web_research |
| Math | YES | units_convert |
| Lighter onboarding | YES | lighter_rhc_onboarding_status, lighter_core_onboarding_status |
| Protocol tools | YES for every namespace except the toolIds under "Protocol tools not exported" below | the full catalog under their publicName |
| Memory | NO | session_memory_search, session_memory_resolve_item, long_memory_suggest, long_memory_search, long_memory_get, long_memory_history |
| Engine / runtime | NO | mission_draft_update, mission_stop, loop_defer, compact_apply, plan_write |
| Presentation | NO | board_compose |
| Vex Inference | NO | vex_inference_status, vex_inference_deposit_prepare, vex_inference_deposit_confirm |
| Watchlist and alerts | NO | watchlist, price_alert |
| Profile | NO | profile |
| Followed wallets | NO | followed_wallets |
| Ask the user | NO | ask_user |
| Knowledge | NO | already retired from the agent surface; stays retired in the export |
| Meta / discovery | ToolSearch YES (read-only catalog search); execute_tool NO | see below and owner-decisions.md D2 |

## Protocol tools not exported

Protocol tools export by namespace, with exactly ONE named exception set. Every
`toolId` listed here is excluded by `NON_EXPORTED_PROTOCOL_TOOLS` in
`src/vex-agent/mcp/export-scope.ts`, and `export-scope.test.ts` checks this
list against that set in BOTH directions, by name, never by count. An entry in
one and not the other fails that test naming itself.

- `launchpads.images` (`launchpads__images_list`) - lists the pictures the user
  staged in the Vex desktop app's local image locker.
- `market.topMovers` (`market__top_movers_list`) - the biggest 24 hour movers
  across exchanges, read keyless from the desktop user's own machine.
- `market.heatmap` (`market__heatmap_get`) - the most traded markets across
  exchanges with the market's breadth, read the same way.
- `market.lookup` (`market__lookup_get`) - where one coin trades, on those
  exchanges and in DEX pools.

Reason, and it is a product decision rather than a filter of convenience: the
locker is LOCAL to the desktop app. An external coding agent on the Studio MCP
surface has no locker and no way to stage one, so on that surface a picture is
named by an `imagePath` inside the agent's own project directory instead.
Exporting a listing of a store that is always empty there would advertise a
capability guaranteed to refuse, and the agent would spend a call and a turn
learning what `tools/list` could have told it for free. The tool is UNCHANGED
for the in-app Vex agent, which is the locker's owner.

The `market` namespace (desktop update feature 6, 2026-12-07) is held back by
that update's rule that no new tool is exported to Studio. Its reads go to
Binance, Bybit, OKX, Lighter and Hyperliquid from the desktop user's own IP,
through the same 60 second cache as the app's Market overview page, and an
exchange that refuses that IP is reported as unavailable. Whether a coding
agent should spend that IP's rate budget is a decision of its own; until it is
made, the namespace has no exported tool, so the Studio instruction files give
it no protocol block and no map row.

`launchpads.image_publish` (`launchpads__image_publish`) WAS on this list and
was removed on 2026-09-06. Withholding it did not withhold a locker: it withheld
the only approved way to make bytes public. A launch writes the picture's URL on
chain and will not publish as a side effect - that consent belongs to a human -
so with no publish tool on this surface an agent working in a codebase could
never give a token a picture at all. The tool now takes an `imagePath` on the
Studio surface, reads it through the same contained, no-follow, size-bounded,
magic-byte-sniffing reader a Studio launch uses, and raises the SAME approval
card with the SAME disclosure as the in-app arm. It is exported because it can
satisfy what it advertises.

The exclusion is enforced in one place and consumed by all three surfaces:
`isExportedProtocolTool` gates `listExportedTools` (`tools/list`),
`searchExportedTools` (`vex_ToolSearch` rows and its counts) and
`admitStudioCall` (which refuses a withheld manifest by name, before dispatch).

## Rationale

- Memory and engine/runtime tools are agent-session concerns bound to the
  in-app session lifecycle (missions, plan mode, context compaction, session
  memory stores). An external coding agent brings its own planning and
  memory; exposing Vex's would cross two session models with no owner.
- MCP 2026-07-28 requires tools/list not to vary by connection state.
  Session-bound tools cannot satisfy that contract; the excluded groups are
  exactly the session-bound ones.
- Knowledge tools were removed from the agent surface before this program
  and do not return through the export.
- Web research (`web_research` / `WebResearch`) is NOT exported, owner decision
  2026-09-03. It is not session-bound; it is a DUPLICATE. Every MCP client that
  connects (Claude Code, Codex CLI, Gemini CLI) carries its own web search and
  fetch, so the exported copy cost a Tavily key the user does not otherwise need
  and about 2 KB of every session's context for a capability the caller already
  had. The tool stays in the in-app agent surface unchanged: the Vex agent has
  no client search of its own, so the two lanes diverge on purpose.
- BoardCompose (Presentation) attaches a rendered board to the in-app
  assistant message and is enforced by the engine turn loop's presentation
  gate ("only call in its batch", "next output is the final reply"). The MCP
  path has neither the renderer nor the turn loop, so an external agent could
  only stage boards nobody can see. Excluded by the merge decision of
  2026-08-25; revisit if the Studio UI ever renders per-call boards.
- Vex Inference (`VexInferenceStatus`, `VexInferenceDepositPrepare`,
  `VexInferenceDepositConfirm`) reads and funds the desktop app's signed-in
  Vex Inference account, the inference provider that pays for the in-app
  agent. Its bearer, its funding owners and the user's auto top-up rule live
  in the app's main process, and the deposit's approval card is raised by the
  in-app turn loop. An MCP client pays for its own inference and has no such
  account to fund, so the group is not exported.
- Watchlist and alerts (`Watchlist`, `PriceAlert`) follow tokens and set price
  alerts that only notify, in the app and as a system notification. That
  notice is for the person at this machine; an external coding agent can
  neither see it nor need it, and the watchlist is personal data. Not
  exported (owner decision 2026-10-24).
- Profile (`Profile`) sets the name the in-app agent calls the user and their
  time zone. Both are personal to the person at this machine, the name lands
  in the in-app agent's system prompt, and every change waits for an approval
  card in the app. Not exported.
- Followed wallets (`FollowedWallets`) follow any wallet address and raise a
  notice when it makes new transactions. The notice is for the person at this
  machine, and the list of addresses they follow is personal data. Following
  never signs or sends. Not exported.
- Ask the user (`AskUser`) parks the in-app turn on a question card that only
  the person at this machine can answer, and the turn resumes in the app. An
  external coding agent asks its own user in its own chat. An answer is never
  an approval. Not exported.

## Design notes for the Studio phase (not Batch 1 work)

- The MCP tools/list is a STABLE, deterministic catalog of every exported
  tool (spec 2026-07-28: no per-connection variance, deterministic order,
  CacheableResult hints); the CLIENT's own deferred loading handles context
  scale. ON TOP of that static list, ToolSearch exports as a read-only
  catalog-search tool (owner decision D2): it answers with ranked matches
  from the same embedding+lexical index the in-app agent uses, and never
  mutates the list. execute_tool remains an internal approval-resume
  envelope and never exports.
- Every exported mutating tool keeps its approval path, and the approval
  decision stays in the Vex privileged executor. Client-side hints
  (readOnlyHint, destructiveHint) are set but are never the enforcement.

  SUPERSEDED, 2026-08-25: this bullet used to describe a multi-round-trip
  `input_required` lifecycle with sealed `requestState`. That is NOT what
  shipped. The implemented contract is a BLOCKING approval on ONE round trip,
  and it is recorded here because the difference changes what a client sees:

  - `runStudioCall` (`vex-app/src/main/studio/approval-service.ts`) loads the
    authoritative project scope per call, dispatches, and when the gate fires it
    reserves a waiter slot, enqueues the approval intent, and BLOCKS on
    `awaitStudioSettlement` (`approval-broker.ts`). The single `tools/call`
    request stays open for as long as the human takes.
  - Liveness while blocked is `notifications/progress`, emitted only when the
    client sent a `progressToken` (`mcp/server.ts`); there is no
    `inputRequired(...)` result and no sealed continuation state, so nothing
    stale can be resumed.
  - The blocked call is released by exactly one of: a durable settlement
    announced by the settlement bridge, the intent's expiry, a withdrawal
    driven by the call's own `AbortSignal`, or the broker's durable re-read
    backstop (`STUDIO_DURABLE_RECHECK_INTERVAL_MS`). The waiter cap
    (`STUDIO_WAITER_CAP`, mirrored by `STUDIO_MAX_INFLIGHT_GLOBAL`) refuses a
    call it cannot seat, WITHOUT touching the intent.
  - The settlement is projected onto one `CallToolResult` by
    `mcp/server-result.ts`, whose seven kinds each name what did or did not
    happen: `completed`, `declined`, `expired`, `refused` (with `confirmed`
    distinguishing a durable cancellation from an unproven one),
    `dispatch_failed`, `indeterminate` (DO-NOT-RETRY, outcome unknown), and
    `not_queued`.
  - A teardown of the wire withdraws the pending approval under a TRUSTED cause
    the owner names (`StudioCancelCause`: cancelled / disconnect / lock /
    vex_quit), never a cause derived from client text; that cause is what
    `approval_intents.refusal_reason` records.
- Project scope from vex-studio.plan.md (restricted/full permission plus
  selected wallets per project) gates the export the way session scope gates
  the in-app surface today; the gating decision is made off the resolved
  manifest, never the tool name.
- Exported names are the publicName projections from the mapping artifacts
  in this directory; the tier-1 PascalCase names export as-is (charset-safe
  for the mcp__vex__ prefix).
