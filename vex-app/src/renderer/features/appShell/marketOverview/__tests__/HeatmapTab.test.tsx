/**
 * The heatmap's tiles and the token modal they open.
 *
 * Tiles are buttons named in one line, painted by their scale step (a
 * `data-heat` attribute, never an inline colour). A click opens the token
 * modal; Enter and Space are a native button's own activation (proved in a
 * real browser by the h3-parity heatmap capture). The modal shows the
 * fixture's figures only; its keys call the existing functions (Lookup, the
 * Watchlist's own write, the welcome composer's draft), and nothing is sent.
 * It closes by Close, Esc and a click outside, with focus back on the tile.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import type { MarketHeatmapOutput } from "@shared/schemas/market-overview.js";
import type { EditWatchlistInput, EditWatchlistResult, WatchlistItemDto, WatchlistSnapshotDto } from "@shared/schemas/alerts.js";
import type { Result } from "@shared/ipc/result.js";
import { alertsKeys } from "../../../../lib/api/queryKeys.js";
import { readDraft, resetDraftsForTest, WELCOME_DRAFT_KEY } from "../../../../lib/composer-drafts.js";
import { useUiStore } from "../../../../stores/uiStore.js";
import { HeatmapTab, heatTileLabel, heatTileSentence } from "../HeatmapTab.js";

const NOW = Date.UTC(2026, 11, 7, 14, 24);

type Venue = MarketHeatmapOutput["cells"][number]["venue"];

function cell(base: string, change: number, volume: number, weight: number, venue: Venue = "hyperliquid", others: Venue[] = []) {
  return {
    base,
    venue,
    symbol: venue === "lighter" ? base : `${base}USDT`,
    kind: "perp" as const,
    quote: "USDT",
    assetClass: "crypto" as const,
    price: base === "MOG" ? 0.00000004428 : 60.5,
    changePct24h: change,
    quoteVolume24h: volume,
    otherVenues: others,
    maxPriceGapPct: others.length > 0 ? 0.02 : null,
    observedAt: NOW,
    weight,
  };
}

const HEATMAP: MarketHeatmapOutput = {
  scope: "merged",
  includeStocks: false,
  minVolume24h: 1_000_000,
  cells: [
    cell("BTC", 1.04, 480_000_000, 0.48, "binance-usdm", ["bybit", "okx", "lighter"]),
    cell("HYPE", -6.27, 200_000_000, 0.2),
    cell("SOL", -0.07, 100_000_000, 0.1, "lighter"),
    cell("MOG", 27, 20_000_000, 0.02, "binance-spot", ["okx"]),
  ],
  breadth: { up: 2, down: 1, flat: 1, volumeWeightedChangePct: 0.12, totalQuoteVolume24h: 1_000_000_000 },
  venues: [{ venue: "hyperliquid", status: "ok", observedAt: NOW }],
  observedAt: NOW,
  window: "24 hour figures as each venue defines them.",
};

const [BTC_CELL, HYPE_CELL] = HEATMAP.cells;
if (BTC_CELL === undefined || HYPE_CELL === undefined) throw new Error("the heatmap fixture has its cells");

let editWatchlist: ReturnType<typeof vi.fn<(input: EditWatchlistInput) => Promise<Result<EditWatchlistResult>>>>;
let getWatchlist: ReturnType<typeof vi.fn<() => Promise<Result<WatchlistSnapshotDto>>>>;

function item(label: string): WatchlistItemDto {
  return {
    assetKey: "lighter:core:1",
    assetKind: "lighter_perp",
    chain: "core",
    address: "1",
    label,
    quoteAsset: "USDC",
    bundleSize: null,
    createdAt: new Date(NOW).toISOString(),
    quote: null,
    priceStatus: "unavailable",
  };
}

function watched(label: string): WatchlistSnapshotDto {
  return {
    items: [item(label)],
    activeAlerts: [],
    firedAlerts: [],
    limits: { watchlist: 30, activeAlerts: 20 },
    pricedAt: new Date(NOW).toISOString(),
  };
}

function renderTab(ui: ReactElement, cache?: WatchlistSnapshotDto) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (cache !== undefined) client.setQueryData(alertsKeys.watchlist(), { ok: true, data: cache });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function tile(base: string): HTMLElement {
  const found = screen.getAllByTestId("overview-heat-tile").find((t) => t.getAttribute("data-base") === base);
  if (found === undefined) throw new Error(`no ${base} tile`);
  return found;
}

function modal(): HTMLElement {
  return screen.getByTestId("token-detail");
}

beforeEach(() => {
  editWatchlist = vi.fn<(input: EditWatchlistInput) => Promise<Result<EditWatchlistResult>>>();
  getWatchlist = vi.fn<() => Promise<Result<WatchlistSnapshotDto>>>();
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: { alerts: { editWatchlist, getWatchlist } },
  });
  resetDraftsForTest();
  useUiStore.setState({ shellRoute: { kind: "marketOverview", origin: null }, activeSessionId: "chat-1" });
});

afterEach(() => {
  cleanup();
});

describe("HeatmapTab tiles", () => {
  it("are buttons named in one line, painted by their step, never by an inline colour", () => {
    renderTab(<HeatmapTab heatmap={HEATMAP} />);
    const tiles = screen.getAllByTestId("overview-heat-tile");
    expect(tiles).toHaveLength(4);
    for (const t of tiles) {
      expect(t.tagName).toBe("BUTTON");
      expect(t.getAttribute("type")).toBe("button");
      expect(t.hasAttribute("style")).toBe(false);
      expect(t.hasAttribute("title")).toBe(false);
    }
    expect(tile("BTC").getAttribute("aria-label")).toBe("BTC, up 1.04%, 48.0% of volume");
    expect(tile("HYPE").getAttribute("aria-label")).toBe("HYPE, down 6.27%, 20.0% of volume");
    expect(tile("SOL").getAttribute("aria-label")).toBe("SOL, flat -0.07%, 10.0% of volume");
    expect(heatTileLabel(BTC_CELL)).toBe("BTC, up 1.04%, 48.0% of volume");
    expect(tile("BTC").getAttribute("data-heat")).toBe("up-3");
    expect(tile("BTC").getAttribute("data-ink")).toBe("dark");
    expect(tile("HYPE").getAttribute("data-heat")).toBe("down-6");
    expect(tile("SOL").getAttribute("data-heat")).toBe("flat");
    expect(tile("SOL").getAttribute("data-ink")).toBe("light");
    expect(tile("MOG").getAttribute("data-heat")).toBe("up-6");
  });

  it("sizes a tile through one custom property, the share, and no colour", () => {
    renderTab(<HeatmapTab heatmap={HEATMAP} />);
    const holder = tile("BTC").parentElement;
    expect(holder?.tagName).toBe("LI");
    expect(holder?.getAttribute("data-size")).toBe("l");
    expect(holder?.getAttribute("style")).toBe("--vex-heat-share: 0.48;");
    expect(tile("MOG").parentElement?.getAttribute("data-size")).toBe("s");
  });

  it("draws the ticker, the change and the share as decoration for the name", () => {
    renderTab(<HeatmapTab heatmap={HEATMAP} />);
    const btc = tile("BTC");
    const drawn = Array.from(btc.querySelectorAll("span")).map((s) => [s.className, s.textContent, s.getAttribute("aria-hidden")]);
    expect(drawn).toEqual([
      ["vex-mk__tk", "BTC", "true"],
      ["vex-num vex-mk__pct", "+1.04%", "true"],
      ["vex-num vex-mk__share", "48.0%", "true"],
    ]);
    expect(heatTileSentence(HYPE_CELL)).toContain("20.0% of the volume shown");
  });

  it("shows the legend: thirteen steps between -5% and +5%", () => {
    renderTab(<HeatmapTab heatmap={HEATMAP} />);
    const legend = screen.getByTestId("overview-heat-legend");
    expect(legend.getAttribute("role")).toBe("img");
    expect(legend.getAttribute("aria-label")).toContain("Steps at 0.5, 1, 2, 3 and 5%");
    const steps = Array.from(legend.querySelectorAll(".vex-mk__legend-step")).map((s) => s.getAttribute("data-heat"));
    expect(steps).toEqual(["down-6", "down-5", "down-4", "down-3", "down-2", "down-1", "flat", "up-1", "up-2", "up-3", "up-4", "up-5", "up-6"]);
    expect(legend.querySelector(".vex-mk__legend-ticks")?.textContent).toBe("-5%0+5%");
  });

  it("moves between tiles with the arrow keys, Home and End", () => {
    renderTab(<HeatmapTab heatmap={HEATMAP} />);
    tile("BTC").focus();
    fireEvent.keyDown(tile("BTC"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(tile("HYPE"));
    fireEvent.keyDown(tile("HYPE"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(tile("SOL"));
    fireEvent.keyDown(tile("SOL"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(tile("HYPE"));
    fireEvent.keyDown(tile("HYPE"), { key: "End" });
    expect(document.activeElement).toBe(tile("MOG"));
    fireEvent.keyDown(tile("MOG"), { key: "Home" });
    expect(document.activeElement).toBe(tile("BTC"));
  });
});

describe("the token modal", () => {
  it("opens on a click and shows the fixture's figures, and only them", () => {
    renderTab(<HeatmapTab heatmap={HEATMAP} onOpenLookup={vi.fn()} />);
    expect(modal().hasAttribute("open")).toBe(false);
    fireEvent.click(tile("BTC"));
    const dialog = modal();
    expect(dialog.hasAttribute("open")).toBe(true);
    const inside = within(dialog);
    expect(inside.getByTestId("token-detail-ticker").textContent).toBe("BTC");
    expect(inside.getByTestId("token-detail-source").textContent).toBe("Binance futures BTCUSDT, perpetual");
    expect(inside.getByTestId("token-detail-price").textContent).toBe("Last price$60.50");
    const chip = inside.getByTestId("token-detail-change").querySelector(".vex-tk__chip");
    expect(chip?.textContent).toBe("+1.04%");
    expect(chip?.getAttribute("data-heat")).toBe("up-3");
    expect(inside.getByTestId("token-detail-volume").textContent).toBe("24h volume$480.0M");
    expect(inside.getByTestId("token-detail-share").textContent).toBe("Share of most traded48.0%");
    const venues = Array.from(inside.getByTestId("token-detail-venues").querySelectorAll("li")).map((li) => li.textContent);
    expect(venues).toEqual(["Binance futures$60.50, deepest", "Bybit", "OKX", "Lighter"]);
    expect(inside.getByTestId("token-detail-venues").textContent).toContain("The furthest venue's price is 0.02% from the deepest's.");
    // No high or low: the heatmap's data has none.
    expect(inside.queryByTestId("token-detail-high")).toBeNull();
    expect(inside.queryByTestId("token-detail-low")).toBeNull();
    expect(inside.getByTestId("token-detail-updated").textContent).toMatch(/^Updated \d{2}:\d{2}$/);
    // No money keys.
    expect(inside.queryByRole("button", { name: /buy|sell|swap|trade/i })).toBeNull();
    expect(getWatchlist).not.toHaveBeenCalled();
  });

  it("writes a tiny price with its zero count, the full value beside it", () => {
    renderTab(<HeatmapTab heatmap={HEATMAP} />);
    fireEvent.click(tile("MOG"));
    const price = within(modal()).getByTestId("token-detail-price").querySelector("[title]");
    expect(price?.getAttribute("title")).toBe("$0.00000004428");
    expect(price?.textContent).toBe("$0.0₇4428$0.00000004428");
  });

  it("Open in Lookup closes the modal and asks for the Lookup tab on the coin", () => {
    const onOpenLookup = vi.fn<(query: string) => void>();
    renderTab(<HeatmapTab heatmap={HEATMAP} onOpenLookup={onOpenLookup} />);
    fireEvent.click(tile("HYPE"));
    fireEvent.click(within(modal()).getByRole("button", { name: "Open in Lookup" }));
    expect(onOpenLookup).toHaveBeenCalledWith("HYPE");
    expect(modal().hasAttribute("open")).toBe(false);
  });

  it("Add to watchlist follows the coin's Lighter Core market through the Watchlist's own write", async () => {
    editWatchlist.mockResolvedValue({
      ok: true,
      data: { ok: true, action: "add", item: item("BTC"), created: true },
    });
    renderTab(<HeatmapTab heatmap={HEATMAP} />);
    fireEvent.click(tile("BTC"));
    await act(async () => {
      fireEvent.click(within(modal()).getByRole("button", { name: "Add to watchlist" }));
    });
    expect(editWatchlist).toHaveBeenCalledWith({ action: "add", venue: "lighter", environment: "core", market: "BTC" });
    expect(within(modal()).getByTestId("token-detail-watch").textContent).toBe("In watchlist");
    expect(within(modal()).getByRole("button", { name: "Remove" })).toBeTruthy();
    expect(getWatchlist).not.toHaveBeenCalled();
  });

  it("says In watchlist, with Remove, when the cached watchlist already follows it", async () => {
    editWatchlist.mockResolvedValue({ ok: true, data: { ok: true, action: "remove", assetKey: "lighter:core:1" } });
    renderTab(<HeatmapTab heatmap={HEATMAP} />, watched("SOL"));
    fireEvent.click(tile("SOL"));
    const key = within(modal()).getByTestId("token-detail-watch");
    expect(key.textContent).toBe("In watchlist");
    expect(key.hasAttribute("disabled")).toBe(true);
    await act(async () => {
      fireEvent.click(within(modal()).getByRole("button", { name: "Remove" }));
    });
    expect(editWatchlist).toHaveBeenCalledWith({ action: "remove", assetKey: "lighter:core:1" });
    expect(within(modal()).getByTestId("token-detail-watch").textContent).toBe("Add to watchlist");
  });

  it("holds the watchlist key and says why for a coin Lighter does not list", () => {
    renderTab(<HeatmapTab heatmap={HEATMAP} />);
    fireEvent.click(tile("MOG"));
    expect(within(modal()).getByTestId("token-detail-watch").hasAttribute("disabled")).toBe(true);
    expect(within(modal()).getByTestId("token-detail-watch-why").textContent).toContain("MOG is not on Lighter here");
  });

  it("Ask Vex writes the question into a new chat's composer and sends nothing", () => {
    const openCreateSession = vi.fn();
    useUiStore.setState({ openCreateSession });
    renderTab(<HeatmapTab heatmap={HEATMAP} />);
    fireEvent.click(tile("HYPE"));
    fireEvent.click(within(modal()).getByRole("button", { name: "Ask Vex" }));
    expect(readDraft(WELCOME_DRAFT_KEY)).toBe("Tell me about HYPE today");
    const ui = useUiStore.getState();
    expect(ui.activeSessionId).toBeNull();
    expect(ui.shellRoute).toEqual({ kind: "none" });
    // Not the create hand-off, which would send the turn on create.
    expect(openCreateSession).not.toHaveBeenCalled();
    expect(ui.createSessionInitialTurn).toBeNull();
  });

  it("closes by Close, by Esc and by a click outside, each time with focus back on the tile", () => {
    renderTab(<HeatmapTab heatmap={HEATMAP} />);
    const ways: ReadonlyArray<readonly [string, (dialog: HTMLElement) => void]> = [
      ["Close", (dialog) => fireEvent.click(within(dialog).getByRole("button", { name: "Close", hidden: true }))],
      ["Esc", (dialog) => fireEvent(dialog, new Event("cancel", { cancelable: true }))],
      ["outside", (dialog) => fireEvent.click(dialog)],
    ];
    for (const [way, closeIt] of ways) {
      fireEvent.click(tile("HYPE"));
      expect(modal().hasAttribute("open"), way).toBe(true);
      expect(document.activeElement).not.toBe(tile("HYPE"));
      closeIt(modal());
      expect(modal().hasAttribute("open"), way).toBe(false);
      expect(document.activeElement, way).toBe(tile("HYPE"));
    }
  });
});
