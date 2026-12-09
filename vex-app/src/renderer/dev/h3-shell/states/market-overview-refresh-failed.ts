/**
 * STATE: MARKET OVERVIEW, REFRESH FAILED - the Movers tab after its first
 * read landed and the next one failed.
 *
 * The same page and fixtures as `market-overview`, with the venues refusing
 * every read after `H3_NOW` (`marketOverviewAnswers({ refreshFails: true })`).
 * The second read is reached by the product's own path, not by a harness
 * key: the window is hidden, and it comes back a minute later, when
 * `useOverviewPoll` finds its last answer a minute old and reads at once
 * (`lib/api/market-overview.ts`). The clock reads that minute only while the
 * window returns (`atInstant`), so every other figure on the page reads the
 * usual `H3_NOW`.
 *
 * What the page does with the failure is the product's: the capture shows
 * whatever `MarketOverviewScreen` draws when a refresh fails after a good read.
 */

import { mergeAnswers, ok, type HarnessBridge } from "../bridge.js";
import { atInstant, H3_NOW, MINUTE } from "../clock.js";
import { baseAnswers } from "../fixtures/base.js";
import { marketOverviewAnswers, overviewRefusals } from "../fixtures/markets.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import type { HarnessState } from "./types.js";

function untilFrame(predicate: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const tick = (): void => {
      if (predicate()) resolve();
      else requestAnimationFrame(tick);
    };
    tick();
  });
}

/** Say the window is hidden or shown, as the browser would, and tell its listeners. */
function windowHidden(hidden: boolean): void {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
}

async function failTheRefresh(_bridge: HarnessBridge): Promise<void> {
  await untilFrame(() => document.querySelector('[data-testid="overview-mover"]') !== null);
  windowHidden(true);
  await atInstant(H3_NOW + MINUTE + 1_000, () => windowHidden(false));
  // Back to the real document's own answer (the page is on screen).
  Reflect.deleteProperty(document, "hidden");
  await untilFrame(() => overviewRefusals() > 0);
}

export const marketOverviewRefreshFailed: HarnessState = {
  id: "market-overview-refresh-failed",
  title: "Market overview: a refresh that failed after a good read",
  answers: () =>
    mergeAnswers(
      baseAnswers({ sessions: [...CHATS], pendingAll: [] }),
      { sessions: { get: ({ id }) => ok(chatById(id)) } },
      marketOverviewAnswers({ refreshFails: true }),
    ),
  ui: { activeSessionId: null, shellRoute: { kind: "marketOverview", origin: null } },
  ready: '[data-vex-area="shell-screen"] [data-testid="market-overview-page"]',
  afterMount: failTheRefresh,
};
