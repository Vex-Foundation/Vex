/**
 * Watchlist - read or edit the tokens and Lighter markets the user follows (F01).
 *
 * A thin parser over `@vex-agent/alerts/service`, the same service the
 * Watchlist page calls. DB-only: no transaction, no approval
 * (`actionKind: local_write`); `list` reports itself as a read.
 */

import { z } from "zod";

import {
  addToWatchlist,
  readWatchlist,
  removeFromWatchlist,
  type AlertAssetInput,
  type AlertRefusal,
} from "@vex-agent/alerts/service.js";
import type { ToolResult } from "../../types.js";
import type { InternalToolContext } from "../types.js";
import { fail, ok } from "../types.js";
import { formatZodIssueForModel } from "../arg-validation.js";

/**
 * Where an asset is, as the model names it: `venue` 'dex' (the default) with
 * a chain and a token address, or 'lighter' with an environment and a market
 * symbol. Shared with PriceAlert.
 */
export const ASSET_ARG_FIELDS = {
  venue: z.enum(["dex", "lighter"]).optional(),
  chain: z.string().trim().min(1).optional(),
  tokenAddress: z.string().trim().min(1).optional(),
  environment: z.string().trim().min(1).optional(),
  market: z.string().trim().min(1).optional(),
};

interface AssetArgs {
  readonly venue?: "dex" | "lighter" | undefined;
  readonly chain?: string | undefined;
  readonly tokenAddress?: string | undefined;
  readonly environment?: string | undefined;
  readonly market?: string | undefined;
}

/**
 * The service's asset input from the model's fields, or the sentence naming
 * what is missing or mixed. Nothing is guessed: a Lighter field on a DEX call
 * (or the reverse) is refused rather than dropped.
 */
export function assetInputOf(args: AssetArgs, action: string): AlertAssetInput | string {
  if (args.venue === "lighter") {
    if (args.chain !== undefined || args.tokenAddress !== undefined) {
      return `chain and tokenAddress are for venue 'dex'; a Lighter market takes environment and market`;
    }
    if (args.environment === undefined) return `environment is required for a Lighter ${action} ('core' or 'rhc')`;
    if (args.market === undefined) return `market is required for a Lighter ${action} (e.g. 'BTC' or 'ETH/USDC')`;
    return { venue: "lighter", environment: args.environment, market: args.market };
  }
  if (args.environment !== undefined || args.market !== undefined) {
    return `environment and market are for venue 'lighter'; set venue 'lighter' for a Lighter market`;
  }
  if (args.chain === undefined) return `chain is required for ${action} (e.g. 'base' or 'solana')`;
  if (args.tokenAddress === undefined) return `tokenAddress is required for ${action}`;
  return { venue: "dex", chain: args.chain, tokenAddress: args.tokenAddress };
}

const WatchlistArgs = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }).strict(),
  z.object({
    action: z.literal("add"),
    ...ASSET_ARG_FIELDS,
    label: z.string().trim().min(1).optional(),
  }).strict(),
  z.object({
    action: z.literal("remove"),
    assetKey: z.string().trim().min(1, { message: "assetKey is required for remove (from list)" }),
  }).strict(),
]);

/** A service refusal as the one sentence the model reads, its reason named. */
export function refusalText(tool: string, refusal: AlertRefusal): string {
  return `${tool}: ${refusal.reason}. ${refusal.message}`;
}

export async function handleWatchlist(
  params: Record<string, unknown>,
  context: InternalToolContext,
): Promise<ToolResult> {
  const parsed = WatchlistArgs.safeParse(params);
  if (!parsed.success) {
    return fail(`Watchlist: ${formatZodIssueForModel(parsed.error.issues[0], params)}`);
  }
  const args = parsed.data;

  if (args.action === "list") {
    const snapshot = await readWatchlist(context.abortSignal === undefined ? {} : { signal: context.abortSignal });
    return { ...ok(snapshot), actionKind: "read" };
  }

  if (args.action === "add") {
    const asset = assetInputOf(args, "add");
    if (typeof asset === "string") return fail(`Watchlist: ${asset}`);
    const result = await addToWatchlist({
      ...asset,
      ...(args.label === undefined ? {} : { label: args.label }),
    });
    return result.ok ? ok({ item: result.item, created: result.created }) : fail(refusalText("Watchlist", result));
  }

  const removed = await removeFromWatchlist({ assetKey: args.assetKey });
  return removed.ok ? ok({ assetKey: removed.assetKey }) : fail(refusalText("Watchlist", removed));
}
