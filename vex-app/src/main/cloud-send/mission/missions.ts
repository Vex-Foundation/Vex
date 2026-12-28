/**
 * Continuing one mission in VEX Cloud: look, stop, prove quiet, block it
 * here, send, open the page. And the way back.
 *
 * The order is the safety. The row that keeps the mission from running here
 * is written after the proof and before the sending, so no crash and no lost
 * answer leaves a mission that may run in both places. A sending that was
 * clearly refused frees the mission again; one without a clear answer keeps
 * it blocked, and trying again is the same sending under the same key. Only
 * VEX Cloud's own answer frees a mission that may be there: silence never
 * does, whatever the user says.
 *
 * Nothing here cancels or closes an order, a stop or a position. Only the
 * user's own press reaches this module.
 */

import { randomUUID } from "node:crypto";
import type {
  CloudMissionContinueInput,
  CloudMissionHandover,
  CloudMissionInput,
  CloudMissionSent,
  CloudMissionTakeBackInput,
  CloudMissionTakeBackResult,
  CloudMissionView,
} from "@shared/schemas/cloud-mission.js";
import { CLOUD_MISSION_PROGRESS_MAX } from "@shared/schemas/cloud-mission.js";
import { CLOUD_SEND_TEXT_LIMITS, type CloudSendOpenResult, type CloudSendRefused } from "@shared/schemas/cloud-send.js";
import { cleanLine, cleanText, clip } from "@shared/plain-text.js";
import type { BlockingHandover } from "@vex-agent/db/repos/cloud-handovers.js";
import type { MissionHandoverFacts } from "@vex-agent/db/repos/mission-handover-facts.js";
import type { MissionQuiet, NotQuietReason, RecordHandoverOutcome } from "@vex-agent/engine/mission/cloud-handover.js";
import type { CloudImportFailure, CloudLinkApi, CloudLinkCall, CloudWithdrawal } from "../../cloud-link/api-client.js";
import type { CloudLink } from "../../cloud-link/link.js";
import { log } from "../../logger/index.js";
import { holdsSecret } from "../secrets.js";
import { linkRefusal } from "../send.js";
import { type CloudImportItem, type CloudImportRequest, cloudImportRequestSchema, MAX_BODY_BYTES } from "../wire.js";
import { REASONS, refused } from "../words.js";
import { leftBehind } from "./leftovers.js";
import { type Money, progressNote } from "./progress.js";
import { venuesOf } from "./venues.js";

/** How long the stop may take to be proven, and how often it is looked at. */
const QUIET_MS = 60_000;
/** A mission that had ended already has nothing left to wait for but a last write. */
const ENDED_MS = 5_000;
const LOOK_MS = 500;

export interface MissionStore {
  facts(sessionId: string): Promise<MissionHandoverFacts | null>;
  money(facts: MissionHandoverFacts): Promise<Money>;
  endsAt(facts: MissionHandoverFacts): Date | null;
  blocking(missionId: string): Promise<BlockingHandover | null>;
  quiet(mission: CloudMissionInput): Promise<MissionQuiet>;
  record(row: CloudMissionInput & { readonly linkId: string; readonly requestKey: string; readonly requestText: string }): Promise<RecordHandoverOutcome>;
  settle(requestKey: string, from: readonly ("sending" | "offered")[], to: "offered" | "started" | "withdrawn" | "released"): Promise<boolean>;
}

export interface CloudMissionsDeps {
  readonly link: Pick<CloudLink, "view" | "use" | "refresh" | "hasEnded">;
  readonly api: Pick<CloudLinkApi, "sendImport" | "withdrawImport">;
  readonly store: MissionStore;
  readonly whenReadable: (signal: AbortSignal) => Promise<void>;
  /** The app's own Stop. False when it failed. */
  readonly stop: (sessionId: string) => Promise<boolean>;
  /** A mark of what the user was shown of the mission itself. */
  readonly mark: (missionId: string, shown: object) => string;
  readonly openPage: (requestKey: string) => Promise<boolean>;
  readonly now: () => Date;
  readonly wait: (ms: number) => Promise<void>;
}

export interface CloudMissions {
  view(sessionId: string, signal: AbortSignal): Promise<CloudMissionView>;
  /** Stops the mission, proves it quiet, sends it and opens it in Cloud. */
  continueMission(input: CloudMissionContinueInput): Promise<CloudMissionSent>;
  /** The sending that had no clear answer, once more and unchanged. */
  sendAgain(input: CloudMissionInput): Promise<CloudMissionSent>;
  open(input: CloudMissionInput): Promise<CloudSendOpenResult>;
  handover(input: CloudMissionInput): Promise<CloudMissionHandover>;
  takeBack(input: CloudMissionTakeBackInput): Promise<CloudMissionTakeBackResult>;
}

const STILL: Readonly<Record<NotQuietReason, string>> = {
  run_active: "its run has not ended yet",
  runner_busy: "Vex is still finishing its last step",
  wake_pending: "Vex still plans to wake up in this chat",
  approval_waiting: "an approval in this chat waits for you",
  money_unresolved: "the outcome of a transaction is not known yet",
  lighter_unresolved: "the outcome of an order or another action on Lighter is not known yet",
};

const NO_ANSWER =
  "VEX Cloud gave no answer, so this mission may still be waiting or running there. It stays stopped here. Try again when this computer is connected to VEX Cloud.";
const WAIT = "VEX Cloud asks to wait. This mission stays stopped here. Try again in a minute.";
const OTHER_LINK =
  "This mission was sent over another connection, and VEX Cloud has not confirmed that it ended. The mission may still be waiting or running there, so it stays stopped here.";

function notQuiet(reasons: readonly NotQuietReason[]): CloudSendRefused {
  const why = [...new Set(reasons.map((reason) => STILL[reason]))].slice(0, 2).join(", and ");
  return refused("mission_not_quiet", [], `Nothing was sent: ${why}. The mission stays stopped here. Try again in a moment.`);
}

/** The words of the mission itself, as they would be sent, or why it cannot go. */
function wordsOf({ mission }: MissionHandoverFacts):
  | { readonly title: string | null; readonly goal: string; readonly successCriteria: string | null; readonly notes: string[] }
  | CloudSendRefused {
  const goal = cleanText(mission.goal ?? "");
  const rules = cleanText(mission.successCriteriaJson.map((rule) => cleanLine(String(rule))).join("\n"));
  if (holdsSecret(goal) || holdsSecret(rules)) return refused("mission_cannot_move", [], REASONS.missionSecret);
  if (goal === "") return refused("mission_cannot_move", [], REASONS.empty);
  if (goal.length > CLOUD_SEND_TEXT_LIMITS.mission) return refused("mission_cannot_move", [], REASONS.missionTooLong);
  const secretTitle = holdsSecret(mission.title ?? "");
  const notes: string[] = [];
  if (secretTitle) notes.push("Its name seems to hold a password or a key, so it goes without a name.");
  if (rules.length > 2_000) notes.push("Its rules for success are too long for VEX Cloud, so they are not sent.");
  return {
    title: secretTitle ? null : clip(cleanLine(mission.title ?? ""), 120) || null,
    goal,
    successCriteria: rules === "" || rules.length > 2_000 ? null : rules,
    notes,
  };
}

const isOver = (facts: MissionHandoverFacts): boolean => ["completed", "failed", "stopped", "cancelled"].includes(facts.run.status);

export function createCloudMissions(deps: CloudMissionsDeps): CloudMissions {
  const { store } = deps;
  let working = false;
  /** Right after a start of the app the database may still be coming up. */
  const ready = async (): Promise<void> => deps.whenReadable(new AbortController().signal);

  /** One at a time: a second press while the first is on its way changes nothing. */
  async function once<T>(run: () => Promise<T | CloudSendRefused>): Promise<T | CloudSendRefused> {
    if (working) return refused("busy");
    working = true;
    try {
      try {
        await ready();
      } catch (cause) {
        failed("database", cause);
        return refused("data_unavailable");
      }
      return await run();
    } finally {
      working = false;
    }
  }

  /** What the user is shown of one mission; `mark` covers the part that must not change unseen. */
  function shown(facts: MissionHandoverFacts) {
    const words = wordsOf(facts);
    if ("status" in words) return words;
    const venues = venuesOf(facts);
    if (venues.impossible)
      return refused(
        "mission_cannot_move",
        [],
        `VEX Cloud cannot go on with this mission: it has no ${venues.cannotGoOn.join(", ")}. Nothing was stopped.`,
      );
    const endsAt = store.endsAt(facts);
    const { title, goal, successCriteria } = words;
    const seal = deps.mark(facts.mission.id, { title, goal, successCriteria });
    return { words, venues, endsAt, seal };
  }

  /** This chat's mission, unless another one took its place. */
  async function factsOf({ sessionId, missionId }: CloudMissionInput): Promise<MissionHandoverFacts | null> {
    const facts = await store.facts(sessionId);
    return facts?.mission.id === missionId ? facts : null;
  }

  /** The row for this mission in this chat, or null. */
  async function blocking({ sessionId, missionId }: CloudMissionInput): Promise<BlockingHandover | null> {
    const row = await store.blocking(missionId);
    return row?.sessionId === sessionId ? row : null;
  }

  async function untilQuiet(mission: CloudMissionInput, ms: number): Promise<MissionQuiet> {
    const end = deps.now().getTime() + ms;
    for (;;) {
      const state = await store.quiet(mission);
      if (state.quiet || deps.now().getTime() >= end) return state;
      await deps.wait(LOOK_MS);
    }
  }

  function failed(step: string, cause: unknown): void {
    // The type only: a message could quote the mission.
    log.warn(`[cloud-mission] ${step} failed type=${cause instanceof Error ? cause.name : typeof cause}`);
  }

  async function begin(input: CloudMissionContinueInput): Promise<CloudMissionSent> {
    const { sessionId, missionId } = input;
    const mission = { sessionId, missionId };
    const refusal = await linkRefusal(deps.link);
    if (refusal !== null) return refusal;
    const note = cleanText(input.progress);
    if (note.length > CLOUD_MISSION_PROGRESS_MAX) return refused("mission_cannot_move", [], REASONS.noteTooLong);
    if (holdsSecret(note)) return refused("mission_cannot_move", [], REASONS.noteSecret);

    // Everything that can say no does so before anything stops.
    let running: boolean;
    try {
      if ((await store.blocking(missionId)) !== null) return refused("mission_sent");
      const facts = await factsOf(mission);
      if (facts === null) return refused("mission_gone");
      const now = shown(facts);
      if ("status" in now) return now;
      if (now.seal !== input.seal) return refused("mission_changed");
      // Only a run is stopped here: whatever else still works in the chat is the user's to end.
      running = !isOver(facts);
    } catch (cause) {
      failed("read", cause);
      return refused("data_unavailable");
    }

    if (running && !(await deps.stop(sessionId).catch(() => false))) return refused("mission_not_stopped");
    try {
      const state = await untilQuiet(mission, running ? QUIET_MS : ENDED_MS);
      if (!state.quiet) return notQuiet(state.reasons);
    } catch (cause) {
      failed("proof", cause);
      return refused("mission_not_quiet", [], "Vex could not prove that the mission is quiet, so nothing was sent. Try again in a moment.");
    }
    return send(mission, note);
  }

  /** The request, from what is true after the stop. */
  function requestOf(facts: MissionHandoverFacts, note: string): CloudImportRequest | CloudSendRefused {
    const now = shown(facts);
    if ("status" in now) return now;
    const { title, goal, successCriteria } = now.words;
    const item: CloudImportItem = {
      kind: "mission",
      title,
      goal,
      handover: {
        successCriteria,
        venues: [...now.venues.ids],
        endsAt: now.endsAt?.toISOString() ?? null,
        stoppedAt: (facts.run.endedAt ?? deps.now()).toISOString(),
        progress: note === "" ? null : note,
        staysBehind: leftBehind(facts).filter((line) => !holdsSecret(line)),
      },
    };
    const request = cloudImportRequestSchema.safeParse({ requestKey: randomUUID(), items: [item] });
    if (!request.success) {
      const at = request.error.issues[0]?.path.filter((part) => typeof part === "string").join(".");
      log.warn(`[cloud-mission] outcome=off_contract at=${at ?? ""}`);
      return refused("invalid_request");
    }
    return Buffer.byteLength(JSON.stringify(request.data)) > MAX_BODY_BYTES ? refused("too_large") : request.data;
  }

  async function send(mission: CloudMissionInput, note: string): Promise<CloudMissionSent> {
    let key: string | null = null;
    const use = await deps.link.use(async ({ linkId, pass, signal }): Promise<CloudLinkCall<CloudMissionSent, CloudImportFailure>> => {
      let request: CloudImportRequest;
      try {
        const facts = await factsOf(mission);
        const made = facts === null ? refused("mission_gone") : requestOf(facts, note);
        if ("status" in made) return { ok: true, value: made };
        request = made;
        if (signal.aborted) return { ok: false, failure: "unavailable" };
        const row = await store.record({ ...mission, linkId, requestKey: request.requestKey, requestText: JSON.stringify(request) });
        if (row.outcome === "not_quiet") return { ok: true, value: notQuiet(row.reasons) };
        if (row.outcome !== "recorded") return { ok: true, value: refused(row.outcome === "already_handed_over" ? "mission_sent" : "mission_gone") };
      } catch (cause) {
        // The row is either whole or not there; when it is, the mission shows as sent without an answer.
        failed("record", cause);
        return { ok: true, value: refused("data_unavailable") };
      }
      const { requestKey } = request;
      if (signal.aborted) {
        await free(requestKey);
        return { ok: false, failure: "unavailable" };
      }
      const answer = await deps.api.sendImport(pass, request, signal);
      log.info(`[cloud-mission] outcome=${answer.ok ? "sent" : answer.failure}`);
      if (!answer.ok) {
        // A clear no to the first try: Cloud has nothing, so it may run here.
        // `request_changed` would mean that it has something under this key.
        if (answer.failure !== "unavailable" && answer.failure !== "request_changed") await free(requestKey);
        return answer;
      }
      await settled(requestKey, "offered");
      key = requestKey;
      return { ok: true, value: { status: "sent", expiresAt: answer.value.expiresAt, opened: false } };
    });
    return finish(use, key);
  }

  type Use = Awaited<ReturnType<typeof deps.link.use<CloudMissionSent, CloudImportFailure>>>;
  async function finish(use: Use, key: string | null): Promise<CloudMissionSent> {
    if (use.kind !== "done") return use.kind === "stopped" ? unclear("stopped") : refused(use.kind);
    if (!use.result.ok) return use.result.failure === "unavailable" ? unclear("unavailable") : refused(use.result.failure);
    const { value } = use.result;
    return value.status === "sent" && key !== null ? { ...value, opened: await deps.openPage(key) } : value;
  }

  const unclear = (problem: "stopped" | "unavailable"): CloudSendRefused =>
    refused(problem, [], "VEX Cloud gave no clear answer, so the mission may have arrived. It stays stopped here until you send it again or take it back.");

  /** A write that fails leaves the row blocking, which is the safe side. */
  async function settled(requestKey: string, to: "offered" | "released"): Promise<void> {
    await store.settle(requestKey, ["sending"], to).catch((cause: unknown) => failed(to, cause));
  }
  const free = (requestKey: string): Promise<void> => settled(requestKey, "released");

  async function again(input: CloudMissionInput): Promise<CloudMissionSent> {
    let row: BlockingHandover | null;
    try {
      row = await blocking(input);
    } catch (cause) {
      failed("read", cause);
      return refused("data_unavailable");
    }
    if (row === null) return refused("mission_gone");
    const { requestKey, requestText, linkId: sentOver, state } = row;
    if (state !== "sending" || requestText === null) return refused("mission_sent");
    let key: string | null = null;
    const use = await deps.link.use(async ({ linkId, pass, signal }): Promise<CloudLinkCall<CloudMissionSent, CloudImportFailure>> => {
      if (linkId !== sentOver) return { ok: true, value: refused("mission_other_account") };
      const answer = await deps.api.sendImport(pass, cloudImportRequestSchema.parse(JSON.parse(requestText)), signal);
      log.info(`[cloud-mission] again outcome=${answer.ok ? "sent" : answer.failure}`);
      // A no to this try says nothing about the first one: only a yes moves it on.
      if (!answer.ok) return answer;
      await settled(requestKey, "offered");
      key = requestKey;
      return { ok: true, value: { status: "sent", expiresAt: answer.value.expiresAt, opened: false } };
    });
    return finish(use, key);
  }

  /**
   * What VEX Cloud says of a mission it was sent. `unknown`: it answered that
   * it has no such sending, or it confirmed that the link it came over ended.
   * Neither says that the mission is not running there. Silence is a refusal.
   */
  async function askFor(row: BlockingHandover): Promise<CloudWithdrawal | CloudSendRefused> {
    const use = await deps.link.use(async ({ linkId, pass, signal }): Promise<CloudLinkCall<{ status: CloudWithdrawal | "other" }, CloudImportFailure>> =>
      // The key never goes out with another link's pass.
      linkId === row.linkId ? deps.api.withdrawImport(pass, row.requestKey, signal) : { ok: true, value: { status: "other" } },
    );
    if (use.kind === "done" && use.result.ok && use.result.value.status !== "other") return use.result.value.status;
    if (await deps.link.hasEnded(row.linkId)) return "unknown";
    if (use.kind === "not_connected") {
      // A disconnect that was not answered yet is asked once more.
      await deps.link.refresh();
      if (await deps.link.hasEnded(row.linkId)) return "unknown";
      return refused("not_connected", [], NO_ANSWER);
    }
    if (use.kind === "locked") return refused("locked");
    if (use.kind === "stopped") return refused("stopped", [], NO_ANSWER);
    if (use.result.ok) return refused("mission_other_account", [], OTHER_LINK);
    return refused(use.result.failure, [], use.result.failure === "rate_limited" ? WAIT : NO_ANSWER);
  }

  async function takeBack(input: CloudMissionTakeBackInput): Promise<CloudMissionTakeBackResult> {
    try {
      const row = await blocking(input);
      if (row === null) return { status: "free" };
      if (row.state === "started") return { status: "started" };
      const said = await askFor(row);
      log.info(`[cloud-mission] take back outcome=${typeof said === "string" ? said : said.problem} confirmed=${input.confirmed}`);
      if (typeof said !== "string") return said;
      if (said === "started") {
        await store.settle(row.requestKey, ["sending", "offered"], "started");
        return { status: "started" };
      }
      if (said === "unknown" && !input.confirmed) return { status: "unsure" };
      const moved = await store.settle(row.requestKey, ["sending", "offered"], said === "withdrawn" ? "withdrawn" : "released");
      return moved ? { status: "free" } : refused("mission_changed", [], "The mission changed meanwhile. Look again.");
    } catch (cause) {
      failed("take back", cause);
      return refused("data_unavailable");
    }
  }

  return {
    async view(sessionId, signal) {
      try {
        await deps.whenReadable(signal);
        const facts = await store.facts(sessionId);
        if (facts === null) return refused("mission_never_ran");
        // Before the link: a mission that is there can be taken back without one.
        const missionId = facts.mission.id;
        const row = await store.blocking(missionId);
        if (row !== null) return { status: "handed_over", missionId, state: row.state };
        const refusal = await linkRefusal(deps.link);
        if (refusal !== null) return refusal;
        const now = shown(facts);
        if ("status" in now) return now;
        const staysBehind = leftBehind(facts);
        const { title, goal, notes } = now.words;
        return {
          status: "ready",
          missionId,
          title,
          goal,
          running: !isOver(facts),
          goesOn: [...now.venues.goesOn],
          cannotGoOn: [...now.venues.cannotGoOn],
          staysBehind,
          notes,
          progress: progressNote({ facts, money: await store.money(facts), endsAt: now.endsAt, staysBehind, now: deps.now() }),
          seal: now.seal,
        };
      } catch (cause) {
        failed("view", cause);
        return refused("data_unavailable");
      }
    },
    continueMission: (input) => once(() => begin(input)),
    sendAgain: (input) => once(() => again(input)),
    async open(input) {
      await ready();
      const row = await blocking(input);
      if (row === null) return refused("mission_gone");
      return (await deps.openPage(row.requestKey)) ? { status: "opened" } : refused("browser_failed");
    },
    async handover(input) {
      await ready();
      return { state: (await blocking(input))?.state ?? null };
    },
    takeBack: (input) => once(() => takeBack(input)),
  };
}
