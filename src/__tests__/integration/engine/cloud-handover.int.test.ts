/**
 * A mission continued in VEX Cloud, against real Postgres: the proof that it
 * is quiet here, the row that keeps it so, and every way a run could begin.
 *
 * Only a database can answer these. The proof is SQL over real states, and
 * "a run and a handover never both win" is a statement about two transactions
 * meeting on one lock.
 */

import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@vex-agent/inference/registry.js", () => ({
  resolveProvider: async () => ({ id: "openrouter", loadConfig: async () => ({ model: "test/model" }) }),
}));

import { execute, queryOne } from "@vex-agent/db/client.js";
import { findBlockingHandover, settleHandover } from "@vex-agent/db/repos/cloud-handovers.js";
import { readMissionHandoverFacts } from "@vex-agent/db/repos/mission-handover-facts.js";
import { getMission } from "@vex-agent/db/repos/missions.js";
import { prepareMissionRecover } from "@vex-agent/engine/core/runner/recover-prepare.js";
import { absentBaseline } from "@vex-agent/engine/mission/baseline.js";
import { readMissionQuiet, recordMissionHandover } from "@vex-agent/engine/mission/cloud-handover.js";
import { commitMissionStart } from "@vex-agent/engine/mission/commit-start.js";
import { computeContractHash, CONTRACT_HASH_VERSION } from "@vex-agent/engine/mission/contract-hash.js";
import { missionToDraft } from "@vex-agent/engine/mission/mapper.js";
import { renewMission } from "@vex-agent/engine/mission/renew.js";
import { restartMissionWithInstruction } from "@vex-agent/engine/mission/restart-with-instruction.js";
import { buildMissionRunContractSnapshot } from "@vex-agent/engine/mission/run-contract.js";
import { claimRunLeaseAndFlipToRunning } from "@vex-agent/engine/runtime/lease-and-status.js";
import { makeSession, resetDb } from "../setup/fixtures.js";

const WALLET = `0x${"1".repeat(40)}`;
let sessionId: string;
let missionId: string;
let runId: string;

async function insert(table: string, values: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(values);
  await execute(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map((_, n) => `$${n + 1}`).join(", ")})`,
    Object.values(values),
  );
}

/** An accepted mission, ready to start. */
async function mission(over: Record<string, unknown> = {}): Promise<string> {
  const id = `mission-${randomUUID()}`;
  await insert("missions", {
    id, root_session_id: sessionId, status: "ready", title: "Funding", goal: "Trade ETH.",
    capital_source_json: JSON.stringify({ capitalSource: "wallet", startingCapital: "100 USDC" }),
    success_criteria_json: JSON.stringify(["Up 5%"]), stop_conditions_json: JSON.stringify(["Down 5%"]),
    risk_profile: "low", allowed_protocols: ["uniswap"], allowed_chains: ["base"], allowed_wallets: [WALLET], ...over,
  });
  const row = await getMission(id);
  if (row === null) throw new Error("no mission");
  await execute(
    `UPDATE missions SET accepted_contract_hash = $2, accepted_contract_at = NOW(), accepted_contract_by = 'host',
            contract_hash_version = $3 WHERE id = $1`,
    [id, computeContractHash(missionToDraft(row), CONTRACT_HASH_VERSION), CONTRACT_HASH_VERSION],
  );
  return id;
}

async function run(id: string, status: string, startedMinutesAgo = 60): Promise<string> {
  const row = await getMission(id);
  if (row === null) throw new Error("no mission");
  const made = `run-${randomUUID()}`;
  await insert("mission_runs", {
    id: made, mission_id: id, session_id: sessionId, status,
    contract_snapshot_json: JSON.stringify(buildMissionRunContractSnapshot(row)),
    started_at: new Date(Date.now() - startedMinutesAgo * 60_000),
    ended_at: status === "running" || status.startsWith("paused") ? null : new Date(),
  });
  return made;
}

async function execution(over: Record<string, unknown> = {}): Promise<number> {
  const row = await queryOne<{ id: number }>(
    `INSERT INTO protocol_executions (tool_id, namespace, session_id, params, result, success, external_refs, execution_status, created_at)
     VALUES ($1, 'x', $2, $3::jsonb, '{}'::jsonb, true, '{}'::jsonb, $4, $5) RETURNING id`,
    [over.tool_id ?? "uniswap.swap.execute", over.session_id === undefined ? sessionId : over.session_id,
      JSON.stringify(over.params ?? {}), over.execution_status ?? "succeeded", over.created_at ?? new Date()],
  );
  return row?.id ?? 0;
}

async function order(state: string, over: Record<string, unknown> = {}): Promise<void> {
  const preview = `preview-${randomUUID()}`;
  const terms = {
    session_id: sessionId, match_hash: "a".repeat(64), environment: "core", account_index: 7, api_key_index: 7,
    market_index: 0, side: "sell", base_amount_integer: "1000", price_integer: "200000", order_type: "limit",
    time_in_force: "good-till-time", reduce_only: false, order_expiry_ms: Date.now() + 3_600_000,
    client_order_index_policy: "vex_assigned_uint48", provider_version: "fixture",
    expires_at: new Date(Date.now() + 3_600_000), ...over,
  };
  await insert("lighter_order_previews", {
    ...terms, preview_id: preview, live_source_json: "{}",
    preview_json: JSON.stringify({ symbol: "ETH", baseAmount: { display: "0.1" }, price: { display: "2000" }, triggerPrice: { display: null } }),
  });
  const signed = state !== "approval_pending";
  const hash = randomUUID();
  await insert("lighter_order_execution_intents", {
    ...terms, match_hash: randomUUID().replaceAll("-", "").repeat(2), intent_id: `intent-${randomUUID()}`, preview_id: preview, credential_ref_json: "{}",
    approval_status: "approved", decided_at: new Date(), execution_state: state,
    ...(signed && {
      nonce_reservation_id: "r", nonce_value: "1", signer_tx_hash: hash, signed_at: new Date(), client_order_index: "1",
      pre_submit_revalidation_json: "{}", pre_submit_revalidated_at: new Date(),
    }),
    ...(signed && state !== "signed" && { submitted_tx_hash: hash, submitted_at: new Date(), submit_code: 200, api_accepted_at: new Date() }),
    ...(state === "ambiguous" && { ambiguous_reason: "no answer", ambiguous_at: new Date() }),
    ...(["open", "partially_filled", "filled"].includes(state) && {
      provider_outcome_source: "active_order", provider_outcome_json: "{}", provider_order_status: state, provider_outcome_checked_at: new Date(),
    }),
  });
}

const look = async (): Promise<readonly string[]> => {
  const state = await readMissionQuiet({ sessionId, missionId });
  return state.quiet ? [] : state.reasons;
};
const record = (key = randomUUID()) =>
  recordMissionHandover({ sessionId, missionId, linkId: "link-1", requestKey: key, requestText: "{}" });
const start = (id = missionId) =>
  commitMissionStart({ missionId: id, runId: `run-${randomUUID()}`, baseline: absentBaseline("no_allowed_wallets") });

beforeEach(async () => {
  await resetDb();
  sessionId = await makeSession();
  missionId = await mission();
  runId = await run(missionId, "stopped");
});

describe("proven quiet", () => {
  it("is a stopped mission with nothing open", async () => {
    expect(await look()).toEqual([]);
  });

  it.each(["running", "paused_wake", "paused_error", "paused_user", "something_new"])("is not a run that is %s", async (status) => {
    await execute(`UPDATE mission_runs SET status = $2 WHERE id = $1`, [runId, status]);
    expect(await look()).toContain("run_active");
  });

  it("is not a mission that never ran, or another chat's", async () => {
    await execute(`DELETE FROM mission_runs`);
    expect(await look()).toEqual(["run_active"]);
  });

  it("waits for the runner to let go, but not for a lease that ran out", async () => {
    await execute(
      `INSERT INTO runner_leases (session_id, owner_id, process_kind, expires_at) VALUES ($1, 'o', 'test', NOW() + interval '1 minute')`,
      [sessionId],
    );
    expect(await look()).toEqual(["runner_busy"]);
    await execute(`UPDATE runner_leases SET expires_at = NOW() - interval '1 second'`);
    expect(await look()).toEqual([]);
  });

  it("sees an execution with no session, since the mission began", async () => {
    await execution({ session_id: null, execution_status: "intent", created_at: new Date(Date.now() - 2 * 3_600_000) });
    expect(await look()).toEqual([]);
    await execution({ session_id: null, execution_status: "intent" });
    expect(await look()).toEqual(["money_unresolved"]);
  });

  it("sees an execution of this chat however old, and not another chat's", async () => {
    await execution({ session_id: await makeSession(), execution_status: "intent" });
    expect(await look()).toEqual([]);
    await execution({ execution_status: "intent", created_at: new Date(0) });
    expect(await look()).toEqual(["money_unresolved"]);
  });

  it("waits for an approval that is still on the screen", async () => {
    await execute(
      `INSERT INTO approval_queue (id, tool_call, reasoning, status, session_id) VALUES ('a', '{}'::jsonb, 'r', 'pending', $1)`,
      [sessionId],
    );
    expect(await look()).toEqual(["approval_waiting"]);
  });

  it.each(["signed", "submitted", "api_accepted", "sequencer_pending", "ambiguous", "approval_pending"])(
    "is not a Lighter order that is %s",
    async (state) => {
      await order(state);
      expect(await look()).toEqual(["lighter_unresolved"]);
    },
  );

  it("lets an order that rests on the book stay", async () => {
    await order("open");
    await order("filled");
    expect(await look()).toEqual([]);
  });

  it("finds the one open question behind more than a hundred others", async () => {
    const other = sessionId;
    sessionId = await makeSession();
    for (let n = 0; n < 120; n += 1) await order("ambiguous");
    sessionId = other;
    expect(await look()).toEqual([]);
    await order("ambiguous");
    expect(await look()).toEqual(["lighter_unresolved"]);
  });

  it("is never the answer when something could not be read", async () => {
    await execute(`ALTER TABLE lighter_oco_execution_intents RENAME TO hidden_oco`);
    try {
      await expect(look()).rejects.toThrow();
      await expect(record()).rejects.toThrow();
      expect(await findBlockingHandover(missionId)).toBeNull();
    } finally {
      await execute(`ALTER TABLE hidden_oco RENAME TO lighter_oco_execution_intents`);
    }
  });
});

describe("the row", () => {
  it("is not written for a mission that is not quiet", async () => {
    await order("ambiguous");
    expect(await record()).toEqual({ outcome: "not_quiet", reasons: ["lighter_unresolved"] });
    expect(await findBlockingHandover(missionId)).toBeNull();
  });

  it("is one per mission, also for two at once", async () => {
    const both = await Promise.all([record(), record()]);
    expect(both.map((one) => one.outcome).sort()).toEqual(["already_handed_over", "recorded"]);
  });

  it("keeps the exact sending until the answer is clear, and `started` is final", async () => {
    const key = randomUUID();
    await record(key);
    expect(await findBlockingHandover(missionId)).toMatchObject({ state: "sending", requestKey: key, requestText: "{}", linkId: "link-1" });
    expect(await settleHandover(key, ["sending"], "offered")).toBe(true);
    expect(await findBlockingHandover(missionId)).toMatchObject({ state: "offered", requestText: null });
    expect(await settleHandover(key, ["sending"], "released")).toBe(false);
    expect(await settleHandover(key, ["sending", "offered"], "started")).toBe(true);
    expect(await settleHandover(key, ["sending", "offered"], "released")).toBe(false);
    expect(await findBlockingHandover(missionId)).toMatchObject({ state: "started" });
  });

  it("can follow one that was taken back", async () => {
    const key = randomUUID();
    await record(key);
    await settleHandover(key, ["sending", "offered"], "withdrawn");
    expect(await findBlockingHandover(missionId)).toBeNull();
    expect(await record()).toEqual({ outcome: "recorded" });
  });
});

describe("no run begins here meanwhile", () => {
  it("not by a start or a restart, until it is taken back", async () => {
    const key = randomUUID();
    await record(key);
    expect(await start()).toEqual({ outcome: "continued_in_cloud" });
    await settleHandover(key, ["sending"], "released");
    expect(await start()).toMatchObject({ outcome: "committed" });
  });

  it("not by a recovery", async () => {
    await execute(`UPDATE mission_runs SET status = 'failed'`);
    const key = randomUUID();
    await record(key);
    expect(await prepareMissionRecover({ sessionId })).toEqual({ outcome: "continued_in_cloud" });
    // It let go of the chat again.
    expect(await look()).toEqual([]);
    await settleHandover(key, ["sending"], "withdrawn");
    const recovered = await prepareMissionRecover({ sessionId });
    expect(recovered.outcome).toBe("prepared");
    if (recovered.outcome === "prepared") await recovered.prepared.sessionLease.release();
  });

  it("not by renewing it, nor by a copy that was made before", async () => {
    const copy = await mission({ renewed_from_mission_id: missionId });
    const second = await mission({ renewed_from_mission_id: copy });
    await record();
    expect(await renewMission({ sessionId, previousMissionId: missionId })).toEqual({ outcome: "continued_in_cloud" });
    expect(await start(copy)).toEqual({ outcome: "continued_in_cloud" });
    expect(await start(second)).toEqual({ outcome: "continued_in_cloud" });
  });

  it("not by any member of its family, whichever one was sent", async () => {
    const child = await mission({ renewed_from_mission_id: missionId });
    const sibling = await mission({ renewed_from_mission_id: missionId });
    const grandchild = await mission({ renewed_from_mission_id: child });
    await execute(`UPDATE mission_runs SET status = 'failed'`);
    const childRun = await run(child, "stopped", 30);
    const sent = { sessionId, missionId: child, linkId: "link-1", requestKey: randomUUID(), requestText: "{}" };
    expect(await recordMissionHandover(sent)).toEqual({ outcome: "recorded" });
    await execute(`DELETE FROM mission_runs WHERE id <> $1 AND id <> $2`, [runId, childRun]);

    expect(await prepareMissionRecover({ sessionId })).toEqual({ outcome: "continued_in_cloud" });
    expect(await renewMission({ sessionId, previousMissionId: missionId })).toEqual({ outcome: "continued_in_cloud" });
    for (const id of [missionId, child, sibling, grandchild]) expect(await start(id)).toEqual({ outcome: "continued_in_cloud" });
    expect(await restartMissionWithInstruction({ sessionId, missionId, instruction: "Go on." })).toEqual({ outcome: "continued_in_cloud" });
    // Nor is another of them sent beside it.
    expect(await record()).toEqual({ outcome: "already_handed_over" });
    expect(await findBlockingHandover(sibling)).toMatchObject({ missionId: child, requestKey: sent.requestKey });
  });

  it("finds an answer in a family that goes in a circle", async () => {
    const child = await mission({ renewed_from_mission_id: missionId });
    await execute(`UPDATE missions SET renewed_from_mission_id = $2 WHERE id = $1`, [missionId, child]);
    expect(await findBlockingHandover(missionId)).toBeNull();
    await record();
    expect(await start(child)).toEqual({ outcome: "continued_in_cloud" });
  });

  it("not by resuming, retrying or waking the run that ended", async () => {
    await record();
    for (const from of ["paused_wake", "paused_error", "paused_user", "running"] as const)
      expect(
        await claimRunLeaseAndFlipToRunning({
          sessionId, missionRunId: runId, fromStatuses: [from], ownerId: "o", processKind: "test", ttlMs: 60_000,
        }),
      ).toEqual({ outcome: "status_mismatch", currentStatus: "stopped" });
  });

  it("leaves another mission of the same chat alone", async () => {
    await record();
    expect(await start(await mission())).toMatchObject({ outcome: "committed" });
  });

  it("a start and a handover at the same moment: exactly one of them wins", async () => {
    for (let n = 0; n < 15; n += 1) {
      await execute(`DELETE FROM cloud_handovers`);
      await execute(`DELETE FROM mission_runs WHERE id <> $1`, [runId]);
      const [began, sent] = await Promise.all(n % 2 === 0 ? [start(), record()] : [record(), start()].reverse());
      const outcomes = [began, sent].map((one) => (one as { outcome: string }).outcome).sort();
      expect([["committed", "not_quiet"], ["continued_in_cloud", "recorded"]]).toContainEqual(outcomes);
    }
  });
});

describe("what is known of it", () => {
  it("is null for a chat where nothing ran", async () => {
    expect(await readMissionHandoverFacts(await makeSession())).toBeNull();
  });

  it("names what it used and what is still open", async () => {
    const id = await execution({ params: { chain: "Base" } });
    await insert("agent_activity", {
      protocol_execution_id: id, event_role: "swap", kind: "swap", protocol: "uniswap", chain_id: 8453, wallet_address: WALLET,
      session_id: sessionId, status: "confirmed", tx_hash: `0x${"2".repeat(64)}`, confirmed_at: new Date(), from_address: WALLET, nonce: 1,
      executed_amount_in_human: "10", executed_amount_in_raw: "10", executed_amount_out_human: "0.004", executed_amount_out_raw: "4",
      token_in_symbol: "USDC", token_out_symbol: "ETH",
    });
    await order("open");
    await order("filled", { market_index: 2_050, environment: "rhc" });
    await insert("lighter_position_market_state", {
      environment: "core", account_index: 7, market_index: 0, observed_at: new Date(), observation_id: "o", open: true,
      position: JSON.stringify({ marketSymbol: "ETH", size: "-0.5" }),
    });
    const facts = await readMissionHandoverFacts(sessionId);
    expect(facts).toMatchObject({
      mission: { id: missionId },
      run: { id: runId, status: "stopped" },
      used: [{ toolId: "uniswap.swap.execute", chainId: "8453", chain: "base", environment: null }],
      orders: [{ environment: "core", symbol: "ETH", side: "sell", amount: "0.1", price: "2000", trigger: null }],
      positions: [{ environment: "core", symbol: "ETH", size: "-0.5" }],
      positionsUnread: true,
      done: [{ kind: "swap", protocol: "uniswap", count: 1 }],
      bought: ["ETH"],
      failed: 0,
    });
    expect(facts?.usedLighter).toHaveLength(2);
    expect(facts?.recent).toHaveLength(1);
  });
});
