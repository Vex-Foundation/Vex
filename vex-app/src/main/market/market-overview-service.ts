/**
 * The Market overview page's reads: movers, heatmap and lookup.
 *
 * Main runs the SAME handlers the agent's `market.*` tools run
 * (`src/vex-agent/tools/protocols/market/`), over the same shared keyless
 * reader, so the page and the chat read one 60 second cache and agree on
 * every figure. The renderer sends a view (a venue, the stocks switch, a
 * count, or a lookup query) and never a URL.
 *
 * ONE READ IN FLIGHT PER VIEW. A request for a view that is already being
 * read joins that read instead of starting a second one, so two open cards
 * or a poll that overlaps a click cost one read. A caller that aborts leaves
 * at once with an AbortError; the shared read is aborted only when every
 * caller waiting on it has gone, and a movers or heatmap read that is not
 * aborted still fills the cache for the next one.
 */

import type { ToolResult } from "@vex-agent/tools/types.js";
import { marketHeatmapHandler } from "@vex-agent/tools/protocols/market/handlers/heatmap.js";
import { defaultLookupDeps, marketLookupHandler } from "@vex-agent/tools/protocols/market/handlers/lookup.js";
import { marketTopMoversHandler } from "@vex-agent/tools/protocols/market/handlers/top-movers.js";
import {
  marketHeatmapOutputSchema,
  marketLookupOutputSchema,
  marketMoversOutputSchema,
  type MarketHeatmapInput,
  type MarketHeatmapOutput,
  type MarketLookupInput,
  type MarketLookupOutput,
  type MarketMoversInput,
  type MarketMoversOutput,
} from "@shared/schemas/market-overview.js";
import { AbortError } from "../ipc/cancel-helpers.js";

export interface MarketOverviewDeps {
  readonly movers: (params: Record<string, unknown>) => Promise<ToolResult>;
  readonly heatmap: (params: Record<string, unknown>) => Promise<ToolResult>;
  readonly lookup: (params: Record<string, unknown>, signal: AbortSignal) => Promise<ToolResult>;
}

const DEFAULT_DEPS: MarketOverviewDeps = {
  movers: (params) => marketTopMoversHandler(params),
  heatmap: (params) => marketHeatmapHandler(params),
  lookup: (params, signal) => marketLookupHandler(params, defaultLookupDeps(signal)),
};

interface InFlight {
  readonly promise: Promise<unknown>;
  readonly controller: AbortController;
  waiting: number;
}

export class MarketOverviewService {
  private readonly inFlight = new Map<string, InFlight>();

  constructor(private readonly deps: MarketOverviewDeps = DEFAULT_DEPS) {}

  /** Views being read right now; for tests and diagnostics. */
  get readsInFlight(): number {
    return this.inFlight.size;
  }

  readMovers(input: MarketMoversInput, signal?: AbortSignal): Promise<MarketMoversOutput> {
    const params = { venue: input.venue, includeStocks: input.includeStocks, ...(input.limit === undefined ? {} : { limit: input.limit }) };
    return this.join(`movers:${JSON.stringify(params)}`, signal, async () =>
      marketMoversOutputSchema.parse(dataOf(await this.deps.movers(params))),
    );
  }

  readHeatmap(input: MarketHeatmapInput, signal?: AbortSignal): Promise<MarketHeatmapOutput> {
    const params = { venue: input.venue, includeStocks: input.includeStocks, ...(input.limit === undefined ? {} : { limit: input.limit }) };
    return this.join(`heatmap:${JSON.stringify(params)}`, signal, async () =>
      marketHeatmapOutputSchema.parse(dataOf(await this.deps.heatmap(params))),
    );
  }

  lookup(input: MarketLookupInput, signal?: AbortSignal): Promise<MarketLookupOutput> {
    const query = input.query.trim();
    return this.join(`lookup:${query}`, signal, async (shared) =>
      marketLookupOutputSchema.parse(dataOf(await this.deps.lookup({ query }, shared))),
    );
  }

  private join<T>(key: string, signal: AbortSignal | undefined, run: (shared: AbortSignal) => Promise<T>): Promise<T> {
    if (signal?.aborted === true) return Promise.reject(new AbortError());
    let entry = this.inFlight.get(key);
    if (entry === undefined) {
      const controller = new AbortController();
      const promise = run(controller.signal).finally(() => {
        if (this.inFlight.get(key) === created) this.inFlight.delete(key);
      });
      // A read every caller left is still settled here, so it never surfaces
      // as an unhandled rejection.
      promise.catch(() => undefined);
      const created: InFlight = { promise, controller, waiting: 0 };
      entry = created;
      this.inFlight.set(key, created);
    }
    const joined = entry;
    joined.waiting += 1;
    const shared = joined.promise as Promise<T>;
    if (signal === undefined) return shared.finally(() => { joined.waiting -= 1; });

    return new Promise<T>((resolve, reject) => {
      let left = false;
      const leave = (): void => {
        if (left) return;
        left = true;
        joined.waiting -= 1;
        signal.removeEventListener("abort", onAbort);
      };
      const onAbort = (): void => {
        leave();
        if (joined.waiting === 0) {
          joined.controller.abort();
          if (this.inFlight.get(key) === joined) this.inFlight.delete(key);
        }
        reject(new AbortError());
      };
      signal.addEventListener("abort", onAbort, { once: true });
      shared.then(
        (value) => {
          leave();
          resolve(value);
        },
        (error: unknown) => {
          leave();
          reject(error);
        },
      );
    });
  }
}

function dataOf(result: ToolResult): unknown {
  if (!result.success) {
    // The channel inputs are the tools' own bounds, so a refusal here is a
    // contract bug, not a user mistake.
    throw new Error(`market overview read refused: ${result.output.slice(0, 200)}`);
  }
  return result.data;
}

let shared: MarketOverviewService | null = null;

/** The one service every window's channels use, so they share in-flight reads. */
export function getMarketOverviewService(): MarketOverviewService {
  shared ??= new MarketOverviewService();
  return shared;
}
