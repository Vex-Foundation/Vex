/**
 * AUDIT LOG FIXTURES - Settings > Records > Audit log over a week of the
 * user's changes, newest first, one row of each kind the page words
 * differently: a move in parentheses, an actor that is the agent or a
 * service, Lighter's network by name, a public address, a tool's name.
 *
 * FIXTURE DATA, NEVER SHOWN AS REAL. Every row is typed by the real DTO
 * (`shared/schemas/audit-log.ts`); the addresses are the base fixtures'
 * made-up ones, the ids are counters. `next` is set, so the page shows
 * "Show older" under the rows.
 */

import type { AuditLogItem, AuditLogPage } from "@shared/schemas/audit-log.js";
import { DAY, HOUR, MINUTE, isoAt } from "../clock.js";

const EVM = "0x7e57000000000000000000000000000000000001";

let seq = 60;
function row(offsetMs: number, patch: Partial<AuditLogItem> & Pick<AuditLogItem, "entityType" | "action">): AuditLogItem {
  seq -= 1;
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    seq,
    fromState: null,
    toState: null,
    actorType: "user",
    actorService: null,
    details: {},
    at: isoAt(offsetMs),
    ...patch,
  };
}

const ROWS: readonly AuditLogItem[] = [
  row(-12 * MINUTE, {
    entityType: "approval",
    action: "approved",
    fromState: "pending",
    toState: "approved",
    details: { kind: "lighter_order" },
  }),
  row(-40 * MINUTE, {
    entityType: "exchange_key",
    action: "activated",
    fromState: "verified",
    toState: "active",
    actorType: "agent",
    details: { venue: "lighter", network: "rhc" },
  }),
  row(-41 * MINUTE, {
    entityType: "exchange_key",
    action: "verified",
    fromState: "unverified",
    toState: "verified",
    actorType: "agent",
    details: { venue: "lighter", network: "rhc" },
  }),
  row(-3 * HOUR, {
    entityType: "mission",
    action: "accepted",
    details: { name: "Weekly ETH ladder" },
  }),
  row(-5 * HOUR, {
    entityType: "ai_permission",
    action: "changed",
    fromState: "restricted",
    toState: "full",
    details: { name: "Research desk" },
  }),
  row(-1 * DAY, {
    entityType: "approval",
    action: "expired",
    fromState: "pending",
    toState: "expired",
    actorType: "service",
    actorService: "approval_sweep",
    details: { kind: "swap" },
  }),
  row(-1 * DAY - 2 * HOUR, {
    entityType: "trading_limits",
    action: "changed",
    details: { venue: "lighter", network: "core", value: "25%" },
  }),
  row(-2 * DAY, {
    entityType: "auto_top_up_rule",
    action: "created",
    details: { address: EVM },
  }),
  row(-2 * DAY - 3 * HOUR, {
    entityType: "price_alert",
    action: "set",
    actorType: "agent",
    details: { market: "ETH", condition: "rises 5%", chain: "base" },
  }),
  row(-3 * DAY, {
    entityType: "mcp_tool",
    action: "enabled",
    details: { name: "Research", tool: "search_papers" },
  }),
  row(-4 * DAY, {
    entityType: "time_zone",
    action: "changed",
    details: { timezone: "Europe/Warsaw" },
  }),
  row(-6 * DAY, {
    entityType: "wallet",
    action: "created",
    details: { chain: "evm", address: EVM, name: "Main" },
  }),
];

/** The newest page: twelve rows, and an older page behind them. */
export const AUDIT_LOG_PAGE: AuditLogPage = { items: [...ROWS], next: seq };

/** A new install: nothing recorded yet. */
export const AUDIT_LOG_EMPTY: AuditLogPage = { items: [], next: null };
