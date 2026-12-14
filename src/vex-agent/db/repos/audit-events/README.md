# The audit log

`audit_events` (migration 191) is the user's own record of what changed in
their setup, read by Settings > Records > Audit log. One row per change,
ordered by `seq`. A trigger refuses every UPDATE, DELETE and TRUNCATE, so a
row, once written, stays as written. The table is single-user, like the rest
of the desktop database.

## Writing a row

```ts
import { recordAuditEvent } from "../audit-events.js";

await recordAuditEvent(
  {
    entityType: "exchange_key",      // AUDIT_ENTITY_TYPES
    entityId: "lighter:core:7:3",    // which one; never a secret
    action: "verified",              // AUDIT_ACTIONS
    from: "unverified",              // optional; both or neither
    to: "verified",
    actor: "user",                   // "user" | "agent" | { service: AUDIT_SERVICES[n] }
    details: { venue: "lighter", network: "core" }, // AUDIT_DETAIL_KEYS only
    idempotencyKey: "approval:<id>", // optional; a replay is a no-op
  },
  { tx: client },                    // optional: the caller's open transaction
);
```

- `recordAuditEvent` never throws and returns whether the row was written.
- **Inside a transaction** (`{ tx }`), it writes under a savepoint, so a failed
  insert is undone alone and the caller's change still commits. Use this where
  the change already runs in one transaction: the row commits with it or not
  at all.
- **Without one**, it writes on the pool. Call it after the change committed;
  a failure is logged and the change stands.
- In the Electron main process use `recordAuditAfterCommit(event)`
  (`vex-app/src/main/audit-log/record-after-commit.ts`): it does not block the
  caller, waits for the engine database, writes, and logs a failure.
- Engine services that unit tests drive with their own deps (followed wallets,
  price alerts) take an optional `recordAudit` dep; the default records.

Who acted: `"user"` for the person's own click, `"agent"` for an agent tool
the person approved (or a chat tool acting on their word), a service for
something that happens on its own (an approval expiring, a rule expiring).

## What is recorded

Grouped as the Show filter groups them (`AUDIT_GROUPS`):

| Group | What |
| --- | --- |
| accounts | wallets created, imported, removed, restored; Lighter trading keys added, verified, activated, removed; the profile name; the time zone; the master password changed; Unlock with Touch ID or Windows Hello turned on, turned off (by the person, or by the "Vault unlock" service when the fingerprints or the password changed) and used to unlock Vex; the vault recovery code created, and the vault opened with it |
| controls | a Studio project's Restricted or Full access; risk appetite; Lighter trading on or off; the agent's capital share; a market's leverage; the spending limits for Full access changed or confirmed, and Pause all turned on or off |
| missions | a contract accepted, renewed or sent back to draft; a run paused, resumed or stopped |
| approvals | an approval approved, rejected or expired |
| funding | auto top-up rules created, changed, paused, resumed, revoked, expired; withdrawals sent or cancelled |
| watchlist | followed wallets added or removed; price alerts set or cancelled |
| tools | MCP servers added or removed; MCP tools turned on or off, or set to run without asking |

`model_key` is reserved for the Models settings: a model or provider key
saved or removed. Nothing records it yet.

`vault_password` is the master password: one `changed` row (entity id
`vault`, actor `user`) after Settings > Vault > Change password succeeds. It
carries no from, no to and no details; the row reads "Password changed".

`recovery_code` is the vault recovery code: one `created` row (entity id
`vault`, actor `user`) each time Settings > Vault or setup makes a code,
"Recovery code created". `vault` with `opened_with_recovery_code` is the
lock screen opening the vault with that code, "Vault opened with recovery
code". Neither carries details; the code, its key and the password are never
recorded.

`spend_limits` is the person's spending limits for Full access (entity id
`spend_limits`, actor `user`), written by main's settings IPC after the
compare-and-set write committed. A limits change is `changed` with from and
to as "per trade $100, per day $500" ("off" for a limit turned off); a first
confirmation with no value change is `accepted` with the limits in `value`;
Pause all is `paused` or `resumed`. Each carries `reason`: `reauth_password`
or `reauth_biometric` when the change widened authority and the person proved
it, `no_reauth` for a lowering or a pause. The password is never recorded.

## What is never recorded

- **No secret, ever.** No private key, API key, password, seed phrase, token,
  bearer header or signed payload, and no MCP server address (it may hold a
  credential). `details` takes only the keys in `AUDIT_DETAIL_KEYS`, each a
  short string; anything shaped like a secret (`looksLikeSecret` in
  `details.ts`) is dropped from details and refused as an id or a state.
  `src/__tests__/vex-agent/db/repos/audit-events-no-secrets.test.ts` checks
  the shapes and scans every writer call for a secret-named field.
- No amounts moved by a trade, no order, no balance.
- Nothing reaches the model. The log is not a tool, is not exported to Studio
  or MCP, and is never put in a prompt. Only `vex.auditLog.list` reads it.

## Reset and restore

- **Reset local data** deletes the database, so the log goes with it.
- **Restore from an archive** restores wallets, the vault and settings files,
  not database tables. The log keeps its rows, and each restored wallet adds
  a "restored" row.
- Test helpers that wipe every table leave `audit_events` out: it refuses
  TRUNCATE.
