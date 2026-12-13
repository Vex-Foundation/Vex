/**
 * STATES: THE CALM WATCHLIST (docs/design/H3-DESKTOP.md section 4.14, owner
 * decision 2026-12-13): one column at the reading width, ruled lists on the
 * ground, the follow forms folded.
 *
 *   watchlist              two followed tokens, WETH with an armed alert
 *   watchlist-empty        nothing followed, no alerts, no wallets
 *   watchlist-form-open    the two tokens with "+ Follow a token" opened
 *   watchlist-wallets      the two tokens and one followed wallet
 *
 * The real `WatchlistScreen` through `ShellScreens`, over
 * `fixtures/markets.ts`'s `watchlistAnswers`.
 */

import { mergeAnswers, ok } from "../bridge.js";
import { baseAnswers } from "../fixtures/base.js";
import { watchlistAnswers } from "../fixtures/markets.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import type { HarnessState } from "./types.js";

function base(tokens: "two" | "none", wallet: boolean): HarnessState["answers"] {
  return () =>
    mergeAnswers(
      baseAnswers({ sessions: [...CHATS], pendingAll: [] }),
      { sessions: { get: ({ id }) => ok(chatById(id)) } },
      watchlistAnswers({ tokens, wallet }),
    );
}

const UI: HarnessState["ui"] = { activeSessionId: null, shellRoute: { kind: "watchlist", origin: null } };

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

export const watchlistTwo: HarnessState = {
  id: "watchlist",
  title: "Watchlist: two followed tokens, one with an alert",
  answers: base("two", false),
  ui: UI,
  ready: '[data-vex-area="shell-screen"] [data-testid="watchlist-row"]',
};

export const watchlistEmpty: HarnessState = {
  id: "watchlist-empty",
  title: "Watchlist: nothing followed yet",
  answers: base("none", false),
  ui: UI,
  ready: '[data-vex-area="shell-screen"] [data-testid="watchlist-empty"]',
};

export const watchlistFormOpen: HarnessState = {
  id: "watchlist-form-open",
  title: "Watchlist: the follow form opened in place",
  answers: base("two", false),
  ui: UI,
  ready: '[data-vex-area="shell-screen"] [data-testid="watchlist-add"]',
  afterMount: async () => {
    const key = await untilFrame(() => document.querySelector<HTMLButtonElement>('[data-testid="watchlist-add-fold-key"]'));
    key.click();
    await untilFrame(() => document.querySelector('[data-testid="watchlist-add"]'));
  },
};

export const watchlistWallets: HarnessState = {
  id: "watchlist-wallets",
  title: "Watchlist: two tokens and one followed wallet",
  answers: base("two", true),
  ui: UI,
  ready: '[data-vex-area="shell-screen"] [data-testid="followed-wallet-row"]',
};
