/**
 * Heatmap cells and market breadth.
 *
 * The cells are the most traded pairs that pass the mover filters
 * (`rank.ts`): 30 by default, at most 100. Each is sized by its 24 hour quote
 * volume and coloured by its 24 hour change; `weight` is its share of the
 * volume shown, so a drawing needs no second pass.
 *
 * Breadth is counted over the same cells: how many rose, fell or stayed flat
 * (a change under 0.01% either way), and the volume-weighted change, which
 * says where the money moved rather than where the count of pairs did.
 */

import type { TickerRow } from "../../lib/market-overview/ticker.js";
import { filterRows, type MoverFilter } from "./rank.js";

export const DEFAULT_HEATMAP_CELLS = 30;
export const MAX_HEATMAP_CELLS = 100;
/** A move smaller than this, in percent, counts as flat. */
export const FLAT_CHANGE_PCT = 0.01;

export interface HeatmapCell {
  readonly row: TickerRow;
  /** This cell's share of the volume shown, 0 to 1. */
  readonly weight: number;
}

export interface Breadth {
  readonly up: number;
  readonly down: number;
  readonly flat: number;
  /** The change weighted by quote volume; null when there are no cells. */
  readonly volumeWeightedChangePct: number | null;
  readonly totalQuoteVolume24h: number;
}

export interface Heatmap {
  readonly cells: readonly HeatmapCell[];
  readonly breadth: Breadth;
}

export function clampCells(count: number | undefined): number {
  if (count === undefined || !Number.isFinite(count)) return DEFAULT_HEATMAP_CELLS;
  return Math.min(MAX_HEATMAP_CELLS, Math.max(1, Math.floor(count)));
}

export function breadthOf(
  rows: readonly Pick<TickerRow, "changePct24h" | "quoteVolume24h">[],
): Breadth {
  let up = 0;
  let down = 0;
  let flat = 0;
  let volume = 0;
  let weighted = 0;
  for (const r of rows) {
    if (r.changePct24h >= FLAT_CHANGE_PCT) up += 1;
    else if (r.changePct24h <= -FLAT_CHANGE_PCT) down += 1;
    else flat += 1;
    volume += r.quoteVolume24h;
    weighted += r.quoteVolume24h * r.changePct24h;
  }
  return {
    up,
    down,
    flat,
    volumeWeightedChangePct: volume > 0 ? weighted / volume : null,
    totalQuoteVolume24h: volume,
  };
}

export function buildHeatmap(
  rows: readonly TickerRow[],
  options: MoverFilter & { readonly cells?: number } = {},
): Heatmap {
  const top = filterRows(rows, options)
    .sort((a, b) => b.quoteVolume24h - a.quoteVolume24h || a.symbol.localeCompare(b.symbol))
    .slice(0, clampCells(options.cells));
  const breadth = breadthOf(top);
  const total = breadth.totalQuoteVolume24h;
  return {
    cells: top.map((row) => ({ row, weight: total > 0 ? row.quoteVolume24h / total : 0 })),
    breadth,
  };
}
