/**
 * The audit log's vocabulary (migration 191): what can change, what can
 * happen to it, who can do it, the public words a row may carry, and the
 * groups the Audit log page's Show filter offers.
 *
 * Closed lists on purpose. A new kind of event is a new code here, so the
 * page's words, the filter and the secret scan (`details.ts`) all see it.
 */

/** What changed. One code per kind of thing the user owns or controls. */
export const AUDIT_ENTITY_TYPES = [
  // Account: wallets, keys and the profile
  "wallet",
  "exchange_key",
  /** Reserved for the Models settings (the user's own model keys). */
  "model_key",
  "profile",
  "time_zone",
  /** The master password that seals the vault and every wallet keystore (never its value). */
  "vault_password",
  /** Unlock with Touch ID (macOS): turned on, off, or used to unlock the vault. */
  "touch_id",
  /** Unlock with Windows Hello (Windows): the same three events. */
  "windows_hello",
  /** The vault recovery code (never the code): made, or made again. */
  "recovery_code",
  /** The vault itself, when something other than the master password opened it. */
  "vault",
  // Permissions and trading settings
  /** A Studio project's Restricted or Full access (a chat's is fixed at creation). */
  "ai_permission",
  "risk_appetite",
  /** Lighter trading on or off for a network. */
  "lighter_trading",
  /** Lighter's agent capital share. */
  "trading_limits",
  /** A Lighter market's leverage. */
  "leverage",
  /**
   * The person's spending limits for Full access: the per-trade and daily
   * limits changed or confirmed, and Pause all turned on or off.
   */
  "spend_limits",
  // Missions
  "mission",
  // Approvals
  "approval",
  // Funding
  "auto_top_up_rule",
  "withdrawal",
  // Watchlist
  "followed_wallet",
  "price_alert",
  // Tools (MCP)
  "mcp_server",
  "mcp_tool",
] as const;
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

/** What happened to it. */
export const AUDIT_ACTIONS = [
  "created",
  "imported",
  "renamed",
  "removed",
  "restored",
  "added",
  "registered",
  "verified",
  "changed",
  "accepted",
  "renewed",
  "revoked",
  "paused",
  "resumed",
  "stopped",
  "approved",
  "rejected",
  "expired",
  "started",
  "cancelled",
  "activated",
  "enabled",
  "disabled",
  "set",
  /** Touch ID or Windows Hello opened the vault. */
  "used_to_unlock",
  /** The recovery code opened the vault (a new master password is chosen next). */
  "opened_with_recovery_code",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** The app acting on its own, by name. */
export const AUDIT_SERVICES = [
  /** The approval sweep that expires a decision nobody made in time. */
  "approval_sweep",
  /**
   * The approval gate's own refusal when Approve is pressed: the request had
   * expired, or the permission it was asked under has tightened since.
   */
  "approval_gate",
  /** The Vex Inference poller that lapses an auto top-up rule past its end. */
  "vex_inference",
  /**
   * The vault unlock switching Touch ID or Windows Hello off on its own: a
   * finger was added or removed, or the sealed password no longer opens the
   * vault.
   */
  "vault_unlock",
] as const;
export type AuditService = (typeof AUDIT_SERVICES)[number];

/**
 * Who acted: the person by a click (`user`), the agent through one of its
 * tools after the person allowed it (`agent`), or the app on its own.
 */
export type AuditActor = "user" | "agent" | { readonly service: AuditService };

/**
 * The public words a row may carry, by key. Nothing else is ever stored:
 * no API key, seed phrase, password or private key has a key here, and
 * `details.ts` drops any value that looks like one anyway.
 */
export const AUDIT_DETAIL_KEYS = [
  /** 'mainnet' or 'testnet'. */
  "network",
  /** A venue's code ('lighter'). */
  "venue",
  /** A chain's slug ('base', 'solana'). */
  "chain",
  /** A PUBLIC address (a wallet's, a followed wallet's). */
  "address",
  /** A name the user gave (a wallet, a server, a mission's title). */
  "name",
  /** A market or token symbol ('ETH', 'BTC-PERP'). */
  "market",
  /** An alert's condition, in words ('above 4000'). */
  "condition",
  /** An amount with its asset ('25 USDC'). */
  "amount",
  /** What an approval was for ('swap', 'transfer'). */
  "kind",
  /** An MCP tool's name. */
  "tool",
  /** A time zone ('Europe/Warsaw'), or 'device'. */
  "timezone",
  /** A setting's new value ('25%', '10x'). */
  "value",
  /** A short reason code ('expired', 'user_stopped'). */
  "reason",
] as const;
export type AuditDetailKey = (typeof AUDIT_DETAIL_KEYS)[number];
export type AuditDetails = Readonly<Partial<Record<AuditDetailKey, string>>>;

/** The Show filter's groups, each a set of entity types. */
export const AUDIT_GROUPS = {
  accounts: ["wallet", "exchange_key", "model_key", "profile", "time_zone", "vault_password", "touch_id", "windows_hello", "recovery_code", "vault"],
  controls: ["ai_permission", "risk_appetite", "lighter_trading", "trading_limits", "leverage", "spend_limits"],
  missions: ["mission"],
  approvals: ["approval"],
  funding: ["auto_top_up_rule", "withdrawal"],
  watchlist: ["followed_wallet", "price_alert"],
  tools: ["mcp_server", "mcp_tool"],
} as const satisfies Readonly<Record<string, ReadonlyArray<AuditEntityType>>>;
export type AuditGroup = keyof typeof AUDIT_GROUPS;
export const AUDIT_GROUP_IDS = Object.keys(AUDIT_GROUPS) as ReadonlyArray<AuditGroup>;

/** One event to record. `from` and `to` come together or not at all. */
export interface AuditEvent {
  readonly entityType: AuditEntityType;
  readonly entityId: string;
  readonly action: AuditAction;
  readonly from?: string;
  readonly to?: string;
  readonly actor: AuditActor;
  readonly details?: AuditDetails;
  /** Makes a replayed write a no-op (a sweep that may run twice). */
  readonly idempotencyKey?: string;
}
