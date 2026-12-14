# Spending limits for Full access (owner decision, 2026-12-14)

The owner's rules, in their own terms: the person sets the limits; only the person can change them; Vex never can.

## What the person sees

- Two limits in US dollars, set in Settings, Spending:
  - **Per trade**: the most Vex may spend in one action without asking. Default $100.
  - **Per day**: the most Vex may spend in total over the last 24 hours without asking. Default $500.
- **Pause all**: one switch. While it is on, Vex spends nothing on its own. Every money action asks first, as in Restricted.
- Usage reads "Last 24 hours: $320 of $500".
- When Full access is chosen and the limits were never confirmed, Vex shows them once to confirm or change. Until they are confirmed, nothing can be made Full access by any path (rule 10).

## The rules

1. **Scope.** The limits apply only to money actions Vex starts on its own.
   - **Covered:** a chat in Full access, a Full-access mission run, and a Full-access Studio project (MCP).
   - **Not covered:**
     - Actions the person approved on a card (`approved === true`).
     - Actions the person starts themselves: the Lighter desk ticket, the deposit and withdrawal screens, and the pools.fun desktop claim and launch forms.
     - The Vex Cloud auto top-up rule, which has its own caps.
2. **Over a limit, Vex asks; it does not refuse.** An action over the per-trade limit, over what remains of the daily limit, or made while paused gets a normal approval card. This is the same path Restricted uses (`pendingApproval: true`). A mission pauses on it as `paused_approval`.
   - The one exception is the token launch, which has no card path: over a limit or paused, it is refused with a sentence pointing the person to the launch form.
3. **Unpriced actions ask.** When any limit is on or Pause all is on, an action whose USD value cannot be estimated before execution goes to a card.
   - Examples: a raw transaction with calldata, or a token with no price.
   - With both limits off and not paused, nothing is priced and nothing changes from today.
4. **Risk-reducing actions are exempt and never count.** Cancel, cancel all, closing a position, a reduce-only order (a Lighter order create or modify marked reduce-only), the protection legs of an OCO (every OCO leg is reduce-only, `oco-execution-plan.ts`), a modify that does not raise notional, a withdrawal or claim to the person's own wallet, and read-only calls.
   - Everything else that moves or commits funds counts:
     - swaps, bridges and sends;
     - transactions and wraps;
     - lend, borrow and predict;
     - a Lighter order create that is not reduce-only, or a modify that raises notional (it counts the new notional);
     - a Lighter deposit;
     - a protocol buy or trade;
     - a launch.
   - When in doubt, a kind counts.
5. **The daily total** is a rolling 24 hours: the sum of the USD of covered actions that were admitted and not proven to have sent nothing.
   - Admission reserves the amount under a DB advisory lock, so two concurrent actions cannot both squeeze under the limit. The precedent is `admitLighterCapitalCommitment`.
   - The reservation is committed by default: on success, on any failure, on an unknown outcome and on a throw, because a money path can fail or throw after it broadcast.
   - It is released only on proof nothing was signed or broadcast, with no hash anywhere in the result: a card raised instead of executing, a documented `not_attempted` or `rejected_before_broadcast` status, or a handler-owned `simulateOnly` run.
   - A reservation left open (a crash) counts until it expires 24 hours after it was made.
6. **Changing the limits.** Only the person can change them, through IPC from the renderer. The agent has no tool and no prompt path to change them.
   - **No re-auth:** lowering a limit, or turning Pause all on.
   - **Re-auth with the vault password or Touch ID:** raising a limit, turning one off (`null`), or turning Pause all off.
   - Every change is compare-and-set on a revision and recorded in the audit log.
7. **Fail closed.** If the limits or the ledger cannot be read, a covered action goes to a card.
8. **Lighter approval binding.** A Lighter write that resumes from an approved card must assert its approval binding even when the session is Full access. Today a `fullAccess` handler skips `assert…ApprovalBinding`; that skip applies only to an unapproved Full-access action admitted by the guard.
9. **A `dryRun` that would be ignored is refused, in every mode** (owner decision, 2026-12-14).
   - Only a tool whose mutation contract declares `previewSupport` has a real `dryRun` that signs nothing. Every other tool that leads to a mutation would ignore the flag and act for real.
   - "Leads to a mutation" covers:
     - a mutating tool;
     - a prepared-action source: a prepare or preview tool whose result carries a follow-up the engine dispatches itself, with no card in Full access and as a card for the real action in Restricted (the `lighter.*.prepare` tools, `lighter.order.preview`, `lighter.position.protect`, `WalletSendPrepare`, `VexInferenceDepositPrepare`). The list is `tools/registry/prepared-action-sources.ts`, the same table the follow-up validator maps from;
     - an `approval_prepare` tool, which prepares the action executed next (the wallet transaction and wrap prepares).
   - On one of those tools, `dryRun` (any value but `false`) is refused with a sentence before the prequote, approval and spend gates and before the handler. For a prepare tool that means no follow-up exists to dispatch.
     - Protocol tools: `tools/protocols/runtime/preview-flag.ts`.
     - Internal tools: the dispatcher (`tools/dispatcher/protocol-route.ts`). No internal tool declares `dryRun`; their schemas and descriptions are unchanged.
   - The sentence says nothing was signed, and points to `simulateOnly` when the tool declares it.
   - This holds in Full access, in Restricted and on an approved resume:
     - Restricted raises no card for it. A card would show the real action while Vex called it a practice run, and an approval would run it for real.
     - An approved resume (`approved === true`) is refused too. A card raised before this rule, still pending with `dryRun` in its params, fails with the sentence when approved, and settles as a failed tool result; nothing runs and the mission is not left waiting.
       - One case it cannot catch: a card raised before this rule from a PREPARE call with `dryRun` carries only the prepared intent (`{ intentId }`), not the flag, so it cannot be told apart from any other card for that action and runs as approved.
   - Tools with `previewSupport` keep their real previews, unchanged: no card, no spend, `actionKind` `read`.
10. **Full access needs the limits confirmed (owner decision, 2026-12-14).** Main refuses to make anything Full access until the person has confirmed the limits once (`spend_limits.confirmed_at` is set). The refusal is `spend.confirmation_required` and nothing is written.
   - **Gated:** every path that creates something Full or switches something to Full:
     - a session created Full, agent or mission (`vex.sessions.create`, `main/database/sessions/create.ts`); a mission's permission is its session's, so this is also the only way a Full mission is made;
     - a Full session branched into a new one (`vex.sessions.branch`, `main/database/sessions/branch.ts`), since a branch keeps its source's permission;
     - a Studio project created Full (`vex.projects.create`, `main/database/projects/create.ts`), checked before the projects root is resolved or the folder claimed;
     - a Studio project switched from Restricted to Full (`vex.projects.updateScope`, `main/database/projects/scope.ts`), checked inside the edit's transaction before the lock, the Studio refusals and the bump;
     - the engine's own `createSession` (`db/repos/sessions.ts`), which throws `SpendConfirmationRequired`; it has no production caller today and is gated so none can bypass the rule.
   - **Fail closed:** a missing row, a stored value that is not valid, or a failed read refuses as unconfirmed limits do (`details.reason` is `unconfirmed` or `unreadable`). The one reading is `readSpendConfirmationWith` (`db/repos/spend-limits.ts`); main asks it through `main/spend-limits/full-access-confirmation.ts`.
   - **Not gated:** Restricted creation and edits never read the limits. Anything already Full keeps working: an existing Full session, a project saved again as Full, a mission started, continued, retried, recovered or renewed on a Full session. Only the act of making something Full is gated.
   - `confirmed_at` only ever goes from null to a time, so a confirmation once read cannot go stale.

## The contract (code)

### Storage, migration 193 (`src/vex-agent/db/migrations/193_spend_limits.sql`)

- `spend_limits`: a singleton row (id = 1) holding:
  - `per_trade_usd NUMERIC NULL` (NULL = off)
  - `daily_usd NUMERIC NULL`
  - `paused BOOLEAN NOT NULL DEFAULT false`
  - `confirmed_at TIMESTAMPTZ NULL`
  - `revision INTEGER NOT NULL`
  - `updated_at`
  - Seeded with 100 / 500 / false / NULL / 1.
- `spend_ledger`:
  - `id`, `created_at`, `expires_at` (created + 24h)
  - `session_id`, `mission_run_id NULL`, `project_id NULL`
  - `tool_name`, `action_kind`
  - `usd NUMERIC NOT NULL`
  - `status` (reserved | committed | released)
  - Indexes on `(created_at)` and `(status)`.

### Engine guard (`src/vex-agent/engine/spend/`)

```ts
type SpendActor = { sessionId: string; missionRunId: string | null; projectId: string | null };
type SpendAsk = {
  actor: SpendActor;
  permission: "restricted" | "full";
  approved: boolean;          // true when resuming from a card the person approved
  toolName: string;
  actionKind: string;         // the registry action kind or a Lighter op
  riskReducing: boolean;      // rule 4
  usd: number | null;         // pre-execution estimate, null = unpriced
};
type SpendDecision =
  | { kind: "not_covered" }                                   // restricted, approved, or risk-reducing
  | { kind: "allow"; reservationId: string }
  | { kind: "ask"; reason: "per_trade" | "daily" | "paused" | "unpriced" | "unreadable";
      limitUsd: number | null; usedUsd: number | null; usd: number | null; sentence: string };
export async function admitAutonomousSpend(ask: SpendAsk): Promise<SpendDecision>;
export async function settleSpend(reservationId: string, outcome: "committed" | "released"): Promise<void>;
export async function readSpendLimits(): Promise<SpendLimitsView>;
```

`sentence` is what the agent reads in the tool result, for example "This is $240, over your $100 per-trade limit, so it is waiting for your approval." It never names an internal code.

### IPC (settings domain; names do not match the execution-verb pattern)

- `CH.settings.getSpendLimits`, input `{}`. Returns `SpendLimitsView`:

  ```ts
  {
    perTradeUsd: number | null;
    dailyUsd: number | null;
    paused: boolean;
    usedLast24hUsd: number;
    confirmedAt: string | null;
    revision: number;
  }
  ```
- `CH.settings.updateSpendLimits`, input:

  ```ts
  {
    perTradeUsd: number | null;
    dailyUsd: number | null;
    expectedRevision: number;
    confirm?: boolean;
    reauth?: { kind: "password"; password: string } | { kind: "biometric"; place?: { rect: BiometricEmbeddedRect } | null };
  }
  ```

  It returns the new view. `confirm: true` sets `confirmed_at`.
- `CH.settings.setSpendPause`, input `{ paused: boolean; expectedRevision: number; reauth?: same }`. It returns the view.
- Errors, as typed `VexError` codes:
  - `spend.reauth_required`: the change widens authority and `reauth` is missing.
  - `spend.reauth_failed`: wrong password, or a cancelled or failed touch. It uses the unlock throttle.
  - `spend.revision_conflict`
  - `spend.invalid`: a negative value, a value above 1,000,000, or a non-finite value.
  - `spend.confirmation_required`: something was to be made Full access before the limits were confirmed once, or while they cannot be read (rule 10). It is answered by `vex.sessions.create`, `vex.sessions.branch`, `vex.projects.create` and `vex.projects.updateScope`, with `details.reason` `unconfirmed` or `unreadable`.
- Event `EV.settings.spendLimitsChanged` carries the view, sent to every window after any change, and after any ledger change that moves `usedLast24hUsd`.
- Schemas in `vex-app/src/shared/schemas/spend-limits.ts` (strict zod). Bridge types, preload and `renderer/lib/api/spend-limits.ts` follow the `lighter-trading-limits` chain.
- **Re-auth in main:**
  - The password goes through `verifySecretVaultPassword` under the unlock throttle.
  - Biometric: the backend's prompt (`BiometricBackend.open()`), then the returned password is verified, with the reason "change your spending limits" if the backend takes a reason.
  - Silent on a Mac (owner request 2026-12-14): `reauth: { kind: "biometric", place: { rect } }` carries the dialog's fingerprint cell, and main draws the system's Touch ID glyph there (`reauthenticateEmbedded`, the lock screen's embedded view) instead of the sheet. Only from an unlocked, ready vault; one evaluation per seal, never the lock screen's; a lock stops it; a password first stops it; a cancelled or failed touch counts toward the five-try pause, the app's own stop does not. With no place (Windows) or where the glyph cannot be shown, the sheet. A stop sent after a request arrived refuses its glyph even if it had not started listening (`reauthCancelMark`). In the dialog, Confirm holds Cancel and Esc for the whole of its work, the glyph's stop included (bounded at a few seconds); Cancel, Esc and Close stop the glyph at once; and an answer that comes back for a cancelled or earlier opening is never applied: no `onDone`, and the limits are read again.
  - The renderer never sees the sealed password.

### UI

- Settings, Security and wallets, **Spending**, after Vault:
  - the two limits with an edit dialog;
  - the usage meter;
  - Pause all;
  - the re-auth dialog: password field, plus "Use Touch ID" when offered.
- The header's PAUSE ALL cell (H3, left out until now in `ChatHeaderCells.tsx`) becomes the Pause all switch.
- A first Full-access choice, in session or project creation, with `confirmedAt === null` shows the limits to confirm.
- When main still answers `spend.confirmation_required` (another window, a read not caught up, unreadable limits), the same confirmation opens instead of an error, and the same request is sent again once it is written: the new-session sheet, the new-project dialog, a project's scope, and a transcript's Branch of a Full session (`FullAccessConfirmationAfterRefusal`, mounted only after the refusal).
- The approval card is not changed in behaviour. If it has a display-only notice slot, the reason sentence may show there; no handler, armed state, confirm gate, `inFlight`, focus default or signed field changes.

### Agent

- No new tool. The guard's `sentence` rides the tool result.
- The Full-access execution policy (`AGENT_FULL`, `MISSION_FULL`) gains one short line: Full access has spending limits the person sets, over them the action waits for approval, and Vex cannot change them.
- The prompt budget diff is documented for the owner.

## Where the code is (map of HEAD 85a151dae)

Every Full-access auto-execute point today checks `sessionPermission === "restricted"`. Each must ask the guard instead.

1. **Internal mutating tools:**
   - The generic gate is `routeInternalTool` at `src/vex-agent/tools/dispatcher/protocol-route.ts:238-252`. It covers WalletSendConfirm, WalletEvmTransactionConfirm, WalletSolanaTransactionConfirm and WalletWrapConfirm.
   - The handler re-checks are `wallet/send/confirm.ts:62`, `wallet/transaction/confirm-shared.ts:317` and `wallet/wrap/gate.ts:296`.
   - `handlerOwnsApproval` is at `registry/lookup.ts:94`.
2. **All protocol tools:** `evaluateApprovalGate` at `src/vex-agent/tools/protocols/runtime/gates.ts:314-384` (condition at :330), called from `protocols/runtime.ts:311`, after the prequote gate at :292.
   - Covers swaps, bridges, lend/borrow/predict and the virtuals and pools tools.
   - Studio MCP reaches it through `mcp/admission.ts:281`.
   - `local_write` and `FORM_IS_THE_APPROVAL_TOOLS` (gates.ts:276) stay exempt.
3. **Lighter writes** use `const fullAccess = context.sessionPermission === "full"`. It skips both the approval requirement AND the binding:
   - `handlers/write.ts:336` (order.create, and OCO at `oco.ts:146`)
   - `order-lifecycle.ts:139` cancel, `:324` modify, `:450` cancelAll, `:603` position.close
   - `deposit.ts:931`, `withdrawal.ts:179` claim, `:660` withdraw
   - `key-registration.ts:541`, `fee-authorization.ts:105`
4. **Prepared follow-ups:** `engine/core/turn-loop-tool-batch/prepared-follow-up.ts:124-300`, mappings at `tools/registry/prepared-action-follow-ups.ts:386-475`.
5. **Vex Inference deposit:** `tools/internal/vex-inference/deposit.ts:146-151`. In Full access it uses `authority: full_permission`, enforced in main at `vex-app/src/main/vex-cloud/funding/agent-deposit.ts:215-219`.
6. **Token launch:** `tools/protocols/shared/launch-authorization-variant.ts:70-130`. It has no card branch, so it must refuse.
7. **User-initiated calls that pass `sessionPermission: "full"`** (pools `desktop-claims.ts:192` and `desktop-launch.ts:258`) also pass `approved: true` and must stay exempt.
8. **Turn loop:** `pendingApproval: true` from any gate enqueues a card through `turn-loop-tool-batch.ts:456-491` and `approval-runtime/enqueue.ts:273`. It pauses a mission at :416.

**USD before execution:**
- Kyber: `quote-authority/eligibility.ts` (`parseProviderUsd`).
- Uniswap: `swap-price-reference.ts:29`, carried by the quote-authority snapshot.
- Jupiter: `types.ts:80-83`.
- Khalani: `bridge-usd.ts:107`.
- Relay: `currencyIn.amountUsd`.
- Predict: `orderCostUsd`.
- Lighter: `quoteNotional` in `lighter_order_previews.preview_json`.
- Sends, transactions and wraps have no USD today. Price their token amount with `priceAssets` (`src/vex-agent/alerts/prices.ts:125`) and `enrichKhalaniBalancePrices`. Calldata with an unknown effect is unpriced.

**Other precedents:**
- `lighter_trading_limits` (migration 160, repo with compare-and-set revision, `ipc/settings-lighter-trading.ts`).
- `admitLighterCapitalCommitment` (`db/repos/lighter-capital-commitments.ts:83`, advisory-lock admission).
- Auto top-up caps: `rule-policy.ts:75-81`.
- Password re-auth: `ipc/wallet-export/handler.ts:103-140`, using `verifySecretVaultPassword`.
- Unlock throttle: `secrets/unlock-throttle.ts`.
- Biometric `enable()`: `secrets/biometric/service.ts:~262`.
- `BiometricBackend.open()`: `backend.ts:63`.
- Audit catalogue: `db/repos/audit-events/catalogue.ts`, written through `recordAuditAfterCommit`.
- Settings sections: `settings-sections.ts:55`, the `SettingsSection` union in `shell-route.ts:97`, and `SettingsSectionView.tsx`.
- Prompt ceilings: `src/__tests__/vex-agent/engine/prompts/prompt-budget-ceiling.test.ts:310-316`.
- Startup-gate classification: `vex-app/src/main/lifecycle/execution-gate.ts:89/132` and its test.
