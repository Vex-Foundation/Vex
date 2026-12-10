/**
 * The followed wallet service: the ONE owner of the rules.
 *
 * The `FollowedWallets` chat tool and the Watchlist page's IPC channels both
 * call these functions, so the limit, the validation and the refusals are
 * identical whichever way a wallet is followed. Following only reads public
 * activity and raises a notice: nothing here signs, sends, trades or creates
 * an approval, and no wake, mission or order code reads these rows.
 *
 * Refusals are values, never throws: `{ ok: false, reason, message }`, where
 * `reason` is a fixed code ({@link FollowedWalletRefusalReason}) and `message`
 * a plain sentence a tool result or the page can show as is.
 */

import {
  addressShapeHint,
  isValidAddressForFamily,
  normalizeAddressForFamily,
  resolveWatchChain,
} from "../engine/wake/watch/token-price/chain-domain.js";
import * as walletRepo from "../db/repos/followed-wallets.js";
import { recordAuditEvent, type AuditEvent } from "../db/repos/audit-events.js";
import type { FollowedWalletOrigin, FollowedWalletRow, WalletActivityRow } from "../db/repos/followed-wallets.js";
import { listFollowableChains, type FollowableChains } from "./chains.js";

/** How many wallets may be followed at once, and how long a label may be. */
export const WALLET_LIMIT = 10;
export const WALLET_LABEL_MAX_CHARS = 40;
/** Unacknowledged notices the replay carries, newest first. */
export const ACTIVITY_REPLAY_LIMIT = 50;

export const FOLLOWED_WALLET_REFUSAL_REASONS = [
  "unsupported_chain",
  "invalid_address",
  "invalid_label",
  "wallet_limit",
  "already_followed",
  "not_found",
] as const;
export type FollowedWalletRefusalReason = (typeof FOLLOWED_WALLET_REFUSAL_REASONS)[number];

export interface FollowedWalletRefusal {
  readonly ok: false;
  readonly reason: FollowedWalletRefusalReason;
  readonly message: string;
}

export interface FollowedWalletView extends FollowedWalletRow {
  /** This wallet's newest notice, or `null` when none was raised yet. */
  readonly latestActivity: WalletActivityRow | null;
}

export interface FollowedWalletsSnapshot {
  readonly wallets: readonly FollowedWalletView[];
  readonly chains: FollowableChains;
  readonly limits: { readonly wallets: number; readonly labelChars: number };
  /** Notices not yet acknowledged, newest first: what the app replays on start. */
  readonly unacknowledged: readonly WalletActivityRow[];
}

export interface FollowedWalletServiceDeps {
  readonly repo: Pick<
    typeof walletRepo,
    | "listWallets"
    | "listLatestActivity"
    | "followWallet"
    | "unfollowWallet"
    | "findWallet"
    | "listUnacknowledgedActivity"
    | "acknowledgeActivity"
  >;
  readonly listFollowableChains: () => FollowableChains;
  /** The audit log's writer (never throws); absent, nothing is recorded. */
  readonly recordAudit?: (event: AuditEvent) => Promise<unknown>;
}

const DEFAULT_DEPS: FollowedWalletServiceDeps = {
  repo: walletRepo,
  listFollowableChains,
  recordAudit: (event) => recordAuditEvent(event),
};

/** The audit row for a follow or an unfollow, after its write committed. */
async function auditFollow(
  deps: FollowedWalletServiceDeps,
  wallet: FollowedWalletRow,
  action: "added" | "removed",
  origin: FollowedWalletOrigin,
): Promise<void> {
  await deps.recordAudit?.({
    entityType: "followed_wallet",
    entityId: wallet.id,
    action,
    // The chat tool is the agent; the Watchlist page is the person.
    actor: origin === "chat" ? "agent" : "user",
    details: {
      chain: wallet.chain,
      address: wallet.address,
      ...(wallet.label === null ? {} : { name: wallet.label }),
    },
  });
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function refuse(reason: FollowedWalletRefusalReason, message: string): FollowedWalletRefusal {
  return { ok: false, reason, message };
}

function chainNote(chains: FollowableChains): string {
  return `Wallets can be followed on ${chains.available.map((c) => c.chain).join(", ")}.`;
}

/** The user's own label, cleaned, or `null` when none was given. */
function ownLabel(raw: string | null | undefined): string | null | FollowedWalletRefusal {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > WALLET_LABEL_MAX_CHARS) {
    return refuse("invalid_label", `A label is at most ${WALLET_LABEL_MAX_CHARS} characters.`);
  }
  return trimmed;
}

interface ResolvedWallet {
  readonly chain: string;
  readonly chainId: number | null;
  readonly address: string;
}

function resolveWallet(
  chain: string,
  address: string,
  deps: FollowedWalletServiceDeps,
): ResolvedWallet | FollowedWalletRefusal {
  const chains = deps.listFollowableChains();
  const resolved = resolveWatchChain(chain);
  if (resolved === null) {
    return refuse("unsupported_chain", `"${chain.slice(0, 40)}" is not a supported chain. ${chainNote(chains)}`);
  }
  const offered = chains.available.find((c) => c.chain === resolved.slug);
  if (offered === undefined) {
    const why = chains.unavailable.find((c) => c.chain === resolved.slug);
    return refuse("unsupported_chain", `${why?.message ?? `${resolved.slug} is not offered.`} ${chainNote(chains)}`);
  }
  const trimmed = address.trim();
  if (!isValidAddressForFamily(resolved.family, trimmed)) {
    return refuse(
      "invalid_address",
      `That is not a wallet address for ${resolved.slug}: ${addressShapeHint(resolved.family).replace("tokenAddress", "the address")}.`,
    );
  }
  return {
    chain: offered.chain,
    chainId: offered.chainId,
    address: normalizeAddressForFamily(resolved.family, trimmed),
  };
}

function isRefusal(value: unknown): value is FollowedWalletRefusal {
  return typeof value === "object" && value !== null && "ok" in value && value.ok === false;
}

// ── Reads ───────────────────────────────────────────────────────────

/** Followed wallets with their newest notice, the chains on offer, and the limits. */
export async function readFollowedWallets(
  deps: FollowedWalletServiceDeps = DEFAULT_DEPS,
): Promise<FollowedWalletsSnapshot> {
  const [wallets, latest, unacknowledged] = await Promise.all([
    deps.repo.listWallets(),
    deps.repo.listLatestActivity(),
    deps.repo.listUnacknowledgedActivity(ACTIVITY_REPLAY_LIMIT),
  ]);
  const byWallet = new Map(latest.map((a) => [a.walletId, a]));
  return {
    wallets: wallets.map((w) => ({ ...w, latestActivity: byWallet.get(w.id) ?? null })),
    chains: deps.listFollowableChains(),
    limits: { wallets: WALLET_LIMIT, labelChars: WALLET_LABEL_MAX_CHARS },
    unacknowledged,
  };
}

/** Notices the user has not closed yet, newest first, for the replay on start. */
export async function listUnacknowledgedWalletActivity(
  deps: FollowedWalletServiceDeps = DEFAULT_DEPS,
): Promise<WalletActivityRow[]> {
  return deps.repo.listUnacknowledgedActivity(ACTIVITY_REPLAY_LIMIT);
}

// ── Writes ──────────────────────────────────────────────────────────

export interface FollowWalletInput {
  readonly chain: string;
  readonly address: string;
  readonly label?: string | null;
  readonly origin: FollowedWalletOrigin;
  readonly sessionId?: string | null;
}

export type FollowWalletOutcome =
  | { readonly ok: true; readonly wallet: FollowedWalletRow }
  | FollowedWalletRefusal;

/** Follow an address. Never signs or sends anything: it only stores what to read. */
export async function followWallet(
  input: FollowWalletInput,
  deps: FollowedWalletServiceDeps = DEFAULT_DEPS,
): Promise<FollowWalletOutcome> {
  const wallet = resolveWallet(input.chain, input.address, deps);
  if (isRefusal(wallet)) return wallet;
  const label = ownLabel(input.label);
  if (isRefusal(label)) return label;
  const result = await deps.repo.followWallet(
    { ...wallet, label, origin: input.origin, sessionId: input.sessionId ?? null },
    WALLET_LIMIT,
  );
  if (result.ok) {
    await auditFollow(deps, result.wallet, "added", input.origin);
    return { ok: true, wallet: result.wallet };
  }
  if (result.reason === "already_followed") {
    return refuse("already_followed", `That wallet is already followed on ${wallet.chain}.`);
  }
  return refuse("wallet_limit", `At most ${WALLET_LIMIT} wallets can be followed. Unfollow one first.`);
}

/**
 * Which wallet to stop following: by id, or by chain and address. `origin`
 * says who asked (for the audit log): the chat tool, or the page (default).
 */
export type UnfollowWalletInput = (
  | { readonly id: string }
  | { readonly chain: string; readonly address: string }
) & { readonly origin?: FollowedWalletOrigin };

export type UnfollowWalletOutcome =
  | { readonly ok: true; readonly wallet: FollowedWalletRow }
  | FollowedWalletRefusal;

const NOT_FOLLOWED = "That wallet is not followed.";

export async function unfollowWallet(
  input: UnfollowWalletInput,
  deps: FollowedWalletServiceDeps = DEFAULT_DEPS,
): Promise<UnfollowWalletOutcome> {
  let id: string;
  if ("id" in input) {
    id = input.id.trim();
    if (!UUID_PATTERN.test(id)) return refuse("not_found", NOT_FOLLOWED);
  } else {
    // Unfollowing never needs the chain to still be on offer.
    const resolved = resolveWatchChain(input.chain);
    if (resolved === null) return refuse("not_found", NOT_FOLLOWED);
    const trimmed = input.address.trim();
    if (!isValidAddressForFamily(resolved.family, trimmed)) return refuse("not_found", NOT_FOLLOWED);
    const found = await deps.repo.findWallet(resolved.slug, normalizeAddressForFamily(resolved.family, trimmed));
    if (found === null) return refuse("not_found", NOT_FOLLOWED);
    id = found.id;
  }
  const removed = await deps.repo.unfollowWallet(id);
  if (removed === null) return refuse("not_found", NOT_FOLLOWED);
  await auditFollow(deps, removed, "removed", input.origin ?? "app");
  return { ok: true, wallet: removed };
}

/** Mark notices seen. Unknown ids are skipped. Returns how many changed. */
export async function acknowledgeWalletActivity(
  input: { readonly activityIds: readonly string[] },
  deps: FollowedWalletServiceDeps = DEFAULT_DEPS,
): Promise<number> {
  const ids = input.activityIds.map((id) => id.trim()).filter((id) => UUID_PATTERN.test(id));
  return deps.repo.acknowledgeActivity(ids);
}
