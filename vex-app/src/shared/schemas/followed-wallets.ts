/**
 * Followed wallet DTOs: every input and output the Watchlist page's
 * followed-wallet channels carry, and the wallet activity event.
 *
 * Shaped to match what the engine service returns
 * (`src/vex-agent/followed-wallets/service.ts`); main validates both
 * directions with these schemas, so a drift between the two fails loudly at
 * the boundary. Following only reads public activity: nothing here names a
 * key, an amount, an approval or an order.
 *
 * Channels: `CH.followedWallets.{list, follow, unfollow, acknowledgeActivity}`
 * and the event `EV.followedWallets.activity`.
 */

import { z } from "zod";

/** Literal kept in sync with the engine's `WALLET_ACTIVITY_EVENT_TYPE`. */
export const WALLET_ACTIVITY_EVENT_TYPE = "engine.followed_wallets.activity" as const;

export const FOLLOWED_WALLET_LIMIT = 10;
export const FOLLOWED_WALLET_LABEL_MAX_CHARS = 40;
/** Unacknowledged notices the list carries, newest first. */
export const WALLET_ACTIVITY_REPLAY_LIMIT = 50;

export const followedWalletRefusalReasonSchema = z.enum([
  "unsupported_chain",
  "invalid_address",
  "invalid_label",
  "wallet_limit",
  "already_followed",
  "not_found",
]);
export type FollowedWalletRefusalReason = z.infer<typeof followedWalletRefusalReasonSchema>;

export const walletActivityDirectionSchema = z.enum(["sent", "received", "self"]);
export type WalletActivityDirection = z.infer<typeof walletActivityDirectionSchema>;

const uuid = z.string().uuid();
const isoTime = z.string().datetime({ offset: true });
const chainSlug = z.string().min(1).max(64);
const chainId = z.number().int().positive().nullable();
const walletAddress = z.string().min(1).max(128);
const label = z.string().min(1).max(FOLLOWED_WALLET_LABEL_MAX_CHARS).nullable();
const txId = z.string().min(1).max(128);

/** A refusal: a fixed code and a sentence the page shows as is. */
export const followedWalletRefusalSchema = z
  .object({
    ok: z.literal(false),
    reason: followedWalletRefusalReasonSchema,
    message: z.string().min(1).max(500),
  })
  .strict();
export type FollowedWalletRefusalDto = z.infer<typeof followedWalletRefusalSchema>;

export const walletActivityDtoSchema = z
  .object({
    id: uuid,
    walletId: uuid,
    chain: chainSlug,
    chainId,
    address: walletAddress,
    label,
    latest: txId,
    count: z.number().int().min(1).max(50),
    /** The count is a lower bound ("50+"). */
    capped: z.boolean(),
    /** EVM only; `null` on Solana. */
    direction: walletActivityDirectionSchema.nullable(),
    detectedAt: isoTime,
    acknowledgedAt: isoTime.nullable(),
  })
  .strict();
export type WalletActivityDto = z.infer<typeof walletActivityDtoSchema>;

export const followedWalletDtoSchema = z
  .object({
    id: uuid,
    chain: chainSlug,
    chainId,
    address: walletAddress,
    label,
    cursor: txId.nullable(),
    checkedAt: isoTime.nullable(),
    readStatus: z.enum(["pending", "ok", "unavailable"]),
    readReason: z.string().min(1).max(64).nullable(),
    origin: z.enum(["chat", "app"]),
    sessionId: z.string().min(1).max(200).nullable(),
    createdAt: isoTime,
    latestActivity: walletActivityDtoSchema.nullable(),
  })
  .strict();
export type FollowedWalletDto = z.infer<typeof followedWalletDtoSchema>;

export const followableChainDtoSchema = z
  .object({
    chain: chainSlug,
    chainId,
    name: z.string().min(1).max(64),
    family: z.enum(["evm", "solana"]),
    source: z.enum(["solana_rpc", "blockscout"]),
  })
  .strict();
export type FollowableChainDto = z.infer<typeof followableChainDtoSchema>;

export const unavailableChainDtoSchema = z
  .object({
    chain: chainSlug,
    chainId: z.number().int().positive(),
    name: z.string().min(1).max(64),
    reason: z.enum(["no_keyless_source", "override_invalid"]),
    message: z.string().min(1).max(500),
  })
  .strict();
export type UnavailableChainDto = z.infer<typeof unavailableChainDtoSchema>;

// ── list ────────────────────────────────────────────────────────────

export const listFollowedWalletsInputSchema = z.object({}).strict();
export type ListFollowedWalletsInput = z.infer<typeof listFollowedWalletsInputSchema>;

export const followedWalletsSnapshotSchema = z
  .object({
    wallets: z.array(followedWalletDtoSchema).max(FOLLOWED_WALLET_LIMIT),
    chains: z
      .object({
        available: z.array(followableChainDtoSchema).max(64),
        unavailable: z.array(unavailableChainDtoSchema).max(64),
      })
      .strict(),
    limits: z.object({ wallets: z.number().int().positive(), labelChars: z.number().int().positive() }).strict(),
    /** Notices not yet acknowledged, newest first: what the app replays on start. */
    unacknowledged: z.array(walletActivityDtoSchema).max(WALLET_ACTIVITY_REPLAY_LIMIT),
  })
  .strict();
export type FollowedWalletsSnapshotDto = z.infer<typeof followedWalletsSnapshotSchema>;

// ── follow ──────────────────────────────────────────────────────────

export const followWalletInputSchema = z
  .object({
    chain: z.string().trim().min(1).max(64),
    address: z.string().trim().min(1).max(128),
    label: z.string().max(FOLLOWED_WALLET_LABEL_MAX_CHARS * 2).optional(),
  })
  .strict();
export type FollowWalletInput = z.infer<typeof followWalletInputSchema>;

export const followWalletResultSchema = z.union([
  z.object({ ok: z.literal(true), wallet: followedWalletDtoSchema }).strict(),
  followedWalletRefusalSchema,
]);
export type FollowWalletResult = z.infer<typeof followWalletResultSchema>;

// ── unfollow ────────────────────────────────────────────────────────

export const unfollowWalletInputSchema = z.object({ walletId: uuid }).strict();
export type UnfollowWalletInput = z.infer<typeof unfollowWalletInputSchema>;

export const unfollowWalletResultSchema = z.union([
  z.object({ ok: z.literal(true), walletId: uuid }).strict(),
  followedWalletRefusalSchema,
]);
export type UnfollowWalletResult = z.infer<typeof unfollowWalletResultSchema>;

// ── acknowledgeActivity ─────────────────────────────────────────────

export const acknowledgeWalletActivityInputSchema = z
  .object({ activityIds: z.array(uuid).min(1).max(100) })
  .strict();
export type AcknowledgeWalletActivityInput = z.infer<typeof acknowledgeWalletActivityInputSchema>;

export const acknowledgeWalletActivityResultSchema = z
  .object({ ok: z.literal(true), acknowledged: z.number().int().nonnegative() })
  .strict();
export type AcknowledgeWalletActivityResult = z.infer<typeof acknowledgeWalletActivityResultSchema>;

// ── The activity event ──────────────────────────────────────────────

export const walletActivityEventSchema = z
  .object({
    type: z.literal(WALLET_ACTIVITY_EVENT_TYPE),
    activityId: uuid,
    walletId: uuid,
    chain: chainSlug,
    chainId,
    address: walletAddress,
    label,
    latest: txId,
    count: z.number().int().min(1).max(50),
    capped: z.boolean(),
    direction: walletActivityDirectionSchema.nullable(),
    detectedAt: isoTime,
  })
  .strict();
export type WalletActivityEventDto = z.infer<typeof walletActivityEventSchema>;
