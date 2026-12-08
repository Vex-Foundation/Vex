/**
 * THE ALWAYS-LOADED TOOL BLOCK, measured in bytes and pinned to a ceiling.
 *
 * `prompt-budget-ceiling.test.ts` pins the static PROMPT prefix. It does not
 * see this: `getOpenAITools` sends the internal tool definitions - name,
 * description and JSON schema - on EVERY provider request, before the model has
 * asked for anything, and that block is a second always-paid budget with no
 * gate over it. The Lighter integration is what made the gap expensive enough
 * to close: its two onboarding shortcuts joined the hot set (owner decision,
 * they stay), and their two descriptions and schemas are paid on every turn of
 * every session, including sessions that never mention Lighter.
 *
 * WHAT IS MEASURED. `toOpenAITools(getVisibleToolDefs(ctx))`, serialized as
 * JSON - the same projection `getOpenAITools` puts first in the tools array.
 * The injected protocol block is deliberately EXCLUDED: it varies with what the
 * session discovered through ToolSearch, it is the churn `getOpenAITools`
 * documents and accepts, and averaging it into a ceiling would hide the part
 * that is genuinely fixed.
 *
 * A REPORT WITH A CEILING, not a cap on authoring. Lower the ceiling whenever
 * an intentional change makes the block smaller. Raising it is a reviewed
 * budget decision with the same obligation as the prompt ceiling: itemize what
 * the bytes buy, and say why the cost belongs to this change rather than to a
 * tool that was already there.
 *
 * LEDGER
 *
 *  2026-09-07, Lighter integration. First measurement on this tree, so each
 *  ceiling is the measured value plus about 2% headroom for wording touch-ups,
 *  rounded up to a whole hundred bytes.
 *
 *    agent / restricted        measured 102,525 B over 32 tools  ceiling 104,600
 *    agent / full              measured 110,883 B               ceiling 113,200
 *    mission run / restricted  measured 112,108 B               ceiling 114,400
 *
 *  The two Lighter onboarding shortcuts account for 4,347 B of the restricted
 *  block, 4.2% of what every turn pays, for two tools out of 32. That is the
 *  price of the owner's decision to keep them hot; it is written down here so
 *  the next session reads a measured number instead of re-deriving one, and so
 *  a later edit to those two descriptions has something to move against. The 40
 *  Lighter PROTOCOL schemas are not in this block at all: they stay behind
 *  ToolSearch and are paid only by a session that discovered them.
 *
 *  2026-09-20, desk setup handoff. The handoff wording pushed the two shortcuts
 *  to 4,940 B, over their bound, while neither description stated a RETURNS
 *  shape, so every turn paid for prose and the model still had to guess the
 *  result keys. Both descriptions were rewritten around what the model cannot
 *  decide without them - when to call this, the one exception, what happens on
 *  handoff - plus a returns clause, and the parameter text that only restated
 *  the prose was dropped. The call-time wording the shortcut suite pins is
 *  unchanged, word for word. 4,940 B to 4,406 B measured, back inside the
 *  bound, with a returns shape the block did not carry before. The mode
 *  ceilings stay where they were: this change moves them by ~200 B, which is
 *  inside their existing headroom, and re-pinning them on every wording touch
 *  would turn a budget decision into a chore.
 *
 *    agent / restricted        measured 102,584 B over 32 tools  ceiling 104,600
 *    agent / full              measured 110,942 B over 33 tools  ceiling 113,200
 *    mission run / restricted  measured 112,167 B over 34 tools  ceiling 114,400
 *    the two shortcuts          measured  4,406 B                bound     4,500
 *
 *  2026-10-24, watchlist and price alerts (F01). `Watchlist` and `PriceAlert`
 *  join the hot set: they are internal tools, and internal tools are always
 *  loaded (ToolSearch discovers protocol tools only). Together they cost
 *  3,437 B on every turn, for the one way a chat can follow a token or set an
 *  alert. Their descriptions were cut to what the model cannot decide without
 *  them (when to use it, notify-only and no card, the limits, the latency, the
 *  own-words guard); the result shapes live in `returns`, served by
 *  vex_ToolDescribe, not in the block. Every byte ceiling holds unchanged; the
 *  COUNT rises from 32 to 34, which is the decision this entry records.
 *
 *    agent / restricted        measured 104,088 B over 34 tools  ceiling 104,600
 *    agent / full              measured 111,750 B over 35 tools  ceiling 113,200
 *    mission run / restricted  measured 112,975 B over 36 tools  ceiling 114,400
 *
 *  2026-12-07, Profile (the user's name and time zone). `Profile` joins the
 *  hot set for the same reason: an internal tool is always loaded. It costs
 *  386 B on every turn; its description says only what the model needs to
 *  choose it (when to use it, the card) and its result shape lives in
 *  `returns`. Every byte ceiling holds unchanged; the COUNT rises from 34 to
 *  35, which is the decision this entry records. Agent / restricted is left
 *  with 127 B of headroom.
 *
 *    agent / restricted        measured 104,473 B over 35 tools  ceiling 104,600
 *    agent / full              measured 112,135 B over 36 tools  ceiling 113,200
 *    mission run / restricted  measured 113,360 B over 37 tools  ceiling 114,400
 *
 *  2026-12-07, Lighter markets on the watchlist. `Watchlist` and `PriceAlert`
 *  gain `venue`, `environment` and `market`, and `PriceAlert` states what a
 *  Lighter price is (the quote asset, NOT USD; mark on perps, last trade on
 *  spot; the 1000x unit). Paid for inside the two tools: the shared field
 *  descriptions and the repeated sentences were cut, so the pair grows from
 *  3,437 B to 3,682 B and every ceiling and the count hold unchanged.
 *
 *    agent / restricted        measured 104,333 B over 34 tools  ceiling 104,600
 *    agent / full              measured 111,995 B over 35 tools  ceiling 113,200
 *    mission run / restricted  measured 113,220 B over 36 tools  ceiling 114,400
 *
 *  Then `Watchlist` takes `assets` (1 to 10) and `assetKeys` (1 to 10) in
 *  place of one asset per call: the asset fields move under `assets.items`,
 *  157 B more. The restricted block is 110 B under its ceiling; the next byte
 *  added to the hot set must be paid for or the ceiling raised by decision.
 *
 *    agent / restricted        measured 104,490 B over 34 tools  ceiling 104,600
 *    agent / full              measured 112,152 B over 35 tools  ceiling 113,200
 *    mission run / restricted  measured 113,377 B over 36 tools  ceiling 114,400
 *
 *  2026-12-07, owner decision: the agent / restricted ceiling rises by 1,000 B
 *  to 105,600. Profile and the Lighter watchlist each fit alone, but together
 *  they measure 104,875 B, 275 B over the old ceiling, and the ask-user tool
 *  still has to join the hot set. The new room covers all three. Full and
 *  mission-run ceilings are unchanged.
 *
 *  2026-12-07, Profile hidden in missions (owner decision). `Profile` now
 *  declares `hiddenInMissionSetup` and `hiddenInMissionRun`; its handler
 *  already refused there, so a running mission stops paying for a tool it could
 *  never use. The mission-run block falls by 385 B and its COUNT from 37 to
 *  36; the agent modes do not move. Every ceiling holds unchanged.
 *
 *    agent / restricted        measured 104,473 B over 35 tools  ceiling 104,600
 *    agent / full              measured 112,135 B over 36 tools  ceiling 113,200
 *    mission run / restricted  measured 112,975 B over 36 tools  ceiling 114,400
 *
 *  2026-12-07, followed wallets. `FollowedWallets` joins the hot set: an
 *  internal tool is always loaded. It costs 529 B on every turn: when to use
 *  it, notify only with no card, where an address goes, and the own-words
 *  guard; its result shape lives in `returns`. It is hidden in
 *  mission setup only, so a mission run pays for it too. Every byte ceiling
 *  holds unchanged; the COUNT rises from 35 to 36, which is the decision this
 *  entry records. What is left for the ask-user tool: 197 B restricted, 135 B
 *  full, 110 B in a mission run.
 *
 *    agent / restricted        measured 105,403 B over 36 tools  ceiling 105,600
 *    agent / full              measured 113,065 B over 37 tools  ceiling 113,200
 *    mission run / restricted  measured 114,290 B over 38 tools  ceiling 114,400
 *
 *  2026-12-07, owner decision: the agent / restricted ceiling rises another
 *  1,000 B to 106,600 and the agent / full ceiling 1,000 B to 114,200. With
 *  followed wallets in, the restricted block measures 105,403 B and the full
 *  block 113,065 B, and the ask-user tool (707 B) still has to join both.
 *  The mission-run ceiling is unchanged: AskUser is hidden in running missions.
 *
 *  2026-12-07, ask the user (desktop update feature 4). `AskUser` joins the hot
 *  set in agent chat and mission setup: an internal tool is always loaded. It
 *  costs 724 B on every turn there: when to use it, that the turn waits and
 *  returns the answers, and the guard that it never asks permission for an
 *  action; its result shape lives in `returns`. Hidden in running missions,
 *  so the mission-run block does not move. Measured after desktop-update was
 *  merged in (Profile hidden in missions, FollowedWallets in the hot set).
 *  No ceiling moves; the agent COUNT rises from 36 to 37.
 *
 *    agent / restricted        measured 106,135 B over 37 tools  ceiling 106,600
 *    agent / full              measured 113,797 B over 38 tools  ceiling 114,200
 *    mission run / restricted  measured 113,913 B over 37 tools  ceiling 114,400
 *
 *  2026-12-07, FollowedWallets hidden in mission runs (owner decision).
 *  `FollowedWallets` now declares `hiddenInMissionRun` beside
 *  `hiddenInMissionSetup`: no running mission needs to follow a wallet, so it
 *  stops paying for one. The mission-run block falls by 528 B and its COUNT
 *  from 37 to 36; the agent modes do not move. Every ceiling holds unchanged.
 *
 *    agent / restricted        measured 106,135 B over 37 tools  ceiling 106,600
 *    agent / full              measured 113,797 B over 38 tools  ceiling 114,200
 *    mission run / restricted  measured 113,385 B over 36 tools  ceiling 114,400
 */

import { describe, it, expect } from "vitest";

import { toOpenAITools } from "@vex-agent/tools/types.js";
import {
  defaultVisibilityContext,
  getVisibleToolDefs,
  type ToolVisibilityContext,
} from "@vex-agent/tools/registry/visibility.js";

/** The two hot-set rows the owner decided to keep, measured on their own. */
const LIGHTER_SHORTCUTS = ["lighter_rhc_onboarding_status", "lighter_core_onboarding_status"];

function alwaysLoadedBytes(ctx: ToolVisibilityContext, only?: readonly string[]): number {
  const defs = getVisibleToolDefs(ctx).filter(
    (def) => only === undefined || only.includes(def.name),
  );
  return Buffer.byteLength(JSON.stringify(toOpenAITools(defs)), "utf8");
}

const MODES = [
  {
    name: "agent / restricted",
    ctx: defaultVisibilityContext(),
    ceiling: 106_600,
  },
  {
    name: "agent / full",
    ctx: defaultVisibilityContext({ permission: "full" }),
    ceiling: 114_200,
  },
  {
    name: "mission run / restricted",
    ctx: defaultVisibilityContext({ sessionKind: "mission", missionRunActive: true }),
    ceiling: 114_400,
  },
] as const;

describe("always-loaded tool block byte ceilings", () => {
  for (const mode of MODES) {
    it(`${mode.name} stays at or below its measured ceiling`, () => {
      expect(alwaysLoadedBytes(mode.ctx)).toBeLessThanOrEqual(mode.ceiling);
    });
  }

  it("keeps the two Lighter onboarding shortcuts inside their own share", () => {
    const ctx = defaultVisibilityContext();
    const shortcutBytes = alwaysLoadedBytes(ctx, LIGHTER_SHORTCUTS);
    // Both are present: a filter that matched nothing would pass this bound
    // trivially and would stop measuring the thing it exists to measure.
    expect(getVisibleToolDefs(ctx).filter((def) => LIGHTER_SHORTCUTS.includes(def.name))).toHaveLength(2);
    expect(shortcutBytes).toBeLessThanOrEqual(4_500);
  });

  it("does not let the hot set grow silently", () => {
    // The COUNT, not only the bytes: a new always-loaded tool is a budget
    // decision even when it is small, because every one of them is paid on
    // every turn of every session.
    expect(getVisibleToolDefs(defaultVisibilityContext())).toHaveLength(37);
  });
});
