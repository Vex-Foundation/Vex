import { resolve } from "node:path";

import { defineConfig } from "vitest/config";

const root = resolve(__dirname, "..");

/**
 * The ONE `electron` module identity for this lane.
 *
 * MEASURED, not assumed (Stage B1): `electron` is a devDependency of `vex-app`
 * only, so with this lane's `root` at the repository root, resolution of the
 * bare specifier `electron` gives two different answers depending on who asks -
 *
 *   from ./src/__tests__/...     -> UNRESOLVED (MODULE_NOT_FOUND)
 *   from ./vex-app/src/main/...  -> vex-app/node_modules/electron/index.js
 *
 * This is the only lane that includes test files from BOTH trees, so it is the
 * only place that split can bite - and it bites SILENTLY: `vi.mock("electron")`
 * in a root-side test registers under the unresolved specifier while the
 * vex-app module under test imports the resolved path. The ids differ, the mock
 * never applies, and the test either passes for the wrong reason or the module
 * reaches for a real Electron runtime that is not there.
 *
 * `resolve.dedupe` was evaluated and REJECTED on that measurement: dedupe
 * collapses several COPIES of a package into one, and there is exactly one copy
 * here - the root side simply cannot reach it. An exact-match alias is what
 * gives every importer in this lane one identical module id.
 *
 * Regression guard:
 * src/__tests__/integration/engine/studio-electron-module-identity.int.test.ts
 */
const ELECTRON_MODULE = resolve(root, "vex-app/node_modules/electron");

export default defineConfig({
  root,
  resolve: {
    alias: {
      // Vite's object-form alias is PREFIX matching: this rewrites `electron`
      // and would also rewrite `electron/<subpath>`. Nothing in either tree
      // imports an electron subpath (verified), so the prefix form is safe and
      // keeps this map in one style. If a subpath import ever appears, convert
      // this map to the array form and pin `find: /^electron$/`.
      electron: ELECTRON_MODULE,
      "@tools": resolve(root, "src/tools"),
      "@utils": resolve(root, "src/utils"),
      "@config": resolve(root, "src/config"),
      "@vex-agent": resolve(root, "src/vex-agent"),
      // vex-app's own aliases, shared by two consumers of this lane:
      // vex-app's END-TO-END tests (the real `deleteProject` composition -
      // lifecycle gate, tombstone transaction, installer teardown,
      // filesystem) and the control-state aggregate, whose one hand-written
      // statement runs against THIS schema. Both import through `@shared`.
      "@shared": resolve(root, "vex-app/src/shared"),
      "@vex-lib": resolve(root, "src/lib"),
    },
  },
  test: {
    include: [
      "src/__tests__/integration/repos/balance-chain-read-status.int.test.ts",
      "src/__tests__/integration/repos/partial-portfolio-snapshots.int.test.ts",
      "src/__tests__/integration/migrations/idempotency.int.test.ts",
      // Every database shape the migration runner can meet, plus the gate
      // that keeps the pinned main baseline honest.
      "src/__tests__/integration/migrations/upgrade-matrix.int.test.ts",
      // Share-token write-once persistence and registration recovery use real SQL.
      "src/__tests__/integration/agentscan/reporting-repo.int.test.ts",
      "src/__tests__/integration/migrations/096-wallet-wrap-intents.int.test.ts",
      // The snapshot group record: applied as an increment on a schema at 100.
      "src/__tests__/integration/migrations/101-portfolio-snapshot-groups.int.test.ts",
      // Kairos E-1: 174 applied on top of a populated 173 schema.
      "src/__tests__/integration/migrations/174-sessions-reasoning-effort.int.test.ts",
      "src/__tests__/integration/migrations/176-lighter-fill-position-facts.int.test.ts",
      "src/__tests__/integration/migrations/177-lighter-gateway-implementations.int.test.ts",
      // F01: watchlist and price alerts (184): CHECKs, the active-alert unique
      // index, and the repo's locked limits under concurrent writers.
      "src/__tests__/integration/migrations/184-watchlist-price-alerts.int.test.ts",
      // Lighter markets on the watchlist (185): 184's rows survive, and the
      // kind, environment, key and quote asset CHECKs refuse a bad row.
      "src/__tests__/integration/migrations/185-watchlist-lighter-markets.int.test.ts",
      "src/__tests__/integration/repos/price-alerts.int.test.ts",
      // Profile: the user's time zone on the soul row (186), and the profile
      // write that keeps every field the caller leaves out.
      "src/__tests__/integration/migrations/186-soul-user-timezone.int.test.ts",
      "src/__tests__/integration/repos/soul-user-profile.int.test.ts",
      // Ask-user: the questions the agent asks the user (187): one row per
      // tool call, one pending per session, answers only when answered.
      "src/__tests__/integration/migrations/187-ask-user-requests.int.test.ts",
      "src/__tests__/integration/repos/ask-user-requests.int.test.ts",
      // Ask-user continuations: one result per call, one turn, no stranded
      // lease, Stop while parked, and the setup continuation.
      "src/__tests__/integration/engine/ask-user-continuation.int.test.ts",
      // Followed wallets (188): every CHECK, the two unique keys, the chain
      // carried by the composite foreign key, and the cascade on unfollow.
      "src/__tests__/integration/migrations/188-followed-wallets.int.test.ts",
      // The followed wallet repo: the limit under two concurrent follows, one
      // notice per wallet and newest transaction, and the cursor's compare-and-set.
      "src/__tests__/integration/repos/followed-wallets.int.test.ts",
      // The member's own profile picture (190): one row at most, the type and
      // size CHECKs, and the repo's store, replace, read back and clear.
      "src/__tests__/integration/migrations/190-user-profile-picture.int.test.ts",
      // The audit log (191): append-only by trigger (UPDATE, DELETE and
      // TRUNCATE refused), every CHECK, and the writer's savepoint that never
      // fails the change it records.
      "src/__tests__/integration/migrations/191-audit-events.int.test.ts",
      // The key a chat runs on (192): applied over a 191 schema with picks,
      // idempotent, the CHECK's shapes, and the repo's round trip.
      "src/__tests__/integration/migrations/192-sessions-model-source.int.test.ts",
      // The poller's tick: claim once, record the fire, announce once.
      "src/__tests__/integration/alerts/price-alert-executor.int.test.ts",
      // The wallet activity tick: a silent first read, one notice per count,
      // and a lost cursor race that announces nothing (plus an opt-in live
      // Solana leg under VEX_FOLLOWED_WALLETS_LIVE=1).
      "src/__tests__/integration/followed-wallets/*.int.test.ts",
      // Vex Inference funding policy: 178's partial unique indexes, cap SQL and
      // concurrent admission, and 179 applied over a populated 178 schema.
      "src/__tests__/integration/repos/vex-inference-funding.int.test.ts",
      // Vex Inference withdrawal origins (181): one foreign row per id, created_here wins, durable dismissal.
      "src/__tests__/integration/repos/vex-inference-withdrawal-origins.int.test.ts",
      "src/__tests__/integration/engine/studio-*.int.test.ts",
      // The atomic mission wake claim + stuck-wake repair: crash, concurrency
      // and lock proofs that need real transactions, not embeddings.
      "src/__tests__/integration/engine/mission-wake-claim.int.test.ts",
      // Kairos S-3: the concurrent wake pool through the real claims, leases
      // and wallet lookup (prompt starts, exactly once, session and wallet
      // exclusion).
      "src/__tests__/integration/engine/wake-concurrency.int.test.ts",
      // vex-app's live-Postgres tests. They live with the composition they
      // drive; only this lane starts a database for them.
      "vex-app/src/main/**/__tests__/*.int.test.ts",
      "src/__tests__/integration/repos/money-state-reader.int.test.ts",
      // A mission continued in VEX Cloud (194): the quiet proof, the one
      // blocking row, and a start racing it for the same lock.
      "src/__tests__/integration/engine/cloud-handover.int.test.ts",
      // WP8: the wallet-scoped reading of that same money-state doctrine, plus
      // the activity-table lock the snapshot publisher depends on.
      "src/__tests__/integration/repos/snapshot-publication-gate.int.test.ts",
      // WP11: migration 100's access path for that same gate, proved by real plans.
      "src/__tests__/integration/repos/snapshot-publication-indexes.int.test.ts",
      // F-EVM: the pending-debit compensation's in-flight SQL against the real schema.
      "src/__tests__/integration/repos/pending-debit-compensation.int.test.ts",
      "src/__tests__/integration/repos/session-control-state-wake.int.test.ts",
      // Kairos S-1: the claim-token contract and the FOR SHARE write fence.
      "src/__tests__/integration/repos/runner-lease-fence.int.test.ts",
      // Kairos S-4: the statement / connect bounds and the control pool, and
      // Stop + lease renewal under pool saturation, row and advisory lock
      // contention and DB-wide connection exhaustion.
      "src/__tests__/integration/repos/db-bounds-control-pool.int.test.ts",
      "src/__tests__/integration/repos/db-contention-stop-lease.int.test.ts",
      // Kairos S-1: a lease stolen while a tool is in flight, end to end.
      "src/__tests__/integration/engine/lease-stolen-mid-turn.int.test.ts",
      "src/__tests__/integration/repos/recovery-money-gate-race.int.test.ts",
      "src/__tests__/integration/repos/recovery-reverse-lock-order.int.test.ts",
      "src/__tests__/integration/repos/wallet-transaction-*.int.test.ts",
      "src/__tests__/integration/repos/wallet-wrap-*.int.test.ts",
      "src/__tests__/integration/repos/swap-prequotes-claim.int.test.ts",
      "src/__tests__/integration/repos/lighter-fee-*.int.test.ts",
      // Position-observation freshness watermarks, the attempt-ordered sweep and
      // the fill fee-enrichment delivery path: SQL guards no fake client can prove.
      "src/__tests__/integration/repos/lighter-position-observations.int.test.ts",
      "src/__tests__/integration/repos/lighter-fill-enrichment.int.test.ts",
      // The fill merge rule: immutable economics refuse a conflict, the account
      // half fills once, held rows never enqueue.
      "src/__tests__/integration/repos/lighter-fill-merge.int.test.ts",
      // The settlement-proven exchange row against every agent_activity CHECK.
      "src/__tests__/integration/repos/settlement-proven-activity.int.test.ts",
      // The durable refusal that retires a consent-expired key registration.
      "src/__tests__/integration/repos/lighter-key-registration-refusal.int.test.ts",
      "src/__tests__/integration/repos/lighter-lifecycle-retirement.int.test.ts",
      "src/__tests__/integration/repos/lighter-pre-send-nonce-retirement.int.test.ts",
      // Deposit repository and repair-confirmation races use this lane's real database.
      "src/__tests__/lighter/lighter-onboarding-intents-repo.test.ts",
      "src/__tests__/integration/repos/wallet-transfer-unconfirmed-repair.int.test.ts",
      "src/__tests__/integration/repos/wallet-transfer-execution-first-writer.int.test.ts",
      "src/__tests__/integration/wallet/transaction-authority-fence.int.test.ts",
      "src/__tests__/integration/agent-scan/agent-activity-staged-broadcast.int.test.ts",
      "src/__tests__/integration/agent-scan/evm-nonce-reservations.int.test.ts",
      "src/__tests__/integration/agent-scan/repair-sweep.int.test.ts",
      "src/__tests__/integration/agent-scan/vex-fee-projection.int.test.ts",
    ],
    globals: false,
    environment: "node",
    env: { VEX_LIGHTER_ONBOARDING_DB: "1" },
    globalSetup: ["src/__tests__/integration/setup/studioPostgresGlobalSetup.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    pool: "threads",
    maxWorkers: 1,
    minWorkers: 1,
  },
});
