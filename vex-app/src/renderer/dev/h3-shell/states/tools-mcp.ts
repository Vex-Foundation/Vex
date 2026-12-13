/**
 * STATES: TOOLS (MCP) - Settings > Tools (MCP) (docs/design/H3-DESKTOP.md,
 * Settings), with no chat selected:
 *
 *   - `tools-mcp`  one connected server with two tools: "Add a server" stands
 *                  first, the count and the connected server below it.
 *
 * The real `SettingsScreen` through `ShellScreens`; the nav's status words and
 * the page's own reads are answered here, so a capture holds no unanswered read.
 */

import type { BridgeAnswers } from "../bridge.js";
import { mergeAnswers, ok } from "../bridge.js";
import { baseAnswers } from "../fixtures/base.js";
import { CHATS, chatById } from "../fixtures/sessions.js";
import type { UserMcpListDto, UserMcpToolDto } from "@shared/schemas/user-mcp.js";
import type { WizardState } from "@shared/schemas/wizard.js";
import type { HarnessState } from "./types.js";

const SET_UP: WizardState = {
  schemaVersion: 2,
  currentStepId: "review",
  completedSteps: ["keystore", "wallets", "apiKeys", "embedding", "agentCore", "provider"],
  completed: true,
};

function tool(id: string, remoteName: string, description: string, over: Partial<UserMcpToolDto>): UserMcpToolDto {
  return {
    id,
    modelName: `mcp_t${id.replace(/-/g, "").slice(0, 16)}`,
    remoteName,
    description,
    readOnlyHint: true,
    enabled: false,
    autoRun: false,
    status: "active",
    unsupportedReason: null,
    schemaJson: '{\n  "type": "object"\n}',
    ...over,
  };
}

/** One connected server, one tool on. */
const ONE_SERVER: UserMcpListDto = {
  servers: [
    {
      id: "6f1c2b3a-4d5e-4f60-8a7b-1c2d3e4f5a60",
      name: "Docs",
      endpoint: "https://mcp.example.com/mcp",
      networkScope: "public",
      hasToken: true,
      status: "active",
      lastCheckedAt: "2026-12-13T07:00:00.000Z",
      lastError: null,
      tools: [
        tool("0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d", "search_docs", "Search the documentation.", { enabled: true }),
        tool("1b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e", "write_note", "Write a note.", { readOnlyHint: false }),
      ],
    },
  ],
  enabledCount: 1,
  maxEnabled: 10,
  maxServers: 5,
};

function answers(): BridgeAnswers {
  return mergeAnswers(baseAnswers({ sessions: [...CHATS], pendingAll: [] }), {
    sessions: { get: ({ id }) => ok(chatById(id)) },
    system: { runtime: () => ok({ native: true }), runtimeStatus: () => ok({ seq: 1, phase: "ready" }) },
    settings: { listUserMcp: () => ok(ONE_SERVER), getSuperboardKey: () => ok({ kind: "missing" }) },
    onboarding: { getWizardState: () => ok(SET_UP) },
  });
}

export const toolsMcp: HarnessState = {
  id: "tools-mcp",
  title: "Settings > Tools (MCP): Add a server first, one connected server below",
  answers,
  ui: {
    activeSessionId: null,
    shellRoute: { kind: "settings", origin: null, section: "userMcp" },
  },
  ready: '[data-vex-area="shell-screen"] [data-vex-user-mcp-server="Docs"]',
};
