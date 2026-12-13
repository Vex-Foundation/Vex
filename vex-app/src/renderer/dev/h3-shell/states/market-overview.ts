/**
 * STATE: MARKET OVERVIEW - the Market overview page on its Movers tab, with
 * no chat selected (docs/design/H3-DESKTOP.md section 4.9, the page frame).
 *
 * The real `MarketOverviewScreen` through `ShellScreens`, over the overview
 * fixtures (`fixtures/markets.ts`): six gainers and five losers merged over
 * every venue, all six venues answering. The Heatmap tab is answered too, so
 * choosing it in the browser shows its tiles. H3 draws no plate for this page.
 */

import { mergeAnswers, ok } from "../bridge.js";
import { baseAnswers } from "../fixtures/base.js";
import { marketOverviewAnswers } from "../fixtures/markets.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import type { HarnessState } from "./types.js";

export const marketOverview: HarnessState = {
  id: "market-overview",
  title: "Overview: movers merged over every venue",
  answers: () =>
    mergeAnswers(
      baseAnswers({ sessions: [...CHATS], pendingAll: [] }),
      { sessions: { get: ({ id }) => ok(chatById(id)) } },
      marketOverviewAnswers({ refreshFails: false }),
    ),
  ui: { activeSessionId: null, shellRoute: { kind: "marketOverview", origin: null } },
  ready: '[data-vex-area="shell-screen"] [data-testid="overview-mover"]',
};

function untilFrame<T>(find: () => T | null): Promise<T> {
  return new Promise((resolve) => {
    const tick = (): void => {
      const found = find();
      if (found !== null) resolve(found);
      else requestAnimationFrame(tick);
    };
    tick();
  });
}

/** Choose the Heatmap tab as a person would, and wait for its tiles. */
async function openHeatmapTab(): Promise<void> {
  const tab = await untilFrame(() =>
    Array.from(document.querySelectorAll<HTMLButtonElement>(".vex-pg-tabs button")).find((b) => b.textContent?.trim() === "Heatmap") ?? null,
  );
  tab.click();
  await untilFrame(() => document.querySelector('[data-testid="overview-heat-tile"]'));
}

/**
 * STATE: MARKET HEATMAP - the Heatmap tab over the scale's spread
 * (`fixtures/markets.ts`: -8, -3, -1, -0.05, +0.5, +1, +2, +5 and +27%), with
 * the legend over the tiles (docs/design/H3-DESKTOP.md section 4.15).
 */
export const marketHeatmap: HarnessState = {
  ...marketOverview,
  id: "market-heatmap",
  title: "Overview: the heatmap over the scale's spread",
  ready: '[data-vex-area="shell-screen"] [data-testid="overview-heat-legend"]',
  afterMount: openHeatmapTab,
};

/**
 * STATE: MARKET HEATMAP, TOKEN MODAL - the token modal open on BTC, the
 * largest tile, opened by its own click.
 */
export const marketHeatmapDetail: HarnessState = {
  ...marketOverview,
  id: "market-heatmap-detail",
  title: "Overview: the token modal open on a heatmap tile",
  ready: 'dialog[open] [data-testid="token-detail-ticker"]',
  afterMount: async () => {
    await openHeatmapTab();
    const btc = await untilFrame(() => document.querySelector<HTMLButtonElement>('[data-testid="overview-heat-tile"][data-base="BTC"]'));
    btc.focus();
    btc.click();
    await untilFrame(() => document.querySelector("dialog[open]"));
  },
};

/**
 * STATE: MARKET MOVERS, TOKEN MODAL - the Movers tab with the token modal
 * open on its first gainer, MOG (a sub-0.0001 price and five other venues),
 * opened by its row's own click.
 */
export const marketMoversDetail: HarnessState = {
  ...marketOverview,
  id: "market-movers-detail",
  title: "Overview: the token modal open on a mover",
  ready: 'dialog[open] [data-testid="token-detail-ticker"]',
  afterMount: async () => {
    const mog = await untilFrame(() => document.querySelector<HTMLButtonElement>('[data-testid="overview-mover"][data-base="MOG"]'));
    mog.focus();
    mog.click();
    await untilFrame(() => document.querySelector("dialog[open]"));
  },
};
