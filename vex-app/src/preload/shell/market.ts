import { CH, EV } from "../../shared/ipc/channels.js";
import { vexMarketSnapshotSchema } from "../../shared/schemas/market.js";
import {
  marketHeatmapInputSchema,
  marketLookupInputSchema,
  marketMoversInputSchema,
} from "../../shared/schemas/market-overview.js";
import { technicalAnalysisReadInputSchema } from "../../shared/schemas/technical-analysis.js";
import type { MarketBridge } from "../../shared/types/bridge/shell/market.js";
import { abortableInvoke, invokeWithSchema, subscribe } from "../_dispatch.js";

/**
 * vex.market.* — read-only live VEX market snapshot bridge (T1).
 *
 * Business methods only; the renderer never imports the DexScreener or
 * Virtuals clients and never sees a raw channel. Snapshots arrive via
 * `onVexUpdate` (main-pushed, Zod-validated at the preload boundary — an
 * off-contract payload is dropped before the callback runs). Mirrors
 * `shell/updater.ts`.
 */
export const market = {
  getVexSnapshot() {
    return invokeWithSchema(CH.market.getVexSnapshot, {});
  },
  onVexUpdate(cb) {
    return subscribe(EV.market.vex, vexMarketSnapshotSchema, cb);
  },
  readTechnicalAnalysis(input) {
    return invokeWithSchema(CH.market.readTechnicalAnalysis, input, technicalAnalysisReadInputSchema);
  },
  // The Market overview page's reads. ABORTABLE: the page owns its poll, so
  // leaving it or switching view cuts a read in flight, and main stops the
  // read once no view still waits on it. The renderer names a view only.
  readOverviewMovers(input) {
    return abortableInvoke(CH.market.readOverviewMovers, input, marketMoversInputSchema);
  },
  readOverviewHeatmap(input) {
    return abortableInvoke(CH.market.readOverviewHeatmap, input, marketHeatmapInputSchema);
  },
  lookupOverview(input) {
    return abortableInvoke(CH.market.lookupOverview, input, marketLookupInputSchema);
  },
} satisfies MarketBridge;
