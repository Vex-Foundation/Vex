/**
 * STATES: VEX CLOUD LINK - Settings > VEX Cloud, with no chat selected:
 *
 *   - `cloud-link`            not connected, after a try that failed
 *   - `cloud-link-asking`     "Is this your account?", with a long email
 *   - `cloud-link-connected`  connected
 */

import type { CloudLinkView } from "@shared/schemas/cloud-link.js";
import { mergeAnswers, ok } from "../bridge.js";
import { baseAnswers } from "../fixtures/base.js";
import { CHATS } from "../fixtures/sessions.js";
import type { HarnessState } from "./types.js";

function state(id: string, title: string, view: CloudLinkView): HarnessState {
  return {
    id,
    title: `Settings > VEX Cloud: ${title}`,
    answers: () =>
      mergeAnswers(baseAnswers({ sessions: [...CHATS], pendingAll: [] }), {
        system: { runtime: () => ok({ native: true }), runtimeStatus: () => ok({ seq: 1, phase: "ready" }) },
        settings: {
          listUserMcp: () => ok({ servers: [], enabledCount: 0, maxEnabled: 10, maxServers: 5 }),
          getSuperboardKey: () => ok({ kind: "missing" }),
        },
        cloudLink: { view: () => ok(view), refresh: () => ok(view) },
      }),
    ui: { activeSessionId: null, shellRoute: { kind: "settings", origin: null, section: "cloudLink" } },
    ready: `[data-vex-cloud-link="${view.status}"]`,
  };
}

const ACCOUNT = "firstname.lastname.trading@longcompanyname.example.com";

export const cloudLinkNone = state("cloud-link", "not connected", { status: "none", problem: "timed_out" });
export const cloudLinkAsking = state("cloud-link-asking", "is this your account", { status: "asking", account: ACCOUNT });
export const cloudLinkConnected = state("cloud-link-connected", "connected", {
  status: "connected",
  account: ACCOUNT,
  expiresAt: "2027-12-26T12:00:00.000Z",
});
