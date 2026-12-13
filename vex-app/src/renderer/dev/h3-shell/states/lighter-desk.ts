/**
 * STATES: THE LIGHTER DESK - the product's own desk on the stand-in bridge,
 * for side-by-side review against the owner-approved desk plates
 * (`?plate=lighter-desk`, `lighter-desk-review`, `lighter-desk-two-step` and
 * `lighter-zen`; H3-DESKTOP.md section 4.9) and for the card proof's desk
 * leg (`e2e/h3-card-proof.spec.ts`).
 *
 *   lighter-desk           BTC perp on Lighter Core, two positions, the
 *                          desk chat with one question answered, her
 *                          section open
 *   lighter-desk-review    the ticket's Review order waiting in the ticket's
 *                          place (risk medium: one press decides), her
 *                          section closed
 *   lighter-desk-two-step  Vex's deposit waiting in the desk chat (risk
 *                          high: two presses), its decision row at the
 *                          column's foot, her section closed
 *   lighter-zen            Zen, entered with the desk's own Zen key, its
 *                          row shown (the plate's drawing)
 *   lighter-zen-folded     Zen as it opens: folded to its fold key and
 *                          Exit Zen
 *   lighter-zen-ask        Zen's row with Ask Vex pressed: the desk chat
 *                          over the chart in her column's seat
 *   lighter-pnl-card       the BTC long's PnL card, opened from its row's
 *                          key; Save picture keeps the drawn PNG on
 *                          `window.__vexH3Picture` instead of a save dialog
 *   lighter-rail           the calm rail (owner decision, 2026-12-13): the
 *                          header's one-line Vex key, "All clear · No
 *                          mission running", a long desk chat whose last
 *                          answer is a table, the two-row composer with the
 *                          DeepSeek chip at High and the promise's lock, her
 *                          section closed
 *   lighter-rail-needs     the same rail with the swap waiting in its own
 *                          chat: NEEDS YOU and the missions row stand in full
 *   lighter-rail-scrolled  the calm rail read up the chat: the small jump to
 *                          the latest message in the band over the composer
 *
 * The reads are `fixtures/lighter-desk.ts`; the streams are delivered after
 * mount as the product receives them. The desk's market is pointed before
 * the first render (`prepare`), as a returning person's desk opens on it.
 */

import { useLighterAnalysisStore } from "../../../stores/lighterAnalysisStore.js";
import { mergeAnswers, ok, type HarnessBridge } from "../bridge.js";
import { DESK_CHAT, deliverDeskStreams, lighterDeskAnswers, lighterRailAnswers } from "../fixtures/lighter-desk.js";
import type { HarnessState, HarnessUi } from "./types.js";

/** The desk opens on BTC perp, Lighter Core, five-minute candles. */
function pointDesk(): void {
  useLighterAnalysisStore.getState().saveDesk({ environment: "core", marketId: 1, resolution: "5m" });
}

const DESK_READY = '[data-vex-area="lighter-desk"] .lit-chart-panel';

function deskUi(vexOpen: boolean): HarnessUi {
  return {
    runtimeMode: "lighter",
    activeSessionId: DESK_CHAT.id,
    shellRoute: { kind: "none" },
    vexOpenLighter: vexOpen,
  };
}

export const lighterDesk: HarnessState = {
  id: "lighter-desk",
  title: "Lighter desk: BTC perp on Core, two positions, the desk chat in Vex's column",
  answers: () => lighterDeskAnswers("desk"),
  ui: deskUi(true),
  prepare: pointDesk,
  ready: DESK_READY,
  afterMount: deliverDeskStreams,
};

export const lighterDeskReview: HarnessState = {
  id: "lighter-desk-review",
  title: "Lighter desk: Review order waiting in the ticket's place, one press decides",
  answers: () => lighterDeskAnswers("review"),
  ui: deskUi(false),
  prepare: pointDesk,
  ready: '[data-vex-area="lighter-desk-approval"] [data-vex-area="approval-card"]',
  afterMount: deliverDeskStreams,
};

export const lighterDeskTwoStep: HarnessState = {
  id: "lighter-desk-two-step",
  title: "Lighter desk: Vex's deposit in the desk chat, two presses decide",
  answers: () => lighterDeskAnswers("two-step"),
  ui: deskUi(false),
  prepare: pointDesk,
  ready: '[data-vex-area="approvals-region"] [data-vex-area="approval-card"]',
  afterMount: deliverDeskStreams,
};

/** Two frames: React commits a press before the next one is read. */
function settle(): Promise<void> {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

/** A key by its name, pressed as a person would. */
async function press(name: string): Promise<void> {
  document.querySelector<HTMLElement>(`[aria-label="${name}"]`)?.click();
  await settle();
}

/**
 * Zen is the desk's own key, not a stored choice: the state presses it, and
 * then the keys that take Zen to the state's drawing.
 */
function enterZen(...then: readonly string[]): (bridge: HarnessBridge) => Promise<void> {
  return async (bridge) => {
    await deliverDeskStreams(bridge);
    await press("Enter Zen Mode");
    for (const name of then) await press(name);
  };
}

export const lighterZen: HarnessState = {
  id: "lighter-zen",
  title: "Lighter Zen: the chart in the whole window under Zen's row",
  answers: () => lighterDeskAnswers("desk"),
  ui: deskUi(false),
  prepare: pointDesk,
  ready: '[data-vex-area="lighter-desk"][data-zen-controls="open"]',
  afterMount: enterZen("Show Zen controls"),
};

export const lighterZenFolded: HarnessState = {
  id: "lighter-zen-folded",
  title: "Lighter Zen as it opens: folded to its fold key and Exit Zen",
  answers: () => lighterDeskAnswers("desk"),
  ui: deskUi(false),
  prepare: pointDesk,
  ready: '[data-vex-area="lighter-desk"][data-zen-controls="closed"]',
  afterMount: enterZen(),
};

export const lighterZenAsk: HarnessState = {
  id: "lighter-zen-ask",
  title: "Lighter Zen with Ask Vex: the desk chat over the chart in her column's seat",
  answers: () => lighterDeskAnswers("desk"),
  ui: deskUi(false),
  prepare: pointDesk,
  ready: '[data-vex-area="shell-frame"][data-lighter-zen-assistant="open"]',
  afterMount: enterZen("Show Zen controls", "Ask Vex"),
};

declare global {
  interface Window {
    /** The last PNG the PnL card's Save picture drew, in the harness only. */
    __vexH3Picture?: Uint8Array;
  }
}

/**
 * The BTC long's PnL card, opened by its row's key as a person opens it.
 * The harness has no save dialog: `pictures.save` keeps the bytes the card
 * drew for a capture to read, and answers saved.
 */
export const lighterPnlCard: HarnessState = {
  id: "lighter-pnl-card",
  title: "Lighter desk: the BTC long's PnL card, opened from its row",
  answers: () =>
    mergeAnswers(lighterDeskAnswers("desk"), {
      pictures: {
        save: (input) => {
          window.__vexH3Picture = input.bytes;
          return ok({ outcome: "saved" });
        },
      },
    }),
  ui: deskUi(false),
  prepare: pointDesk,
  ready: '[data-vex-area="pnl-card"]',
  afterMount: async (bridge) => {
    await deliverDeskStreams(bridge);
    await press("PnL card for the BTC long position");
  },
};

/* ── the calm rail (owner decision, 2026-12-13) ────────────────────────── */

/** The rail's desk chat, with its table answer drawn and its model chip named. */
const RAIL_CHAT = '[data-vex-area="vex-desk-chat"]:has(.vex-md-table):has([data-vex-area="composer-model-chip"] [data-vex-model-label])';

export const lighterRail: HarnessState = {
  id: "lighter-rail",
  title: "Lighter desk, the calm rail: all clear, a long chat with a table, the two-row composer",
  answers: () => lighterRailAnswers("calm"),
  ui: deskUi(false),
  prepare: pointDesk,
  ready: `[data-vex-area="vex-sidebar"]:has([data-vex-area="vex-console-quiet"]) ${RAIL_CHAT}`,
  afterMount: deliverDeskStreams,
};

export const lighterRailNeeds: HarnessState = {
  id: "lighter-rail-needs",
  title: "Lighter desk, the calm rail with a decision waiting in another chat: NEEDS YOU in full",
  answers: () => lighterRailAnswers("needs"),
  ui: deskUi(false),
  prepare: pointDesk,
  ready: `[data-vex-area="vex-sidebar"]:has([data-vex-area="vex-needs-you-list"]) ${RAIL_CHAT}`,
  afterMount: deliverDeskStreams,
};

/** The first element a selector names, once it stands, within about two seconds of frames. */
async function standing(selector: string): Promise<HTMLElement | null> {
  for (let frame = 0; frame < 120; frame += 1) {
    const element = document.querySelector<HTMLElement>(selector);
    if (element !== null) return element;
    await settle();
  }
  return null;
}

/**
 * Read up the desk chat as a person would: its scroller moved 240 up from
 * its floor, so the chat is free and offers the jump to the latest message.
 */
async function readUpTheRail(bridge: HarnessBridge): Promise<void> {
  await deliverDeskStreams(bridge);
  await standing(RAIL_CHAT);
  const scroller = await standing('[data-vex-area="vex-desk-chat"] [data-vex-conversation-scroll]');
  if (scroller === null) return;
  scroller.scrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight - 240);
  scroller.dispatchEvent(new Event("scroll"));
  await settle();
  await standing("[data-vex-latest-pill]");
}

export const lighterRailScrolled: HarnessState = {
  id: "lighter-rail-scrolled",
  title: "Lighter desk, the calm rail read up the chat: the small jump to the latest message",
  answers: () => lighterRailAnswers("calm"),
  ui: deskUi(false),
  prepare: pointDesk,
  ready: '[data-vex-area="vex-desk-chat"] [data-vex-latest-pill]',
  afterMount: readUpTheRail,
};
