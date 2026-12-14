import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { EngineContext } from "@vex-agent/engine/types.js";
import { buildPromptStack, resetProtocolsPromptCache } from "@vex-agent/engine/prompts/index.js";

const ENV_KEYS = ["JUPITER_API_KEY", "TAVILY_API_KEY", "RETTIWT_API_KEY"] as const;
const saved: Partial<Record<(typeof ENV_KEYS)[number], string>> = {};

function context(overrides: Partial<EngineContext>): EngineContext {
  return {
    sessionId: "prompt-budget-report",
    sessionKind: "agent",
    sessionPermission: "restricted",
    missionId: null,
    missionRunId: null,
    selectedEvmWallet: null,
    selectedSolanaWallet: null,
    walletPolicy: { kind: "none" },
    loadedDocuments: new Map(),
    ...overrides,
  };
}

/**
 * REVIEWED CEILING MOVE, Lighter trading setup (2026-09-10). +246 bytes in
 * every mode, identical in all six because the growth is ONE static sentence
 * appended to the Lighter navigation `declaration.read`, rendered once per
 * mode by the protocol block: it tells the agent that per-market leverage and
 * its capital share are user settings from Settings -> Lighter -> Trading
 * setup, that the live values come from `lighter_rhc_onboarding_status`
 * (`tradingLimits`), and that no tool changes them. WHAT THE BYTES BUY: before
 * this sentence an agent asked for "max leverage on BTC" could only read a
 * 50 percent default margin fraction and had no way to know the user could
 * change it, which produced the "max is 2x" answer the owner reported. The
 * dynamic numbers stay in the tool result, not in the prefix; this is the one
 * static clause the owner asked for ("minimal orientation"). Measured on the
 * tree merged with origin/main at 215478d07 (the 0.2.8 release branch, whose
 * own prompt edits account for a further 20 bytes per mode): 60_648 -> 60_914,
 * 61_349 -> 61_615, 67_125 -> 67_391, 67_144 -> 67_410, 65_849 -> 66_115,
 * 65_664 -> 65_930.
 *
 * REVIEWED CEILING MOVE, launchpads arc integration. TWO additions share this
 * raise, and both were measured on this merged tree rather than estimated.
 * The Lighter integration (2026-09-07) raised every mode by a further 827 B:
 * the Lighter namespace declaration in the protocol block plus safety rule 3
 * ("Direct amounts are exact transfers"), both measured on the merged tree.
 *
 * 1. THE LAUNCHPADS NAMESPACE (PR2 of the launchpads arc). +1062 bytes on the
 *    agent modes, +1128 on mission setup, +1224 on mission run. The cost is one
 *    advertised namespace card plus two prompt lines.
 *
 *    WHAT THE BYTES BUY. `launchpads` is the launchpad-neutral half of a token
 *    launch - one image locker shared by every launchpad, and the public
 *    content-addressed host a launch's image URL points at. Without a card the
 *    model cannot find the locker at all, and a mission that discovers an empty
 *    locker at signing time has already wasted itself: the whole point of the
 *    planning obligation in the mission-setup line is that the user is still
 *    present to fix it.
 *
 *    WHAT WAS DONE TO KEEP IT SMALL, so this is not read later as an unbounded
 *    grant: the namespace does NOT set `advertiseFacetsInPrompt` (its two facets
 *    cost nothing here and are reachable through ToolSearch), its declaration
 *    prose was tightened by about 250 bytes against the first draft, and the two
 *    mission-prompt lines it touches were rewritten to be launchpad-neutral
 *    rather than added alongside the Trench ones. The Trench retirement lane
 *    removes the Trench card and its lines, which returns more than this costs.
 *
 * 2. VIRTUALS BONDING-CURVE TRADING (PR-C2, folded in by this merge). NET +620
 *    in EVERY mode, and the uniformity is the proof that only namespace-level
 *    text moved: the declaration and the coverage line render once per mode and
 *    nothing per-tool entered the static prefix.
 *
 *    Every item is a statement that became FALSE when the namespace stopped
 *    being read-only:
 *      - `quote` and `act` said "No quote capability is available" and "No
 *        action capability is available". The namespace now prices and executes
 *        a curve trade, so both lines state the capability and its BOUND (not
 *        graduated; Base and Robinhood only).
 *      - `identity` called the namespace read-only intelligence.
 *      - `characteristicAndLimits` said no purchase action is exposed. It now
 *        says a purchase IS exposed and names the two conditions, which is the
 *        rule-90 honesty clause for a tool that spends real funds.
 *      - the COVERAGE line in `prompts/chain-coverage.ts` ended with "an EVM
 *        bonding curve has no venue tool yet". That sentence would route every
 *        curve buy to an AMM that has no pool for a token which has not
 *        graduated, so it was replaced rather than kept.
 *      - the declaration gained its fifth facet (bonding-curve trading), which
 *        is what makes the two tools findable; the declaration still teaches
 *        capabilities and never tool names.
 *      - the runtime marker "Contains mutating tools (may require approval)."
 *        now renders in this section, which is not prose anyone chose: it
 *        follows from the namespace owning a mutating tool.
 *
 *    WHY COMPRESSION WAS INSUFFICIENT. The growth is almost entirely the
 *    REPLACEMENT of false sentences by true ones, so there was no cheaper
 *    wording available: the two "No ... capability is available" lines could not
 *    simply be deleted, because a namespace that trades and says nothing about
 *    its bounds is worse than one that says too much. No other namespace's prose
 *    was compressed to fund either addition.
 *
 * THE MEASURED TOTAL on the merged tree. The launchpads figures are already in
 * the left column, which this merge raises by the uniform Virtuals +620:
 *
 *   agent / restricted          58,782 -> 59,402
 *   agent / full                59,483 -> 60,103
 *   mission setup / restricted  65,259 -> 65,879
 *   mission setup / full        65,278 -> 65,898
 *   mission run / restricted    63,983 -> 64,603
 *   mission run / full          63,798 -> 64,418
 *
 *
 * 3. THE SWAP TASK SHAPE, corrected for curve trading (this branch). NET +80 in
 *    every mode: one sentence replaced by a longer true one. The shape said
 *    "Virtuals discovery is read-only and acquisition continues on the venue
 *    named by its route", which stopped being true the moment the trade pair
 *    landed and would have steered an agent away from the only tools that can
 *    buy a token still on its curve. It now names the curve tools for a
 *    pre-graduation agent and keeps the post-graduation routing rule.
 *
 *   agent / restricted          59,402 -> 59,482
 *   agent / full                60,103 -> 60,183
 *   mission setup / restricted  65,879 -> 65,959
 *   mission setup / full        65,898 -> 65,978
 *   mission run / restricted    64,603 -> 64,683
 *   mission run / full          64,418 -> 64,498
 *
 * The coordinator reviews this raise.
 */
/*
 * REVIEWED CEILING MOVE, Arc mainnet chain coverage (2026-09-16). NET +12 in
 * EVERY mode, and the uniformity is the proof that only the shared chain
 * coverage line moved: `prompts/chain-coverage.ts` renders the swap-venue chain
 * list once per mode, and adding Arc appends ", Arc (5042)" to it (12 bytes).
 * Nothing per-tool entered the static prefix. WHAT THE BYTES BUY: the agent can
 * now name and route Arc (Circle's USDC-native L1, chain id 5042 verified on
 * its official RPC), which KyberSwap aggregates and Vex reads directly.
 *
 *   agent / restricted          60,914 -> 60,926
 *   agent / full                61,615 -> 61,627
 *   mission setup / restricted  67,391 -> 67,403
 *   mission setup / full        67,410 -> 67,422
 *   mission run / restricted    66,115 -> 66,127
 *   mission run / full          65,930 -> 65,942
 *
 * REVIEWED CEILING MOVE, Uniswap v4 on Arc (2026-09-16). A further NET +12 in
 * EVERY mode: the Uniswap venue coverage line (swap-venue-guidance +
 * chain-coverage) gains "Arc (5042)" once Arc is a verified Uniswap deployment.
 * "seven chains" -> "eight chains" is byte-neutral. WHAT THE BYTES BUY: the
 * agent can now quote/execute Uniswap v4 directly on Arc, its native USDC
 * resolved to the ERC-20 form so no wrap path is taken.
 *
 *   agent / restricted          60,926 -> 60,938
 *   agent / full                61,627 -> 61,639
 *   mission setup / restricted  67,403 -> 67,415
 *   mission setup / full        67,422 -> 67,434
 *   mission run / restricted    66,127 -> 66,139
 *   mission run / full          65,942 -> 65,954
 *
 * REVIEWED CEILING MOVE, Arc chain awareness (2026-09-16). NET +810 bytes in
 * EVERY mode, uniform because the growth is entirely `prompts/identity.ts`'s
 * own static text (the chains-claim intro line naming Arc alongside Robinhood
 * Chain, plus a new "Chain awareness" paragraph for Arc mirroring Robinhood's
 * own), rendered once per mode regardless of session kind or permission.
 * WHAT THE BYTES BUY: before this the agent had zero prewritten knowledge that
 * Arc exists, that its native gas asset IS USDC rather than a volatile coin
 * (the swap-out-by-reflex mistake this specifically forecloses), that Arc
 * reads through `WalletBalances` the same way Robinhood does (Khalani cannot
 * reach it), or that Arc carries many tokens squatting recognizable tickers
 * including "USDC" itself - a real failure mode a live Arc swap and a live
 * Arc bridge on this tree already had to route around reactively, from tool
 * output alone, with no prewritten knowledge to draw on. This raise moves
 * that knowledge into the prefix so it is available BEFORE any tool call
 * happens to surface it. (14 of the 810 bytes are a wording fix, not new
 * content: the Arc paragraph's first draft named the raw protocol tool
 * `khalani__token_balances_get`, mirroring Robinhood's own pre-existing
 * sentence - but `fresh-model-surface-names.test.ts` correctly refused that
 * as a SECOND occurrence of an uncallable-on-a-fresh-surface name, a doctrine
 * that ratchets toward zero and may never quietly grow. Reworded to state the
 * same fact - Khalani cannot read Arc balances - without printing the name.)
 *
 *   agent / restricted          60,938 -> 61,748
 *   agent / full                61,639 -> 62,449
 *   mission setup / restricted  67,415 -> 68,225
 *   mission setup / full        67,434 -> 68,244
 *   mission run / restricted    66,139 -> 66,949
 *   mission run / full          65,954 -> 66,764
 *
 * The coordinator reviews this raise.
 *
 * REVIEWED CEILING MOVE, Kairos Phase 5 fewer rounds (2026-09-29).
 * B-3: "Mark uncertainty" in `# Memory & Learning` is scoped to memory and
 * lesson claims (+185 in every mode, one static rule rendered once per mode).
 * WHAT THE BYTES BUY: the unscoped rule asked for doubt to be narrated before
 * every action, which cost rounds; the scoped rule keeps the hedge the memory
 * manager derives provenance from and says it is not a reason to pause.
 *
 * B-4 + T-2: two constants in `# Execution Policy`, rendered once per mode
 * (+595 in every mode): "act, don't narrate" (every response calls the next
 * tool(s) or delivers the answer; waiting for approval or a reply is a valid
 * end) and "batch independent reads" (issue independent reads together).
 * WHAT THE BYTES BUY: a promise-only reply and a one-read-per-round habit each
 * cost a full provider round (~6-7 s first chunk in the Phase 4 live data).
 *
 * B-1: two `# Mission Execution` lines reworded from "never stop" to "never
 * abandon; defer with a reason when nothing is actionable" (+222 on the two
 * mission-run modes only). WHAT THE BYTES BUY: an idle run now ends its slice
 * on a wake instead of spinning on prose continue rounds.
 *
 *   agent / restricted          61,748 -> 61,933 -> 62,528
 *   agent / full                62,449 -> 62,634 -> 63,229
 *   mission setup / restricted  68,225 -> 68,410 -> 69,005
 *   mission setup / full        68,244 -> 68,429 -> 69,024
 *   mission run / restricted    66,949 -> 67,134 -> 67,729 -> 67,951
 *   mission run / full          66,764 -> 66,949 -> 67,544 -> 67,766
 *
 * E-1: one `## Required Fields` line in mission setup naming the new contract
 * field `reasoningEffort` (+152 on the two mission-setup modes only). WHAT THE
 * BYTES BUY: missions run at medium by default instead of the model's declared
 * default (High for deepseek-v4.1-flash, 40-54 s of reasoning per action), and
 * the model can honour a user who asks for faster or deeper thinking.
 *
 *   mission setup / restricted  69,005 -> 69,157
 *   mission setup / full        69,024 -> 69,176
 *
 * REVIEWED CEILING MOVE, Kairos E-1 follow-up (2026-09-30). One
 * `## Critical Rules` line in mission run: when calling `MissionStop`, write
 * the final report as text in the same response (+210 on the two mission-run
 * modes only). WHAT THE BYTES BUY: the owner's live mission ended with a
 * tool-only `MissionStop`, so the result (the price move) reached the stop
 * summary but never the chat. The setup line's default word changes
 * (medium -> high, high -> max as the "deeper" example) at equal length.
 *
 *   mission run / restricted    67,951 -> 68,161
 *   mission run / full          67,766 -> 67,976
 *
 * Same line, second live finding (+175 on the two mission-run modes): after a
 * `BoardCompose` the board gate refuses every tool call until the report is
 * written, `MissionStop` included, so the line names the order (report as its
 * own reply, then `MissionStop`). WHAT THE BYTES BUY: the owner's rerun spent
 * a refused stop, a prose round and a misleading continue cue finding it.
 *
 *   mission run / restricted    68,161 -> 68,336
 *   mission run / full          67,976 -> 68,151
 *
 * REVIEWED CEILING MOVE (LOWER), Kairos P-5 lean protocols index
 * (2026-09-30). NET -6,535 bytes in every mode, identical in all six because
 * the whole change is inside the `# Protocols` layer, rendered once per mode
 * (30,411 -> 23,876 bytes in this posture). Behind `PROTOCOLS_PROMPT_LEAN`
 * (ON); OFF renders the old layer byte for byte, proved against
 * `__promptsnaps__/protocols-legacy.*.md` by `protocols-lean-index.test.ts`.
 * WHAT WAS CUT: each namespace's Read, Quote and When-it-applies lines, which
 * catalogue the reads and quotes that ToolSearch results describe in full,
 * except the sentences that state a rule or that a prompt test pins (kept
 * verbatim, listed in `LEAN_KEPT_SENTENCES`), and the six task-shape Trigger
 * lines, which restate the shape heading. WHAT STAYS VERBATIM: every identity,
 * Act line, characteristics-and-limits line, coverage line, availability and
 * mutating marker, and every other task-shape line (money paths, approvals,
 * chain reach, anti-sniper, launch authority, report duties).
 *
 *   agent / restricted          62,528 -> 55,993
 *   agent / full                63,229 -> 56,694
 *   mission setup / restricted  69,154 -> 62,619 (ceiling was 69,157)
 *   mission setup / full        69,173 -> 62,638 (ceiling was 69,176)
 *   mission run / restricted    68,336 -> 61,801
 *   mission run / full          68,151 -> 61,616
 *
 * The two mission-setup ceilings sat 3 bytes above their measurement before
 * this change; they are lowered to the measurement here.
 *
 * REVIEWED CEILING MOVE, technical analysis (F08, 2026-10-23). NET +20 bytes
 * in every mode, identical in all six because the only static text that moved
 * is one label, "Technical analysis; ", added to the DexScreener capability
 * areas line, which that namespace advertises in the prompt. The tool's own
 * contract stays in ToolSearch results, not in the prefix; its Lighter sibling
 * costs nothing here because lighter does not advertise its facets.
 *
 *   agent / restricted          55,993 -> 56,013
 *   agent / full                56,694 -> 56,714
 *   mission setup / restricted  62,619 -> 62,639
 *   mission setup / full        62,638 -> 62,658
 *   mission run / restricted    61,801 -> 61,821
 *   mission run / full          61,616 -> 61,636
 *
 * REVIEWED CEILING MOVE, market namespace (desktop update feature 6,
 * 2026-12-07). NET +271 bytes in every mode, identical in all six because the
 * only static text that moved is the new `market` namespace's entry in the
 * protocols index: its heading, identity, act, limits and coverage lines. The
 * declaration was cut to the shortest honest wording before measuring (it
 * first cost +538); the tools' own contracts stay in ToolSearch results.
 *
 *   agent / restricted          56,013 -> 56,284
 *   agent / full                56,714 -> 56,985
 *   mission setup / restricted  62,639 -> 62,910
 *   mission setup / full        62,658 -> 62,929
 *   mission run / restricted    61,821 -> 62,092
 *   mission run / full          61,636 -> 61,907
 *
 * REVIEWED CEILING MOVE, a question never asks permission (desktop update
 * feature 4, 2026-12-07, owner decision). NET +220 bytes in the four modes
 * where the model can ask the user a structured question: agent chat and
 * mission setup, restricted and full. One generic rule, rendered from one
 * constant in the execution policy: never ask a question to get permission for
 * an action, because an answer is information, not approval. It names no tool.
 * Mission runs do not render it and do not move.
 *
 *   agent / restricted          56,284 -> 56,504
 *   agent / full                56,985 -> 57,205
 *   mission setup / restricted  62,910 -> 63,130
 *   mission setup / full        62,929 -> 63,149
 *
 * REVIEWED CEILING MOVE, spending limits for Full access (contract
 * `vex-app/docs/SPEND_LIMITS.md`, 2026-12-14, pending owner approval). NET
 * +144 bytes in the two FULL execution policies that run actions
 * (`AGENT_FULL`, `MISSION_FULL`): one rule line saying the person's spending
 * limits apply, that an action over one, unpriced or paused waits for
 * approval, and that Vex cannot change them. It names no tool. Restricted
 * modes and mission setup do not render it and do not move.
 *
 *   agent / full                57,205 -> 57,349
 *   mission run / full          61,907 -> 62,051
 */
const MODES = [
  { name: "agent / restricted", context: context({}), ceiling: 56_504 },
  { name: "agent / full", context: context({ sessionPermission: "full" }), ceiling: 57_349 },
  { name: "mission setup / restricted", context: context({ sessionKind: "mission" }), ceiling: 63_130 },
  { name: "mission setup / full", context: context({ sessionKind: "mission", sessionPermission: "full" }), ceiling: 63_149 },
  { name: "mission run / restricted", context: context({ sessionKind: "mission", missionId: "m-1", missionRunId: "r-1" }), ceiling: 62_092 },
  { name: "mission run / full", context: context({ sessionKind: "mission", missionId: "m-1", missionRunId: "r-1", sessionPermission: "full" }), ceiling: 62_051 },
] as const;

beforeAll(() => {
  for (const key of ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) saved[key] = value;
    delete process.env[key];
  }
  resetProtocolsPromptCache();
});

afterAll(() => {
  for (const key of ENV_KEYS) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetProtocolsPromptCache();
});

describe("static prompt byte ceilings", () => {
  for (const mode of MODES) {
    it(`${mode.name} stays at or below its measured ceiling`, () => {
      const bytes = buildPromptStack(mode.context).staticLayers.reduce(
        (sum, layer) => sum + Buffer.byteLength(layer, "utf8"),
        0,
      );
      // Lower this ceiling whenever an intentional prompt change makes the
      // measured prefix smaller. Never raise it without a reviewed budget diff.
      //
      // REVIEWED BUDGET DIFF, quote-bound execution (2026-08-28). NET +523
      // bytes in every mode, identical in all six because the growth is three
      // static strings in the Swap task shape, rendered once per mode:
      //
      //   agent / restricted          56,773 -> 57,296
      //   agent / full                57,474 -> 57,997
      //   mission setup / restricted  63,196 -> 63,719
      //   mission setup / full        63,215 -> 63,738
      //   mission run / restricted    61,812 -> 62,335
      //   mission run / full          61,627 -> 62,150
      //
      //   -300  THE OLD PRICE-PROTECTION LINE, removed. It described slippage
      //         as a property of the market and named only the negative-impact
      //         case, which stopped being the whole truth when the execute
      //         started claiming the approved quote.
      //   +275  WHAT SLIPPAGE NOW BINDS. The execute is bound to the quote the
      //         agent was shown: it claims that quote, writes ITS floor into
      //         the calldata, and a quote authorizes exactly one attempt. Every
      //         refusal on that path is typed and recoverable by re-quoting.
      //         The model cannot infer any of this from a tool description it
      //         reads only once it is already executing, and the failure mode
      //         it prevents - retrying at a higher slippage after a refusal -
      //         is the exact behaviour the 2026-08-27 incident produced.
      //   +355  WHICH QUOTES ARE NOW REFUSED. Two typed refusals did not exist
      //         when the old line was written: impact at or above 15%, and an
      //         output the venue cannot price in USD. A model that meets a
      //         refusal it was never told about re-tries it. The surviving half
      //         of the old sentence (negative impact, "Return amount is not
      //         enough") is folded in here rather than kept as a second line.
      //   +193  THE WRAP PAIR. Both venues now refuse a native <-> wrapped-
      //         native pair BY NAME, because it is a 1:1 conversion and not a
      //         trade. Without this the model reads the refusal as "no
      //         liquidity" and shops the pair around venues that will all
      //         refuse it. It names the two wrap tools, which is what makes the
      //         refusal actionable rather than a dead end.
      //
      // WHY COMPRESSION WAS INSUFFICIENT. The three lines were already cut
      // once, from 952 B to 823 B, by dropping restatement (the parenthetical
      // gloss on negative impact, the "tell the user pricing looks unreliable"
      // tail, the second wrap sentence). What remains is one rule per clause.
      // Funding the rest by shrinking another namespace's honesty clauses was
      // ruled out on the same grounds as every diff below: this budget belongs
      // to the change that spends it. The coordinator reviews this raise.
      //
      // REVIEWED BUDGET DIFF, Lighter namespace integration (2026-09-02).
      // +2,808 bytes in every mode. The identical delta proves this is one
      // static addition: Lighter's advertised namespace declaration. It gives
      // the model enough identity/read/preview/action/limit guidance to route a
      // request through ToolSearch while preserving explicit environment,
      // local-key, and approval-gate constraints. The 40 Lighter tool schemas
      // remain discovery-injected and do not enter this static prefix. Keeping
      // those safety and routing clauses together was preferred to hiding the
      // new integration or silently charging another namespace's guidance.
      //
      //   agent / restricted          57,296 -> 60,104
      //   agent / full                57,997 -> 60,805
      //   mission setup / restricted  63,719 -> 66,527
      //   mission setup / full        63,738 -> 66,546
      //   mission run / restricted    62,335 -> 65,143
      //   mission run / full          62,150 -> 64,958
      //
      // REVIEWED BUDGET DIFF, D-DS9 REVERTED plus board doctrine (owner order
      // 2026-08-26). NET +617 bytes in every mode, and the figure is identical
      // in all six because every line below is a static string rendered once
      // per mode. THIS IS A RAISE, and it is itemized rather than absorbed:
      //
      //   agent / restricted          56,156 -> 56,773
      //   agent / full                56,857 -> 57,474
      //   mission setup / restricted  62,579 -> 63,196
      //   mission setup / full        62,598 -> 63,215
      //   mission run / restricted    61,195 -> 61,812
      //   mission run / full          61,010 -> 61,627
      //
      //   -792  D-DS9 MATERIAL REMOVED. The "Always loaded" line naming the 18
      //         dexscreener publicNames (672 B) and the header's "Exception:
      //         ... call those tools directly" clause (120 B). Item 1 of the
      //         2026-08-25 diff above is REVERTED in full. It taught names the
      //         dispatcher refuses: `protocol-route.ts` admits a protocol call
      //         only when the session's discovered set holds it, ToolSearch is
      //         that set's only writer, and injection was widened without
      //         widening admission. Measured in production as a run of
      //         "Unknown tool" answers to calls the prompt had just prescribed.
      //   +393  CAPABILITY-AREA LINE, dexscreener only. The nine facet labels
      //         plus one sentence sending the model to ToolSearch. It replaces
      //         the deleted name list with the thing the name list was actually
      //         for: knowing which of nine unrelated areas to aim a query at.
      //         It names no callable, so it cannot recreate the defect. Opt-in
      //         per declaration (`advertiseFacetsInPrompt`) precisely so the
      //         other ten namespaces do not pay it; rendering all eleven was
      //         measured at ~1,580 B and rejected.
      //    +10  RESEARCH parenthetical: "(always loaded in your tools array,
      //         see the Protocols section for the full name list)" became
      //         "(reached with ToolSearch on that namespace; the Protocols
      //         section lists its capability areas)". Item 2 of the 2026-08-25
      //         diff, the Market Research Source Hierarchy itself, SURVIVES
      //         unchanged: it is product doctrine about which SOURCE to prefer,
      //         which the revert does not touch.
      //   +119  LOGO LINE CORRECTED. It promised the model it could embed a
      //         token logo as a Markdown image. The renderer strips every
      //         Markdown image, so that promise was false in every reply that
      //         acted on it. The replacement states what actually happens and
      //         where logos really come from. A false sentence in the static
      //         prefix is not a saving.
      //   +887  BOARDS SECTION in Response Formatting. The owner's order: the
      //         agent composes a board PROACTIVELY when presenting tokens,
      //         comparisons or watchlists, and its prose must stand alone
      //         regardless. Behaviour the model does not exhibit unprompted,
      //         so it has to be in the static layer rather than in the tool
      //         description alone (a tool description is read once the model is
      //         already reaching for the tool; this decides whether it reaches).
      //         144 of those bytes are one sentence naming mission SETUP as the
      //         exception, because `BoardCompose` is hidden there
      //         (`registry/board.ts`) and a static layer that renders in every
      //         mode would otherwise prescribe a tool that mode cannot see.
      //
      // WHY COMPRESSION WAS INSUFFICIENT. The revert already paid for most of
      // the additions: 792 B came back and 522 B of the 1,409 B added is spent
      // undoing measured falsehoods (the name list, the logo promise). What is
      // genuinely new is the 887 B board section, and it is the owner's
      // product decision, each sentence carrying a distinct rule (when to
      // compose, not to offer instead, prose stands alone). Shrinking another
      // namespace's honesty clauses to fund it was ruled out on the same
      // grounds as the S4 diff below: this budget belongs to the change that
      // spends it. The coordinator reviews this raise.
      //
      // REVIEWED BUDGET DIFF, stage S8 (DexScreener endpoint-wave fix round).
      // +74 bytes in every mode, and the number is the same in every mode
      // because the growth is ONE static string: the DexScreener navigation
      // coverage note. It said "Narratives exist on some chains only; one
      // without them is refused by name", which was measured FALSE - the
      // provider's metasEnabled flag is a site-visibility label, not a data
      // gate, and narratives aggregate normally on chains the site does not
      // surface (confirmed live on robinhood, ton and polygon). The tool no
      // longer refuses those chains, so the sentence had to go.
      //
      // The replacement is 74 characters longer because it has to say two
      // things the old one did not: that any chain may be asked, and that a
      // chain with no activity answers QUIETLY rather than being refused. The
      // second half is what stops an empty answer being read as "narratives do
      // not exist here". 74 bytes is the price of not shipping a false
      // statement in the static prompt, and no other prompt text grew.
      //
      // REVIEWED BUDGET DIFF, stage S4 (DexScreener deep-dive family).
      //
      //   agent / restricted          53,795 -> 54,407  (+612)
      //   agent / full                54,496 -> 55,108  (+612)
      //   mission setup / restricted  60,218 -> 60,830  (+612)
      //   mission setup / full        60,237 -> 60,849  (+612)
      //   mission run / restricted    58,834 -> 59,446  (+612)
      //   mission run / full          58,649 -> 59,261  (+612)
      //
      // WHAT WAS ADDED. Exactly one thing reaches the static prefix: the
      // DexScreener namespace DECLARATION in
      // `protocols/navigation/entries-market/dexscreener.ts`. The four new
      // tools themselves add NOTHING here - they are reached through
      // ToolSearch, and no tool description, param table or embedding passage
      // is in the static layers. The +612 bytes are the same figure in all six
      // modes, which is the proof: the declaration renders once per mode and
      // nothing else moved.
      //
      // The declaration grew because the namespace's capabilities and its
      // LIMITS both changed, and the limits are the part that may not be
      // dropped. It now reads contract-level and wallet-level facts for the
      // first time, so the `read` and `whenItApplies` lines name a safety
      // report, price history, trade history and a trader leaderboard; and
      // `characteristicAndLimits` gained the two sentences those capabilities
      // make mandatory under rule 90 - that a missing audit block is
      // unavailable and never clean, and that trader figures are venue-local
      // cash flow rather than profit. The stale "does not establish contract
      // safety" sentence was REPLACED rather than kept, which is why the growth
      // is +612 and not larger.
      //
      // WHY COMPRESSION WAS INSUFFICIENT. The three levers were tried and each
      // one costs more than it saves:
      //   - dropping the new limit sentences would leave the model with a
      //     safety tool and no statement that an absent audit is not a pass,
      //     which is the exact rule-90 failure this stage exists to avoid;
      //   - naming the four tools instead of their capabilities is forbidden
      //     here (the declaration teaches no tool name at all, asserted in
      //     `dexscreener-source-policy.test.ts`);
      //   - compressing another namespace's prose to make room was explicitly
      //     ruled out: this budget belongs to the change that spends it, and
      //     silently shrinking an unrelated namespace's honesty clauses to fund
      //     it would be exactly the kind of hidden cost this ceiling exists to
      //     surface.
      // REVIEWED BUDGET DIFF, PR-C1 (Virtuals read depth, 2026-09-04). NET +424
      // in every mode, which is itself the proof that only namespace-level text
      // moved:
      //
      //   agent / restricted          57,296 -> 57,720  (+424)
      //   agent / full                57,997 -> 58,421  (+424)
      //   mission setup / restricted  63,719 -> 64,131  (+412)
      //   mission setup / full        63,738 -> 64,150  (+412)
      //   mission run / restricted    62,335 -> 62,759  (+424)
      //   mission run / full          62,150 -> 62,574  (+424)
      //
      // WHAT WAS ADDED, and it is two things only. First, the Virtuals COVERAGE
      // line in `prompts/chain-coverage.ts` stopped being a bare chain list.
      // The old line said "Coverage: base, solana, robinhood, ethereum." and
      // that sentence was false the moment the namespace gained a trade tape
      // and a candle read: the tape exists on two of the four chains and the
      // candles exist per LIFECYCLE STAGE as well as per chain (measured; see
      // `src/tools/virtuals/Virtuals.md`). A chain list that implies six tools
      // work on four chains costs more than 300 bytes the first time an agent
      // spends a call proving otherwise. Second, the Virtuals namespace
      // DECLARATION gained its third facet (trade tape and price history) and
      // three retrieval terms, which is what makes the two new tools findable
      // at all - the declaration teaches capabilities, never tool names.
      //
      // WHY COMPRESSION WAS INSUFFICIENT. The line was already rewritten once
      // to fit: the first draft was 370 bytes and named every cell of the
      // capability matrix; it now names only the cells where a capability is
      // ABSENT, because a present capability is discoverable and an absent one
      // is not. Dropping the per-capability sentence entirely was the
      // alternative and it re-introduces the false claim above. No other
      // namespace's prose was touched to fund this.
      // REVIEWED BUDGET DIFF, PR-C5 (Virtuals candles at DexScreener depth,
      // 2026-09-05, folded onto the arc branch). NET +7 in every mode, and the
      // seven bytes buy the removal of a FALSE CLAIM rather than any new prose.
      // The left column is the arc branch's own figure, not this lane's base:
      //
      //   agent / restricted          59,482 -> 59,489  (+7)
      //   agent / full                60,183 -> 60,190  (+7)
      //   mission setup / restricted  65,959 -> 65,966  (+7)
      //   mission setup / full        65,978 -> 65,985  (+7)
      //   mission run / restricted    64,683 -> 64,690  (+7)
      //   mission run / full          64,498 -> 64,505  (+7)
      //
      // WHAT CHANGED, and it is one clause. The Virtuals coverage line said
      // candles existed "for bonding agents on solana only", which was true
      // while an EVM bonding curve had no candle source; this lane gave it two
      // (the provider's curve trade feed, and the curve pair's own Swap logs),
      // so bonding agents now chart on base and robinhood as well. The clause
      // now reads "on all three of those", pointing at the three chains the
      // same sentence has already named. Leaving it would have taught every
      // agent, in every mode, that a base or robinhood bonding chart does not
      // exist - the exact belief that costs a wasted call, which is what this
      // ceiling exists to price.
      //
      // WHY COMPRESSION WAS INSUFFICIENT. The first draft named the two new
      // sources inline and cost +133. It was cut to the chain list alone
      // because WHERE a capability exists belongs in the always-loaded prompt
      // and HOW it is built belongs in the tool description, which carries it
      // in full. No other namespace's prose was touched to fund this.
      // REVIEWED BUDGET DIFF, PR-C3 (Virtuals agent launch and cancel,
      // 2026-09-05). NET +332 in every mode, and it buys a CAPABILITY the
      // always-loaded prompt could not otherwise teach:
      //
      //   agent / restricted          59,489 -> 59,816  (+332)
      //   agent / full                60,190 -> 60,517  (+332)
      //   mission setup / restricted  65,966 -> 66,293  (+332)
      //   mission setup / full        65,985 -> 66,312  (+332)
      //   mission run / restricted    64,690 -> 65,017  (+332)
      //   mission run / full          64,505 -> 64,832  (+332)
      //
      // WHAT WAS ADDED, and it is three things. First, the Virtuals namespace
      // DECLARATION gained a fourth facet (launching an agent) and two
      // retrieval terms, which is what makes four new tools findable at all -
      // the declaration teaches capabilities, never tool names, and "the user
      // wants to launch their own agent" is a capability nothing else in the
      // catalog covers. Second, its `act` and `characteristicAndLimits` lines
      // gained one clause each: that a launch exists here, and that it is
      // immediate normal-mode only, because a model that believes it can
      // schedule a launch or set an airdrop spends a call proving otherwise.
      // Third, the COVERAGE line gained nine words saying launching is base
      // and robinhood only - the same reason its trade clause exists.
      //
      // WHY COMPRESSION WAS INSUFFICIENT. The first draft cost +652: it named
      // the four tools' shapes in the facet summary, listed four retrieval
      // terms, and spelled out in the coverage line WHY solana and ethereum are
      // closed. All three were cut to their smallest true form - the facet
      // summary now names the four verbs and nothing else, two retrieval terms
      // were dropped as near-duplicates of the facet label, and the closed
      // chains' MEASURED reasons moved into the tool descriptions, which carry
      // them in full and which an agent reads only once it has reached the
      // namespace. No other namespace's prose was touched to fund this.
      // The coordinator reviews this diff.
      expect(bytes).toBeLessThanOrEqual(mode.ceiling);
    });
  }
});
