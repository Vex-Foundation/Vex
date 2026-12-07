/**
 * Tool registry lookup - the master TOOLS aggregation + by-name lookup API.
 *
 * Concatenates the per-domain `ToolDef` arrays into the single ordered master
 * array and exposes the lookup functions (`getToolDef`, `isInternalTool`,
 * `isMutatingTool`, `getPressureSafety`, `getActionKind`, `getAllTools`).
 *
 * Order matters - the LLM sees tools in the aggregation order, which can
 * subtly bias proactive selection. This module is the canonical owner of the
 * master array; `registry.ts` re-exports it.
 */

import type { ToolDef } from "../types.js";
import type { ActionKind } from "../taxonomy.js";

import { PROTOCOL_TOOLS } from "./protocol.js";
import { LIGHTER_ONBOARDING_TOOLS } from "./lighter-onboarding.js";
import { KHALANI_INTERNAL_TOOLS } from "./khalani.js";
import { ACTION_ALIAS_TOOLS } from "./action-aliases.js";
import { WEB_TOOLS } from "./web.js";
import { TWITTER_ACCOUNT_TOOLS } from "./twitter-account.js";
import { PORTFOLIO_TOOLS } from "./portfolio.js";
import { MISSION_TOOLS } from "./mission.js";
import { AUTONOMY_TOOLS } from "./autonomy.js";
import { EVM_TOOLS } from "./evm.js";
import { WALLET_TOOLS } from "./wallet.js";
import { WALLET_TRANSACTION_TOOLS } from "./wallet-transaction.js";
import { WALLET_WRAP_TOOLS } from "./wallet-wrap.js";
import { UNITS_TOOLS } from "./units.js";
import { COMPACT_TOOLS } from "./compact.js";
import { SESSION_MEMORY_TOOLS } from "./session-memory.js";
import { LONG_MEMORY_TOOLS } from "./long-memory.js";
import { PLAN_TOOLS } from "./plan.js";
import { BOARD_TOOLS } from "./board.js";
import { VEX_INFERENCE_TOOLS } from "./vex-inference.js";
import { PRICE_ALERT_TOOLS } from "./alerts.js";
import { PROFILE_TOOLS } from "./profile.js";
import { FOLLOWED_WALLET_TOOLS } from "./followed-wallets.js";
import { ASK_USER_TOOLS } from "./ask-user.js";

// Order matters - the LLM sees tools in this order, which can subtly bias
// proactive selection. Protocol discovery comes first because it is the
// structured entry point into protocol-specific capabilities.
export const TOOLS: readonly ToolDef[] = [
  ...PROTOCOL_TOOLS,
  ...LIGHTER_ONBOARDING_TOOLS,
  ...KHALANI_INTERNAL_TOOLS,
  ...ACTION_ALIAS_TOOLS,
  ...WEB_TOOLS,
  ...TWITTER_ACCOUNT_TOOLS,
  ...PORTFOLIO_TOOLS,
  // Watchlist and price alerts: local writes that only notify (F01).
  ...PRICE_ALERT_TOOLS,
  // Followed wallets: a local write that only notifies, never trades.
  ...FOLLOWED_WALLET_TOOLS,
  // The user's name and time zone: a local write behind a card in every mode.
  ...PROFILE_TOOLS,
  // Ask the user a question mid-turn; an answer is never an approval.
  ...ASK_USER_TOOLS,
  ...MISSION_TOOLS,
  ...AUTONOMY_TOOLS,
  ...EVM_TOOLS,
  ...WALLET_TOOLS,
  ...WALLET_TRANSACTION_TOOLS,
  ...WALLET_WRAP_TOOLS,
  // Vex Inference account and deposit: offered only under that provider with a session.
  ...VEX_INFERENCE_TOOLS,
  ...UNITS_TOOLS,
  ...COMPACT_TOOLS,
  ...SESSION_MEMORY_TOOLS,
  ...LONG_MEMORY_TOOLS,
  ...PLAN_TOOLS,
  // Presentation, last: it ENDS a turn, so offering it late matches when it is used.
  ...BOARD_TOOLS,
];

// ── Registry API ─────────────────────────────────────────────────

const byName = new Map<string, ToolDef>(TOOLS.map(t => [t.name, t]));

export function getToolDef(name: string): ToolDef | undefined {
  return byName.get(name);
}

export function isInternalTool(name: string): boolean {
  return getToolDef(name) !== undefined;
}

export function isMutatingTool(name: string): boolean {
  return getToolDef(name)?.mutating === true;
}

/** Whether the tool's handler owns its approval (see `ToolDef.approvalOwner`). Unknown names: false. */
export function handlerOwnsApproval(name: string): boolean {
  return getToolDef(name)?.approvalOwner === "handler";
}

/**
 * Look up the `pressureSafety` classification for a tool. Returns `undefined`
 * when the tool name is not registered - caller decides whether unknown
 * tools are dispatched through (legacy behavior) or denied. The dispatcher
 * currently returns `null` (proceed) on undefined so the routing layer can
 * produce a descriptive "unknown tool" error rather than a pressure error.
 */
export function getPressureSafety(name: string): ToolDef["pressureSafety"] | undefined {
  return getToolDef(name)?.pressureSafety;
}

/**
 * Look up the action taxonomy (`actionKind`) for an internal tool. Returns
 * `undefined` only for unregistered names - the field is REQUIRED on `ToolDef`.
 * Used by `dispatchTool` as the fallback stamp for `ToolResult.actionKind`;
 * `executeProtocolTool` overrides with the derived target classification.
 */
export function getActionKind(name: string): ActionKind | undefined {
  return getToolDef(name)?.actionKind;
}

export function getAllTools(): readonly ToolDef[] {
  return TOOLS;
}
