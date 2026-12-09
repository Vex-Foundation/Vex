/**
 * STATE: MARKET OVERVIEW - the Market overview page on its Movers tab, with
 * no chat selected (docs/design/H3-DESKTOP.md section 4.9, the page frame).
 *
 * The real `MarketOverviewScreen` through `ShellScreens`, over the overview
 * fixtures (`fixtures/markets.ts`): five gainers and five losers merged over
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
  title: "Market overview: movers merged over every venue",
  answers: () =>
    mergeAnswers(
      baseAnswers({ sessions: [...CHATS], pendingAll: [] }),
      { sessions: { get: ({ id }) => ok(chatById(id)) } },
      marketOverviewAnswers({ refreshFails: false }),
    ),
  ui: { activeSessionId: null, shellRoute: { kind: "marketOverview", origin: null } },
  ready: '[data-vex-area="shell-screen"] [data-testid="overview-mover"]',
};
