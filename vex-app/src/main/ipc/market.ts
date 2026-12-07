/**
 * vex.market.* — read-only VEX market snapshot IPC surface (T1).
 *
 * The single handler returns main's in-memory snapshot cache (no network call);
 * the live poll + `EV.market.vex` broadcast are owned by the market service
 * (`../market/vex-market-service.ts`), started with the app lifecycle in
 * `index.ts`. Routes through `registerHandler` (sender validation + strict
 * empty input + output Zod validation + redacted Result) like every other
 * boundary handler.
 */

import { z } from "zod";
import { CH } from "@shared/ipc/channels.js";
import { ok, type Result } from "@shared/ipc/result.js";
import {
  vexMarketSnapshotResultSchema,
  type VexMarketSnapshot,
} from "@shared/schemas/market.js";
import {
  technicalAnalysisReadInputSchema,
  technicalAnalysisReadOutputSchema,
  type TechnicalAnalysisReadOutput,
} from "@shared/schemas/technical-analysis.js";
import {
  marketHeatmapInputSchema,
  marketHeatmapOutputSchema,
  marketLookupInputSchema,
  marketLookupOutputSchema,
  marketMoversInputSchema,
  marketMoversOutputSchema,
  type MarketHeatmapOutput,
  type MarketLookupOutput,
  type MarketMoversOutput,
} from "@shared/schemas/market-overview.js";
import { getMarketOverviewService } from "../market/market-overview-service.js";
import { getCurrentSnapshot } from "../market/snapshot-cache.js";
import { readTechnicalAnalysis } from "../market/technical-analysis-read.js";
import { registerHandler } from "./register-handler.js";

const empty = z.object({}).strict();

export function registerMarketHandlers(): Array<() => void> {
  return [
    registerHandler({
      channel: CH.market.getVexSnapshot,
      domain: "market",
      inputSchema: empty,
      outputSchema: vexMarketSnapshotResultSchema,
      handle: (): Promise<Result<VexMarketSnapshot | null>> =>
        Promise.resolve(ok(getCurrentSnapshot())),
    }),
    // The technical analysis card (F08). Not execution-gated: it reads public
    // candles and starts no agent turn, tool dispatch or signature.
    registerHandler({
      channel: CH.market.readTechnicalAnalysis,
      domain: "market",
      inputSchema: technicalAnalysisReadInputSchema,
      outputSchema: technicalAnalysisReadOutputSchema,
      handle: async (input, ctx): Promise<Result<TechnicalAnalysisReadOutput>> =>
        ok(await readTechnicalAnalysis(input, ctx.signal)),
    }),
    // The Market overview page. Not execution-gated: keyless public reads
    // that start no agent turn, tool dispatch or signature.
    registerHandler({
      channel: CH.market.readOverviewMovers,
      domain: "market",
      inputSchema: marketMoversInputSchema,
      outputSchema: marketMoversOutputSchema,
      handle: async (input, ctx): Promise<Result<MarketMoversOutput>> =>
        ok(await getMarketOverviewService().readMovers(input, ctx.signal)),
    }),
    registerHandler({
      channel: CH.market.readOverviewHeatmap,
      domain: "market",
      inputSchema: marketHeatmapInputSchema,
      outputSchema: marketHeatmapOutputSchema,
      handle: async (input, ctx): Promise<Result<MarketHeatmapOutput>> =>
        ok(await getMarketOverviewService().readHeatmap(input, ctx.signal)),
    }),
    registerHandler({
      channel: CH.market.lookupOverview,
      domain: "market",
      inputSchema: marketLookupInputSchema,
      outputSchema: marketLookupOutputSchema,
      handle: async (input, ctx): Promise<Result<MarketLookupOutput>> =>
        ok(await getMarketOverviewService().lookup(input, ctx.signal)),
    }),
  ];
}
