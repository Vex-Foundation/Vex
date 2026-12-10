/**
 * STATES: AUDIT LOG - Settings > Records > Audit log (docs/design/H3-DESKTOP.md
 * section 4.20), with no chat selected:
 *
 *   - `audit-log`        a week of changes, newest first, with "Show older";
 *   - `audit-log-empty`  a new install: "Nothing here yet.";
 *   - `audit-log-show`   the rows with the Show filter open over them.
 *
 * The real `SettingsScreen` through `ShellScreens`. Besides the base answers
 * the page reads the nav's status words (the Superboard key, the user's MCP
 * servers, the runtime mode) and the log itself; each is answered here, so a
 * capture holds no unanswered read.
 */

import type { BridgeAnswers } from "../bridge.js";
import { mergeAnswers, ok } from "../bridge.js";
import { AUDIT_LOG_EMPTY, AUDIT_LOG_PAGE } from "../fixtures/audit-log.js";
import { baseAnswers } from "../fixtures/base.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import type { AuditLogPage } from "@shared/schemas/audit-log.js";
import type { UserMcpListDto } from "@shared/schemas/user-mcp.js";
import type { WizardState } from "@shared/schemas/wizard.js";
import type { HarnessState } from "./types.js";

/** Set up end to end: every wizard step done. */
const SET_UP: WizardState = {
  schemaVersion: 2,
  currentStepId: "review",
  completedSteps: ["keystore", "wallets", "apiKeys", "embedding", "agentCore", "provider"],
  completed: true,
};

/** No MCP server added. */
const NO_MCP: UserMcpListDto = { servers: [], enabledCount: 0, maxEnabled: 10, maxServers: 5 };

const READY = '[data-vex-area="shell-screen"] [data-vex-audit-log]';

function answers(page: AuditLogPage): () => BridgeAnswers {
  return () =>
    mergeAnswers(baseAnswers({ sessions: [...CHATS], pendingAll: [] }), {
      sessions: { get: ({ id }) => ok(chatById(id)) },
      auditLog: { list: () => ok(page) },
      // The nav's status words and the Settings page's own reads.
      system: { runtime: () => ok({ native: true }), runtimeStatus: () => ok({ seq: 1, phase: "ready" }) },
      settings: { listUserMcp: () => ok(NO_MCP), getSuperboardKey: () => ok({ kind: "missing" }) },
      onboarding: { getWizardState: () => ok(SET_UP) },
    });
}

const ui = {
  activeSessionId: null,
  shellRoute: { kind: "settings", origin: null, section: "auditLog" },
} as const;

/** Resolve once `selector` is in the document, checking each frame. */
function present(selector: string): Promise<Element> {
  return new Promise((resolve) => {
    const look = (): void => {
      const found = document.querySelector(selector);
      if (found === null) requestAnimationFrame(look);
      else resolve(found);
    };
    look();
  });
}

export const auditLog: HarnessState = {
  id: "audit-log",
  title: "Settings > Records > Audit log: a week of changes",
  answers: answers(AUDIT_LOG_PAGE),
  ui,
  ready: `${READY} .vex-audit__list`,
};

export const auditLogEmpty: HarnessState = {
  id: "audit-log-empty",
  title: "Settings > Records > Audit log: nothing recorded yet",
  answers: answers(AUDIT_LOG_EMPTY),
  ui,
  ready: `${READY} [data-scope="Audit log"]`,
};

export const auditLogShow: HarnessState = {
  id: "audit-log-show",
  title: "Settings > Records > Audit log: the Show filter open",
  answers: answers(AUDIT_LOG_PAGE),
  ui,
  ready: `${READY} [role="listbox"]`,
  afterMount: async () => {
    await present(`${READY} .vex-audit__list`);
    const trigger = await present(`${READY} [role="combobox"]`);
    if (trigger instanceof HTMLElement) trigger.click();
    await present(`${READY} [role="listbox"]`);
  },
};
