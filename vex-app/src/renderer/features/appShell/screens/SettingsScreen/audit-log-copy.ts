/**
 * The Audit log's words (Settings > Records > Audit log; VEX Cloud's
 * `activity-labels.ts` and `activity-describe.ts`, adapted to what desktop
 * records): the page's head, the Show filter's groups, and how one row's
 * codes become its sentence and its muted line.
 *
 * A row's sentence is the entity's name, then what happened, then, when the
 * event moved something, " ({from} → {to})": "Exchange key verified
 * (unverified → verified)". A code without a label reads as its words, so a
 * new code never shows as a blank.
 */

import type { AuditLogGroup, AuditLogItem } from "@shared/schemas/audit-log.js";
import { truncateAddress } from "../../../../lib/format.js";

export const AUDIT_LOG_TITLE = "Audit log";
export const AUDIT_LOG_LEAD =
  "Everything that changed in your account, from the audit log: wallets, keys, permissions, missions, approvals, funding, alerts and tools.";
export const AUDIT_LOG_HINT = "Every change to your wallets, keys, permissions and missions";
export const AUDIT_LOG_SHOW = "Show";
export const AUDIT_LOG_TIME = "Time";
export const AUDIT_LOG_WHAT = "What changed";
export const AUDIT_LOG_LOADING = "Reading the audit log…";
export const AUDIT_LOG_EMPTY_ALL = "Nothing here yet.";
export const AUDIT_LOG_EMPTY_GROUP = "No activity of this kind yet.";
export const AUDIT_LOG_LOAD_FAILED = "Could not load the audit log.";
export const AUDIT_LOG_REFRESH_FAILED = "Could not refresh the audit log.";
export const AUDIT_LOG_OLDER = "Show older";
export const AUDIT_LOG_OLDER_LOADING = "Loading older entries…";
export const AUDIT_LOG_OLDER_FAILED = "Could not load older entries.";
export const AUDIT_LOG_RETRY = "Retry";

export type AuditLogFilter = AuditLogGroup | "all";

/** The Show filter, in order: all activity, then one entry per group. */
export const AUDIT_LOG_FILTERS: ReadonlyArray<{ readonly value: AuditLogFilter; readonly label: string }> = [
  { value: "all", label: "All activity" },
  { value: "accounts", label: "Wallets, keys and profile" },
  { value: "controls", label: "Permissions and trading" },
  { value: "missions", label: "Missions" },
  { value: "approvals", label: "Approvals" },
  { value: "funding", label: "Funding and withdrawals" },
  { value: "watchlist", label: "Watchlist and alerts" },
  { value: "tools", label: "Tools (MCP)" },
];

const ENTITY_LABELS: Readonly<Record<string, string>> = {
  wallet: "Wallet",
  exchange_key: "Exchange key",
  model_key: "Model key",
  profile: "Profile name",
  time_zone: "Time zone",
  vault_password: "Password",
  touch_id: "Touch ID",
  windows_hello: "Windows Hello",
  recovery_code: "Recovery code",
  vault: "Vault",
  ai_permission: "AI permission",
  risk_appetite: "Risk appetite",
  lighter_trading: "Lighter trading",
  trading_limits: "Agent capital share",
  leverage: "Leverage",
  spend_limits: "Spending limits",
  mission: "Mission",
  approval: "Approval",
  auto_top_up_rule: "Auto top-up rule",
  withdrawal: "Withdrawal",
  followed_wallet: "Followed wallet",
  price_alert: "Price alert",
  mcp_server: "MCP server",
  mcp_tool: "MCP tool",
};

/** What happened, in the qualifier register after the name, so lowercase. */
const ACTION_LABELS: Readonly<Record<string, string>> = {
  enabled: "turned on",
  disabled: "turned off",
  used_to_unlock: "used to unlock Vex",
  opened_with_recovery_code: "opened with recovery code",
};

/**
 * What happened to one kind of thing, where the shared word would mislead:
 * the spending limits' first confirmation and Pause all (owner decision,
 * 2026-12-14). Read before `ACTION_LABELS`.
 */
const ENTITY_ACTION_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  spend_limits: {
    changed: "changed",
    accepted: "confirmed for Full access",
    paused: "paused: Pause all on",
    resumed: "resumed: Pause all off",
  },
};

/** A state, lowercase, inside the parentheses. */
const STATE_LABELS: Readonly<Record<string, string>> = {
  restricted: "Restricted",
  full: "Full",
  paused_user: "paused",
  paused_wake: "waiting",
  paused_approval: "waiting for approval",
  paused_error: "paused on an error",
  paused_plan_acceptance: "waiting for the plan",
  paused_user_form: "waiting for you",
  ask_first: "ask first",
  run_without_asking: "run without asking",
};

const ACTOR_LABELS: Readonly<Record<AuditLogItem["actorType"], string>> = {
  user: "You",
  agent: "Vex",
  service: "Vex",
};

const SERVICE_LABELS: Readonly<Record<string, string>> = {
  approval_sweep: "Approval expiry",
  approval_gate: "Approval check",
  vex_inference: "Vex Inference",
  vault_unlock: "Vault unlock",
};

/** The `reason` codes that have words of their own: how a spending change was allowed. */
const REASON_LABELS: Readonly<Record<string, string>> = {
  reauth_password: "confirmed with the master password",
  reauth_biometric: "confirmed with Touch ID or Windows Hello",
  no_reauth: "no confirmation needed",
};

/** Network codes as the person knows them (Lighter's two mainnets have names). */
const NETWORK_LABELS: Readonly<Record<string, string>> = {
  core: "Lighter mainnet",
  rhc: "Robinhood Chain",
};

/** Details as the muted line shows them, in this order; any other key is left out. */
const DETAIL_ORDER = [
  "network",
  "venue",
  "chain",
  "name",
  "market",
  "condition",
  "value",
  "amount",
  "tool",
  "kind",
  "timezone",
  "address",
  "reason",
] as const;

/** A code as words, the fallback for a code without a label ("signer_verified" → "signer verified"). */
export const words = (code: string): string => code.replaceAll("_", " ");

function labelOf(registry: Readonly<Record<string, string>>, code: string): string | undefined {
  return Object.hasOwn(registry, code) ? registry[code] : undefined;
}

/** The row's sentence: "Exchange key verified (unverified → verified)". */
export function auditSentence(item: Pick<AuditLogItem, "entityType" | "action" | "fromState" | "toState">): string {
  const entity = labelOf(ENTITY_LABELS, item.entityType) ?? words(item.entityType);
  const own = Object.hasOwn(ENTITY_ACTION_LABELS, item.entityType) ? ENTITY_ACTION_LABELS[item.entityType] : undefined;
  const action =
    (own === undefined ? undefined : labelOf(own, item.action)) ?? labelOf(ACTION_LABELS, item.action) ?? words(item.action);
  const state = (code: string): string => labelOf(STATE_LABELS, code) ?? words(code);
  const moved =
    item.fromState !== null && item.toState !== null
      ? ` (${state(item.fromState)} → ${state(item.toState)})`
      : "";
  return `${entity} ${action}${moved}`;
}

/** Who acted: "You", "Vex", or the service's name. */
export function auditActor(item: Pick<AuditLogItem, "actorType" | "actorService">): string {
  if (item.actorType === "service" && item.actorService !== null) {
    return labelOf(SERVICE_LABELS, item.actorService) ?? words(item.actorService);
  }
  return ACTOR_LABELS[item.actorType];
}

function detailText(key: string, value: string): string {
  if (key === "network") return labelOf(NETWORK_LABELS, value) ?? value;
  if (key === "reason") return labelOf(REASON_LABELS, value) ?? words(value);
  if (key === "venue") return words(value);
  if (key === "timezone" && value === "device") return "this device's zone";
  // A wallet address reads short, as the rest of the app shows one (0x7a57…0001).
  if (key === "address") return truncateAddress(value);
  return value;
}

/** The muted line under the sentence: the actor, then the context tags, joined by " · ". */
export function auditMeta(item: Pick<AuditLogItem, "actorType" | "actorService" | "details">): string {
  const tags = DETAIL_ORDER.flatMap((key) => {
    const value = item.details[key];
    return value === undefined ? [] : [detailText(key, value)];
  });
  return [auditActor(item), ...tags].join(" · ");
}
