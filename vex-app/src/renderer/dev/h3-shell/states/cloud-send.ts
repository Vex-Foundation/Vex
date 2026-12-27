/**
 * STATES: SEND TO VEX CLOUD - Settings > VEX Cloud, connected, with the
 * sending view opened by the same presses a user makes:
 *
 *   - `cloud-send-choosing`  every kind saved, with long names, blocked items
 *                            and 100 memories; memories, chats and missions on
 *   - `cloud-send-off`       as it opens: all eight off
 *   - `cloud-send-preview`   what will be sent, with the user's own words
 *   - `cloud-send-sent`      sent, but the browser did not open
 *   - `cloud-send-refused`   one item refused, choices kept
 */

import type { CloudSendKind, CloudSendOption, CloudSendOptionsResult, CloudSendResult } from "@shared/schemas/cloud-send.js";
import { CLOUD_SEND_KINDS, CLOUD_SEND_LIMITS } from "@shared/schemas/cloud-send.js";
import { mergeAnswers, ok } from "../bridge.js";
import { cloudLinkConnected } from "./cloud-link.js";
import type { HarnessState } from "./types.js";

function item(id: string, label: string, over: Partial<CloudSendOption> = {}): CloudSendOption {
  return { id, label, detail: null, state: "ready", reason: null, warning: null, text: null, maxText: null, hasSummary: null, seal: id, ...over };
}

const LONG_TEXT =
  "Keep the core position in ETH and only trade around it with a small part. When the funding rate stays high for more than two days, cut the leverage first and ask before adding anything new. Never average down after a loss on the same day, and always write down why a trade was opened, so it can be judged later.";

const MEMORIES: CloudSendOption[] = Array.from({ length: 100 }, (_, index) =>
  index === 1
    ? item("m1", "How to treat the core position", {
        state: "edit",
        reason: "It is too long. Shorten it to 280 characters.",
        text: LONG_TEXT,
        maxText: 280,
      })
    : index === 2
      ? item("m2", "Memory", { state: "blocked", reason: "It seems to hold a password or a key, so Vex will not send it." })
      : item(`m${index}`, `Trading habit ${index + 1}`, {
          text: "Prefers limit orders, and wants the risk named before any trade idea.",
          maxText: 280,
        }),
);

const ITEMS: Readonly<Record<CloudSendKind, readonly CloudSendOption[]>> = {
  watchlist: Array.from({ length: 34 }, (_, index) =>
    item(`w${index}`, index === 0 ? "A wrapped staked token with a remarkably long market name, second series" : `Market ${index + 1}`, {
      detail: "ethereum, 0x1111111111111111111111111111111111111111",
    }),
  ),
  wallet: [item("f1", "Desk to follow", { detail: "base, 0x2222222222222222222222222222222222222222" })],
  alert: [
    item("a1", "ETH", { detail: "Above 5000 USD, Lighter Core perp. Note: take some profit" }),
    item("a2", "SOL", { detail: "Falls 10%, Lighter Core perp", state: "blocked", reason: "This alert already fired." }),
  ],
  memory: MEMORIES,
  profile: [item("display_name", "Your name", { detail: "Alexandra" }), item("timezone", "Time zone", { detail: "Europe/Warsaw" })],
  chat: [
    item("c1", "Should I move the staked position before the unlock at the end of the month?", {
      detail: "Started 2026-12-20",
      state: "edit",
      reason: "Read its summary first.",
      maxText: 4_000,
      hasSummary: true,
    }),
    item("c2", "Comparing two lending markets", {
      detail: "Started 2026-12-18",
      state: "edit",
      reason: "Make or write a summary first.",
      maxText: 4_000,
      hasSummary: false,
    }),
  ],
  mission: [
    item("g1", "Weekly rebalance", {
      text: "Every Monday, compare the portfolio with the target of 60% ETH, 30% stablecoins and 10% SOL.\nPropose the trades that bring it back. Do nothing when every part is within 3%.",
      maxText: 4_000,
      warning: "This mission still runs in Vex. Stop it first, so it does not run twice.",
    }),
  ],
  tool: [
    item("t1", "Research server", { detail: "https://research.example.com/mcp" }),
    item("t2", "Notes on this computer", {
      detail: "localhost:8080",
      state: "blocked",
      reason: "This server is on this computer, so VEX Cloud cannot reach it.",
    }),
  ],
};

const OPTIONS: CloudSendOptionsResult = {
  status: "ready",
  groups: CLOUD_SEND_KINDS.map((kind) => ({
    kind,
    max: CLOUD_SEND_LIMITS[kind],
    items: [...ITEMS[kind]],
    more: kind === "memory",
  })),
};

const SENT: CloudSendResult = { status: "sent", count: 7, expiresAt: "2027-01-03T12:00:00.000Z", opened: false };
const REFUSED: CloudSendResult = {
  status: "refused",
  problem: "items_refused",
  message: "Some items cannot be sent. Nothing was sent.",
  items: [{ kind: "memory", id: "m0", label: "Trading habit 1", reason: "It seems to hold a password or a key, so Vex will not send it." }],
};
const SUMMARY =
  "You asked whether to move a staked position before the monthly unlock. Two routes were compared: waiting for the queue, or selling the liquid version.\n\nYou chose to wait, because the discount was larger than the reward lost. Still open: what to do if the discount closes early.";

async function press(selector: string): Promise<void> {
  const until = performance.now() + 20_000;
  for (;;) {
    const found = document.querySelector<HTMLElement>(selector);
    if (found !== null && !found.matches(":disabled")) {
      found.click();
      return;
    }
    if (performance.now() > until) throw new Error(`nothing to press at ${selector}`);
    await new Promise((next) => setTimeout(next, 30));
  }
}

const OPEN = '[data-vex-cloud-link] + .vex-pref [data-vex-button="primary"]';
const NEXT = '.vex-send__bar [data-vex-button="primary"]';
const flip = (kind: CloudSendKind): string => `[data-vex-send-kind="${kind}"] [role="switch"]`;
const pick = (key: string): string => `[data-vex-send-item="${key}"] input`;
const CHAT = '[data-vex-send-item="chat:c1"]';

/** Seven items: a name and a zone, a wallet, a memory, a chat and a mission, and a tool. */
const PICKED = [
  flip("wallet"),
  flip("memory"),
  pick("memory:m0"),
  flip("profile"),
  flip("chat"),
  pick("chat:c1"),
  `${CHAT} .vex-send__ask button`,
  `${CHAT} textarea`,
  flip("mission"),
  pick("mission:g1"),
  flip("tool"),
  NEXT,
];

function state(id: string, title: string, presses: readonly string[], ready: string, result: CloudSendResult = SENT): HarnessState {
  return {
    ...cloudLinkConnected,
    id,
    title: `Settings > VEX Cloud > Send: ${title}`,
    ready,
    answers: () =>
      mergeAnswers(cloudLinkConnected.answers(), {
        cloudSend: {
          options: () => ok(OPTIONS),
          sendItems: () => ok(result),
          summarizeChat: () => ({ promise: ok({ status: "ready", summary: SUMMARY, source: "stored" }), cancel: () => undefined }),
        },
      }),
    afterMount: async () => {
      for (const selector of [OPEN, ...presses]) await press(selector);
      while (document.querySelector(ready) === null) await new Promise((next) => setTimeout(next, 30));
    },
  };
}

export const CLOUD_SEND_STATES: readonly HarnessState[] = [
  state("cloud-send-off", "as it opens", [], '[data-vex-cloud-send="choose"]'),
  state(
    "cloud-send-choosing",
    "choosing",
    [
      flip("watchlist"),
      flip("alert"),
      flip("memory"),
      pick("memory:m0"),
      pick("memory:m1"),
      flip("chat"),
      pick("chat:c1"),
      `${CHAT} .vex-send__ask button`,
      pick("chat:c2"),
      flip("mission"),
      flip("tool"),
    ],
    `${CHAT} textarea`,
  ),
  state("cloud-send-preview", "preview", PICKED, '[data-vex-cloud-send="preview"]'),
  state("cloud-send-sent", "sent", [...PICKED, NEXT], '[data-vex-cloud-send="sent"]'),
  state("cloud-send-refused", "refused", [...PICKED, NEXT], "[data-vex-send-refused]", REFUSED),
];
