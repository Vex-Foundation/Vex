/**
 * Continuing a mission in VEX Cloud over the real link and a small Cloud:
 * what must be true before anything stops, before anything is sent, and
 * before the mission may run here again.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredCloudLink } from "../../../secrets/cloud-link-credential.js";
import type { BlockingHandover } from "@vex-agent/db/repos/cloud-handovers.js";
import type { MissionHandoverFacts } from "@vex-agent/db/repos/mission-handover-facts.js";
import type { MissionQuiet, RecordHandoverOutcome } from "@vex-agent/engine/mission/cloud-handover.js";
import type { CloudImportFailure, CloudLinkCall, CloudWithdrawal } from "../../../cloud-link/api-client.js";
import { createCloudLink } from "../../../cloud-link/link.js";
import type { CloudImportRequest } from "../../wire.js";
import { createCloudMissions, type MissionStore } from "../missions.js";
import { facts } from "./facts.js";

vi.mock("../../../logger/index.js", () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const M = { sessionId: "s1", missionId: "m1" };
const LINK: StoredCloudLink = { linkId: "link-1", pass: "p".repeat(43), account: "me@example.com", expiresAt: "2027-12-26T00:00:00.000Z", status: "active" };
const SECRET = `0x${"ab".repeat(32)}`;
type Fail = { readonly failure: CloudImportFailure };

function computer() {
  const state = {
    vault: LINK as StoredCloudLink | null,
    facts: facts() as MissionHandoverFacts | null,
    row: null as BlockingHandover | null,
    quiet: [{ quiet: true, missionRunId: "r1" }] as MissionQuiet[],
    record: null as RecordHandoverOutcome | null,
    send: null as Fail | null,
    withdraw: "withdrawn" as CloudWithdrawal | Fail,
    stopWorks: true,
    readable: true,
    locked: false,
    end: { ok: false, failure: "unavailable" } as CloudLinkCall<{ status: "revoked" }>,
    now: Date.parse("2026-12-28T12:00:00.000Z"),
  };
  const gone = new Set<string>();
  const steps: string[] = [];
  const sent: CloudImportRequest[] = [];
  const opened: string[] = [];
  const store: MissionStore = {
    facts: async () => state.facts,
    money: async () => ({ startUsd: 100, nowUsd: 110 }),
    endsAt: () => new Date("2026-12-30T00:00:00.000Z"),
    blocking: async () => state.row,
    quiet: async () => {
      steps.push("look");
      return (state.quiet.length > 1 ? state.quiet.shift() : state.quiet[0]) ?? { quiet: false, reasons: ["run_active"] };
    },
    record: async (row) => {
      steps.push("record");
      if (state.record !== null) return state.record;
      state.row = { id: "h1", ...row, state: "sending" };
      return { outcome: "recorded" };
    },
    settle: async (_key, from, to) => {
      steps.push(to);
      if (state.row === null || !from.some((one) => one === state.row?.state)) return false;
      state.row = to === "released" || to === "withdrawn" ? null : { ...state.row, state: to, requestText: null };
      return true;
    },
  };
  const stop = vi.fn(async () => {
    steps.push("stop");
    if (state.stopWorks && state.facts !== null) state.facts = facts({ run: { ...state.facts.run, status: "stopped", endedAt: new Date(state.now) } });
    return state.stopWorks;
  });
  const sendImport = vi.fn(async (_pass: string, request: CloudImportRequest) => {
    steps.push("send");
    sent.push(request);
    return state.send !== null
      ? { ok: false as const, failure: state.send.failure }
      : { ok: true as const, value: { importId: "8d6c1a52-0f4e-4a57-9d1a-6f0f3f3a1b11", items: 1, expiresAt: "2027-01-04T00:00:00.000Z" } };
  });
  const withdrawImport = vi.fn(async (_pass: string, _key: string) => {
    steps.push("withdraw");
    return typeof state.withdraw === "string" ? { ok: true as const, value: { status: state.withdraw } } : { ok: false as const, failure: state.withdraw.failure };
  });
  const no = async () => ({ ok: false as const, failure: "unavailable" as const });
  const link = createCloudLink({
    api: { exchange: no, confirm: no, status: no, end: async () => state.end, withdrawImport },
    read: async () => (state.locked ? { kind: "locked" } : state.vault === null ? { kind: "none" } : { kind: "link", link: state.vault }),
    write: async (next) => {
      state.vault = next;
    },
    end: async (linkId) => {
      state.vault = null;
      gone.add(linkId);
    },
    hasEnded: async (linkId) => gone.has(linkId),
    listen: async () => {
      throw new Error("not here");
    },
    openBrowser: async () => undefined,
    comeForward: () => undefined,
    origin: () => "https://cloud.test",
    computer: { platform: "macos", appVersion: "0.5.0" },
    wait: async () => undefined,
  });
  const missions = createCloudMissions({
    link,
    api: { sendImport, withdrawImport },
    store,
    whenReadable: async () => {
      if (!state.readable) throw new Error("not up");
    },
    stop,
    mark: (id, shown) => JSON.stringify([id, shown]).slice(0, 64),
    openPage: async (key) => {
      opened.push(key);
      return true;
    },
    now: () => new Date(state.now),
    wait: async (ms) => {
      state.now += ms;
    },
  });
  const seal = async (): Promise<string> => {
    const view = await missions.view("s1", new AbortController().signal);
    return view.status === "ready" ? view.seal : "none";
  };
  const go = async (progress = "Note.") => missions.continueMission({ ...M, seal: await seal(), progress });
  return { state, steps, sent, opened, link, missions, stop, sendImport, withdrawImport, store, seal, go };
}

let c: ReturnType<typeof computer>;
beforeEach(() => {
  c = computer();
});
const running = () => facts({ run: { ...facts().run, status: "running", endedAt: null } });
const problem = async (answer: Promise<{ status: string; problem?: string }>) => {
  const said = await answer;
  return said.status === "refused" ? said.problem : said.status;
};

describe("continuing", () => {
  it("stops, proves, records, sends and opens, in that order", async () => {
    c.state.facts = running();
    c.state.quiet = [{ quiet: false, reasons: ["run_active"] }, { quiet: false, reasons: ["runner_busy"] }, { quiet: true, missionRunId: "r1" }];
    expect(await c.go()).toEqual({ status: "sent", expiresAt: "2027-01-04T00:00:00.000Z", opened: true });
    expect(c.steps).toEqual(["stop", "look", "look", "look", "record", "send", "offered"]);
    expect(c.opened).toEqual([c.sent[0]?.requestKey]);
    expect(c.sent[0]?.items).toEqual([
      {
        kind: "mission",
        title: "Funding",
        goal: "Trade ETH.",
        handover: {
          successCriteria: "Up 5%",
          venues: ["uniswap-v3"],
          endsAt: "2026-12-30T00:00:00.000Z",
          stoppedAt: "2026-12-28T12:00:00.000Z",
          progress: "Note.",
          staysBehind: [],
        },
      },
    ]);
  });

  it("does not stop a mission that ended already, and an emptied note is none", async () => {
    expect(await problem(c.go("  "))).toBe("sent");
    expect(c.stop).not.toHaveBeenCalled();
    expect(c.sent[0]?.items[0]).toMatchObject({ handover: { progress: null, stoppedAt: "2026-12-28T11:00:00.000Z" } });
  });

  it.each([
    ["it is not connected", () => { c.state.vault = null; }, "not_connected"],
    ["the mission changed", () => { c.state.facts = facts({ goal: "Trade SOL." }); }, "mission_changed"],
    ["another mission took its place", () => { c.state.facts = facts({ id: "m2" }); }, "mission_gone"],
    ["the goal holds a key", () => { c.state.facts = facts({ goal: `Use ${SECRET}` }); }, "mission_cannot_move"],
    ["it used only what is not there", () => { c.state.facts = facts({}, { used: [{ toolId: "pendle.pt.buy", chainId: "1", chain: null, environment: null }] }); }, "mission_cannot_move"],
    ["it was sent already", () => { c.state.row = { id: "h", ...M, linkId: "link-1", requestKey: "k", requestText: null, state: "offered" }; }, "mission_sent"],
  ])("stops and sends nothing when %s", async (_name, change, why) => {
    c.state.facts = running();
    const seal = await c.seal();
    change();
    if (c.state.facts !== null) c.state.facts = { ...c.state.facts, run: running().run };
    expect(await problem(c.missions.continueMission({ ...M, seal, progress: "" }))).toBe(why);
    expect(c.steps).toEqual([]);
  });

  it("stops nothing for a note with a key or a note that is too long", async () => {
    c.state.facts = running();
    expect(await problem(c.go(`My key is ${SECRET}`))).toBe("mission_cannot_move");
    expect(await problem(c.go("a ".repeat(2_500)))).toBe("mission_cannot_move");
    expect(c.steps).toEqual([]);
  });

  it("stops nothing when the mission cannot be read", async () => {
    c.state.facts = running();
    const seal = await c.seal();
    c.store.facts = async () => Promise.reject(new Error("db"));
    expect(await problem(c.missions.continueMission({ ...M, seal, progress: "" }))).toBe("data_unavailable");
    expect(c.steps).toEqual([]);
  });

  it("does nothing before the database is up", async () => {
    const seal = await c.seal();
    c.state.readable = false;
    expect(await problem(c.missions.continueMission({ ...M, seal, progress: "" }))).toBe("data_unavailable");
    expect(await problem(c.missions.sendAgain(M))).toBe("data_unavailable");
    expect(await problem(c.missions.takeBack({ ...M, confirmed: true }))).toBe("data_unavailable");
    await expect(c.missions.handover(M)).rejects.toThrow();
    expect(c.steps).toEqual([]);
  });

  it("sends nothing when it could not be stopped", async () => {
    c.state.facts = running();
    c.state.stopWorks = false;
    expect(await problem(c.go())).toBe("mission_not_stopped");
    expect(c.steps).toEqual(["stop"]);
  });

  it("sends nothing when it does not get quiet, and says why", async () => {
    c.state.facts = running();
    c.state.quiet = [{ quiet: false, reasons: ["lighter_unresolved"] }];
    const answer = await c.go();
    expect(answer).toMatchObject({ status: "refused", problem: "mission_not_quiet" });
    expect(answer.status === "refused" && answer.message).toContain("Lighter");
    expect(c.sendImport).not.toHaveBeenCalled();
    expect(c.state.row).toBeNull();
  });

  it("sends nothing when the proof cannot be read", async () => {
    c.store.quiet = async () => Promise.reject(new Error("db"));
    expect(await problem(c.go())).toBe("mission_not_quiet");
    expect(c.sendImport).not.toHaveBeenCalled();
  });

  it("sends nothing when something began between the proof and the row", async () => {
    c.state.record = { outcome: "not_quiet", reasons: ["run_active"] };
    expect(await problem(c.go())).toBe("mission_not_quiet");
    expect(c.sendImport).not.toHaveBeenCalled();
  });

  it.each(["rate_limited", "invalid_request", "too_large", "too_many_imports"] satisfies CloudImportFailure[])(
    "frees the mission again after a clear no: %s",
    async (failure) => {
      c.state.send = { failure };
      expect((await c.go()).status).toBe("refused");
      expect(c.steps.at(-1)).toBe("released");
      expect(c.state.row).toBeNull();
    },
  );

  it("keeps it blocked when there was no clear answer, and sends the same thing again", async () => {
    c.state.send = { failure: "unavailable" };
    expect(await problem(c.go())).toBe("unavailable");
    expect(c.state.row?.state).toBe("sending");
    // A no to the second try says nothing about the first one.
    c.state.send = { failure: "rate_limited" };
    expect((await c.missions.sendAgain(M)).status).toBe("refused");
    expect(c.state.row?.state).toBe("sending");
    c.state.send = null;
    expect(await c.missions.sendAgain(M)).toMatchObject({ status: "sent", opened: true });
    expect(c.state.row?.state).toBe("offered");
    expect(new Set(c.sent.map((request) => JSON.stringify(request))).size).toBe(1);
    expect(await problem(c.missions.sendAgain(M))).toBe("mission_sent");
  });

  it("does not send again to another account", async () => {
    c.state.send = { failure: "unavailable" };
    await c.go();
    c.state.vault = { ...LINK, linkId: "link-2" };
    expect(await problem(c.missions.sendAgain(M))).toBe("mission_other_account");
    expect(c.sent).toHaveLength(1);
  });

  it("answers a second press at once and changes nothing", async () => {
    const seal = await c.seal();
    const both = await Promise.all([1, 2].map(() => problem(c.missions.continueMission({ ...M, seal, progress: "" }))));
    expect(both.sort()).toEqual(["busy", "sent"]);
    expect(c.sent).toHaveLength(1);
  });
});

describe("taking it back", () => {
  beforeEach(async () => {
    await c.go();
    c.steps.length = 0;
  });
  const back = (confirmed = false) => c.missions.takeBack({ ...M, confirmed });

  it("frees it once VEX Cloud gave it back", async () => {
    expect(await back()).toEqual({ status: "free" });
    expect(c.steps).toEqual(["withdraw", "withdrawn"]);
    expect(c.withdrawImport.mock.calls[0]?.[1]).toBe(c.sent[0]?.requestKey);
    expect(await back()).toEqual({ status: "free" });
  });

  it("never frees one that was started, whatever the user says", async () => {
    c.state.withdraw = "started";
    expect(await back(true)).toEqual({ status: "started" });
    expect(c.state.row?.state).toBe("started");
    c.state.withdraw = "unknown";
    expect(await back(true)).toEqual({ status: "started" });
  });

  it("is unsure when VEX Cloud answers that it does not know it, and frees it only after the user looked", async () => {
    c.state.withdraw = "unknown";
    expect(await back()).toEqual({ status: "unsure" });
    expect(c.state.row?.state).toBe("offered");
    expect(await back(true)).toEqual({ status: "free" });
    expect(c.steps.at(-1)).toBe("released");
  });

  it.each([
    ["VEX Cloud is out of reach", () => { c.state.withdraw = { failure: "unavailable" }; }, "unavailable"],
    ["VEX Cloud asks to wait", () => { c.state.withdraw = { failure: "rate_limited" }; }, "rate_limited"],
    ["this is switched off there", () => { c.state.withdraw = { failure: "not_available" }; }, "not_available"],
    ["the vault is locked", () => { c.state.locked = true; }, "locked"],
    ["the link is gone and nobody knows how", () => { c.state.vault = null; }, "not_connected"],
    ["the disconnect was never answered", () => { c.state.vault = { ...LINK, status: "ending" }; }, "not_connected"],
    ["another account is connected", () => { c.state.vault = { ...LINK, linkId: "link-2" }; }, "mission_other_account"],
  ])("stays blocked without an answer, whatever the user says: %s", async (_name, change, why) => {
    change();
    for (const confirmed of [false, true]) expect(await problem(back(confirmed))).toBe(why);
    expect(c.state.row?.state).toBe("offered");
    expect(c.steps.filter((step) => step !== "withdraw")).toEqual([]);
  });

  it("goes by a disconnect that VEX Cloud confirmed, and still asks the user to look", async () => {
    c.state.end = { ok: true, value: { status: "revoked" } };
    await c.link.disconnect();
    expect(await back()).toEqual({ status: "unsure" });
    expect(c.state.row?.state).toBe("offered");
    // Another account connected since changes nothing, and never sees the old key.
    c.state.vault = { ...LINK, linkId: "link-2" };
    expect(await back()).toEqual({ status: "unsure" });
    expect(await back(true)).toEqual({ status: "free" });
    expect(c.withdrawImport).not.toHaveBeenCalled();
  });

  it("finishes a disconnect that was not answered before", async () => {
    await c.link.disconnect();
    expect(await problem(back(true))).toBe("not_connected");
    c.state.end = { ok: true, value: { status: "revoked" } };
    expect(await back()).toEqual({ status: "unsure" });
  });

  it("learns from the answer itself that the link ended", async () => {
    c.state.withdraw = { failure: "link_ended" };
    expect(await back()).toEqual({ status: "unsure" });
    expect(c.state.row?.state).toBe("offered");
  });

  it("asks once more even when the user says they looked", async () => {
    await back(true);
    expect(c.steps[0]).toBe("withdraw");
  });

  it("does nothing for a mission of another chat", async () => {
    if (c.state.row !== null) c.state.row = { ...c.state.row, sessionId: "s2" };
    await back(true);
    expect(c.steps).toEqual([]);
    expect(await c.missions.handover(M)).toEqual({ state: null });
    expect(await problem(c.missions.open(M))).toBe("mission_gone");
  });
});

describe("the view", () => {
  const view = async () => c.missions.view("s1", new AbortController().signal);

  it("shows what goes and what does not", async () => {
    c.state.facts = facts({}, { orders: [{ environment: "core", symbol: "ETH", side: "sell", amount: "0.1", price: "2000", trigger: null }] });
    expect(await view()).toMatchObject({
      status: "ready", missionId: "m1", title: "Funding", running: false, goesOn: ["Token swaps, on Uniswap"], cannotGoOn: [],
      staysBehind: ["Open order: sell 0.1 ETH at 2000, on Lighter."], notes: [],
    });
    expect(c.steps).toEqual([]);
  });

  it("shows a mission that was sent, also when nothing is connected", async () => {
    await c.go();
    c.state.vault = null;
    expect(await view()).toEqual({ status: "handed_over", missionId: "m1", state: "offered" });
  });

  it("says so when nothing ran or nothing can be read", async () => {
    c.state.facts = null;
    expect(await view()).toMatchObject({ problem: "mission_never_ran" });
    c.store.facts = async () => Promise.reject(new Error("db"));
    expect(await view()).toMatchObject({ problem: "data_unavailable" });
  });

  it("says that rules which are too long are not sent, and sends none of them", async () => {
    c.state.facts = facts({ successCriteriaJson: ["Up. ".repeat(700)] });
    expect(await view()).toMatchObject({ notes: [expect.stringContaining("not sent")] });
    await c.go();
    expect(c.sent[0]?.items[0]).toMatchObject({ handover: { successCriteria: null } });
  });

  it("does not take a goal that is too long, instead of cutting it", async () => {
    c.state.facts = facts({ goal: "Trade. ".repeat(700) });
    expect(await view()).toMatchObject({ problem: "mission_cannot_move" });
  });
});
