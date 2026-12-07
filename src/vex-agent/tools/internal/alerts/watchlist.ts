/**
 * Watchlist - read or edit the tokens and Lighter markets the user follows (F01).
 *
 * A thin parser over `@vex-agent/alerts/service`, the same service the
 * Watchlist page calls. DB-only: no transaction, no approval
 * (`actionKind: local_write`); `list` reports itself as a read.
 */

import { z } from "zod";

import {
  WATCHLIST_BATCH_LIMIT,
  editWatchlist,
  readWatchlist,
  type AddToWatchlistInput,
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

const AddItem = z.object({ ...ASSET_ARG_FIELDS, label: z.string().trim().min(1).optional() }).strict();

const WatchlistArgs = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list") }).strict(),
  z.object({
    action: z.literal("add"),
    assets: z.array(AddItem)
      .min(1, { message: "assets is required for add (1 to 10)" })
      .max(WATCHLIST_BATCH_LIMIT, { message: `add takes at most ${WATCHLIST_BATCH_LIMIT} assets per call` }),
  }).strict(),
  z.object({
    action: z.literal("remove"),
    assetKeys: z.array(z.string().trim().min(1))
      .min(1, { message: "assetKeys is required for remove (1 to 10, from list)" })
      .max(WATCHLIST_BATCH_LIMIT, { message: `remove takes at most ${WATCHLIST_BATCH_LIMIT} assetKeys per call` }),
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
    // Every item is checked before any is written: a malformed item is the
    // model's mistake in the call, so the call is refused whole and nothing
    // half-lands. A service refusal (full, unknown market) is per item.
    const inputs: AddToWatchlistInput[] = [];
    for (const [index, item] of args.assets.entries()) {
      const asset = assetInputOf(item, "add");
      if (typeof asset === "string") return fail(`Watchlist: assets[${index}]: ${asset}`);
      inputs.push({ ...asset, ...(item.label === undefined ? {} : { label: item.label }) });
    }
    const { added } = await editWatchlist({ add: inputs });
    return batchResult(added.map((result) =>
      result.ok ? { ok: true, item: result.item, created: result.created } : { ok: false, refusal: refusalText("Watchlist", result) }));
  }

  const { removed } = await editWatchlist({ remove: args.assetKeys });
  return batchResult(removed.map((result) =>
    result.ok ? { ok: true, assetKey: result.assetKey } : { ok: false, refusal: refusalText("Watchlist", result) }));
}

/**
 * One result per item, in order. The call succeeds when any item did; when
 * every item was refused it fails, so a wholly refused edit never reads as done.
 */
function batchResult(results: ReadonlyArray<{ readonly ok: boolean } & Record<string, unknown>>): ToolResult {
  if (results.every((result) => !result.ok)) {
    return fail(results.map((result) => String(result["refusal"])).join(" "));
  }
  return ok({ results });
}
