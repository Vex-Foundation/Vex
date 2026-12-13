/**
 * The Market overview page over a fake `window.vex.market`: the movers of
 * the merged view, a venue filter that reads that venue alone, a notice for
 * each venue that did not answer, the time of the read, and no read after
 * the page closes. The handlers and the poll have their own suites.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readDraft, resetDraftsForTest, WELCOME_DRAFT_KEY } from "../../../lib/composer-drafts.js";
import type { Result } from "@shared/ipc/result.js";
import type {
  MarketHeatmapInput,
  MarketHeatmapOutput,
  MarketLookupInput,
  MarketLookupOutput,
  MarketMoversInput,
  MarketMoversOutput,
} from "@shared/schemas/market-overview.js";
import type { AbortableInvocation } from "@shared/types/bridge/common.js";
import type { MarketBridge } from "@shared/types/bridge/shell/market.js";
import { useUiStore } from "../../../stores/uiStore.js";
import { MarketOverviewScreen } from "../screens/MarketOverviewScreen.js";

const NOW = Date.UTC(2026, 11, 7, 14, 24);

function mover(base: string, venue: MarketMoversOutput["gainers"][number]["venue"], change: number, other: MarketMoversOutput["gainers"][number]["venue"][] = []) {
  return {
    base,
    venue,
    symbol: venue === "hyperliquid" ? base : `${base}USDT`,
    kind: venue === "hyperliquid" ? ("perp" as const) : ("spot" as const),
    quote: venue === "hyperliquid" ? "USD" : "USDT",
    assetClass: "crypto" as const,
    price: 60.5,
    changePct24h: change,
    quoteVolume24h: 45_300_000,
    otherVenues: other,
    maxPriceGapPct: other.length === 0 ? null : 0.05,
    observedAt: NOW,
  };
}

function answer(input: MarketMoversInput): MarketMoversOutput {
  const merged = input.venue === "merged";
  return {
    scope: input.venue,
    includeStocks: input.includeStocks,
    minVolume24h: 1_000_000,
    gainers: merged ? [mover("SOL", "hyperliquid", 4.2, ["lighter"])] : [mover("ZETA", "hyperliquid", 36.3)],
    losers: [mover("STRK", "hyperliquid", -17.65)],
    venues: merged
      ? [
          { venue: "bybit", status: "unavailable", reason: "geo_blocked", detail: "HTTP 403", observedAt: NOW },
          { venue: "okx", status: "unavailable", reason: "rate_limited", detail: "HTTP 429", retryAfterSeconds: 30, observedAt: NOW },
          { venue: "hyperliquid", status: "ok", observedAt: NOW },
        ]
      : [{ venue: "hyperliquid", status: "ok", observedAt: NOW }],
    observedAt: NOW,
    window: "24 hour figures as each venue defines them.",
  };
}

function heatmapAnswer(input: MarketHeatmapInput): MarketHeatmapOutput {
  const cell = (base: string, change: number, volume: number, weight: number) => ({
    ...mover(base, "hyperliquid", change),
    quoteVolume24h: volume,
    weight,
  });
  return {
    scope: input.venue,
    includeStocks: input.includeStocks,
    minVolume24h: 1_000_000,
    cells: [cell("BTC", 0.6, 800_000_000, 0.8), cell("HYPE", -6.27, 200_000_000, 0.2)],
    breadth: { up: 1, down: 1, flat: 0, volumeWeightedChangePct: -0.774, totalQuoteVolume24h: 1_000_000_000 },
    venues: [
      { venue: "okx", status: "unavailable", reason: "network", detail: "the venue could not be reached", observedAt: NOW },
      { venue: "hyperliquid", status: "ok", observedAt: NOW },
    ],
    observedAt: NOW,
    window: "24 hour figures as each venue defines them.",
  };
}

const PEPE_ETH = "0x6982508145454Ce325dDbE47a25d4ec3d2311933";

function lookupAnswer(input: MarketLookupInput): MarketLookupOutput {
  const kpepe = {
    type: "exchange" as const,
    venue: "hyperliquid" as const,
    kind: "perp" as const,
    symbol: "kPEPE",
    base: "PEPE",
    quote: "USD",
    assetClass: "crypto" as const,
    price: 0.000003612,
    changePct24h: 1.46,
    volume24hUsd: 16_444_220,
    observedAt: NOW,
  };
  return {
    query: input.query,
    queryKind: "text",
    symbol: "PEPE",
    exchangeMatch: "symbol",
    markets: [
      kpepe,
      {
        type: "pool",
        chainId: "ethereum",
        dexId: "uniswap",
        pairAddress: "0xA43fe16908251ee70EF74718545e4FE6C5cCEc9f",
        tokenAddress: PEPE_ETH,
        symbol: "PEPE",
        name: "Pepe",
        quoteSymbol: "WETH",
        priceUsd: 0.0000036,
        liquidityUsd: 21_833_302,
        volume24hUsd: 5_000_000,
      },
    ],
    omittedMarkets: 0,
    primary: { market: kpepe, reason: "the most 24 hour volume of the exchange markets found (hyperliquid kPEPE)" },
    sameSymbolTokens: [{ chainId: "base", tokenAddress: "0x1111111111111111111111111111111111111111", name: "Pepe on Base", liquidityUsd: 400_000 }],
    venues: [
      { venue: "bybit", status: "unavailable", reason: "network" },
      { venue: "hyperliquid", status: "ok" },
    ],
    pools: { status: "ok", providerCapped: true, belowLiquidityFloor: 4 },
  };
}

const lookupCalls: MarketLookupInput[] = [];
const heatmapCalls: MarketHeatmapInput[] = [];
const calls: MarketMoversInput[] = [];
const cancels: number[] = [];

beforeEach(() => {
  calls.length = 0;
  heatmapCalls.length = 0;
  lookupCalls.length = 0;
  cancels.length = 0;
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: {
      market: {
        readOverviewMovers: (input: MarketMoversInput): AbortableInvocation<MarketMoversOutput> => {
          calls.push(input);
          const index = calls.length;
          const result: Result<MarketMoversOutput> = { ok: true, data: answer(input) };
          return { promise: Promise.resolve(result), cancel: () => cancels.push(index) };
        },
        readOverviewHeatmap: (input: MarketHeatmapInput): AbortableInvocation<MarketHeatmapOutput> => {
          heatmapCalls.push(input);
          const result: Result<MarketHeatmapOutput> = { ok: true, data: heatmapAnswer(input) };
          return { promise: Promise.resolve(result), cancel: () => undefined };
        },
        lookupOverview: (input: MarketLookupInput): AbortableInvocation<MarketLookupOutput> => {
          lookupCalls.push(input);
          const result: Result<MarketLookupOutput> = { ok: true, data: lookupAnswer(input) };
          return { promise: Promise.resolve(result), cancel: () => undefined };
        },
      },
    },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function renderPage() {
  const onClose = vi.fn();
  // The token modal reads the cached watchlist, so the page stands in the app's query client.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <MarketOverviewScreen origin={null} onClose={onClose} />
    </QueryClientProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return { ...view, onClose };
}

describe("MarketOverviewScreen", () => {
  it("is named Overview, the word its nav row and crumb use", async () => {
    await renderPage();
    expect(screen.getByRole("region", { name: "Overview" })).toBeTruthy();
    expect(screen.queryByText("Market overview")).toBeNull();
  });

  it("shows the merged movers with the venue each figure comes from", async () => {
    await renderPage();
    expect(calls).toEqual([{ venue: "merged", includeStocks: false }]);
    const gainers = screen.getByTestId("overview-gainers");
    const sol = within(gainers).getByText("SOL").closest("[data-testid='overview-mover']");
    expect(sol).not.toBeNull();
    const sub = sol?.querySelector("[data-testid='overview-mover-sub']");
    expect(sub?.textContent).toBe("Hyperliquid perp · +1 venue");
    expect(sub?.getAttribute("title")).toBe("Hyperliquid SOL, perpetual; also Lighter");
    expect(sol?.textContent).toContain("+4.20%");
    expect(sol?.textContent).toContain("$45.3M");
    expect(within(screen.getByTestId("overview-losers")).getByText("-17.65%")).toBeTruthy();
  });

  it("gives each venue that did not answer its own notice", async () => {
    await renderPage();
    const notices = screen.getAllByTestId("overview-venue-notice");
    expect(notices.map((n) => n.getAttribute("data-venue"))).toEqual(["bybit", "okx"]);
    expect(notices[0]?.textContent).toBe("Bybit refuses requests from this location, so it is not in this list.");
    expect(notices[1]?.textContent).toContain("about 30 seconds");
  });

  it("stamps the time of the read", async () => {
    await renderPage();
    const stamp = document.querySelector("[data-vex-area='page-updated'] time");
    expect(stamp?.getAttribute("dateTime")).toBe(new Date(NOW).toISOString());
  });

  it("offers the venues in the kit menu, merged first", async () => {
    await renderPage();
    const trigger = screen.getByRole("combobox", { name: "Venue" });
    expect(trigger.textContent).toBe("All venues, merged");
    fireEvent.click(trigger);
    const options = screen.getAllByRole("option").map((option) => option.textContent);
    expect(options[0]).toBe("All venues, merged");
    expect(options).toContain("Hyperliquid");
    expect(document.querySelector("select")).toBeNull();
  });

  it("reads one venue alone when the filter names it", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("combobox", { name: "Venue" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("option", { name: "Hyperliquid" }));
      await Promise.resolve();
    });
    expect(calls.at(-1)).toEqual({ venue: "hyperliquid", includeStocks: false });
    expect(screen.queryByTestId("overview-venue-notices")).toBeNull();
    expect(within(screen.getByTestId("overview-gainers")).getByText("ZETA")).toBeTruthy();
  });

  it("reads nothing more once the page has closed", async () => {
    vi.useFakeTimers();
    const view = await renderPage();
    const before = calls.length;
    view.unmount();
    await act(async () => {
      vi.advanceTimersByTime(5 * 60_000);
    });
    expect(calls.length).toBe(before);
  });

  it("draws the heatmap's tiles by volume share, with the breadth, only once its tab is chosen", async () => {
    await renderPage();
    expect(heatmapCalls).toEqual([]);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Heatmap" }));
      await Promise.resolve();
    });
    expect(heatmapCalls).toEqual([{ venue: "merged", includeStocks: false }]);
    expect(screen.queryByTestId("overview-movers")).toBeNull();
    const tiles = screen.getAllByTestId("overview-heat-tile");
    expect(tiles.map((t) => t.getAttribute("data-base"))).toEqual(["BTC", "HYPE"]);
    expect(tiles[0]?.parentElement?.style.getPropertyValue("--vex-heat-share")).toBe("0.8");
    expect(tiles[1]?.getAttribute("data-heat")).toBe("down-6");
    expect(screen.getByTestId("overview-breadth").textContent).toBe("1 up, 1 down, 0 flat · volume-weighted -0.77% · $1.0B traded");
    expect(screen.getAllByTestId("overview-venue-notice").map((n) => n.getAttribute("data-venue"))).toEqual(["okx"]);
  });

  it("looks a coin up only when asked, with its primary market, other same-symbol tokens and a missing venue", async () => {
    await renderPage();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Lookup" }));
      await Promise.resolve();
    });
    expect(lookupCalls).toEqual([]);
    expect(screen.getByTestId("overview-lookup-hint")).toBeTruthy();
    expect(screen.queryByTestId("overview-venue-filter")).toBeNull();

    await act(async () => {
      fireEvent.change(screen.getByLabelText("Coin to look up"), { target: { value: " pepe " } });
      fireEvent.submit(screen.getByTestId("overview-lookup-form"));
      await Promise.resolve();
    });
    expect(lookupCalls).toEqual([{ query: "pepe" }]);
    expect(screen.getByTestId("overview-lookup-primary").textContent).toBe(
      "Primary: Hyperliquid kPEPE, the most 24 hour volume of the exchange markets found (hyperliquid kPEPE).",
    );
    const markets = screen.getAllByTestId("overview-lookup-market");
    expect(markets.map((m) => m.getAttribute("data-type"))).toEqual(["exchange", "pool"]);
    expect(markets[1]?.textContent).toContain("uniswap on ethereum, PEPE/WETH");
    expect(markets[1]?.textContent).toContain("$21.8M liquidity");
    expect(screen.getByTestId("overview-lookup-same-symbol").textContent).toContain("Pepe on Base on base");
    expect(screen.getAllByTestId("overview-venue-notice").map((n) => n.getAttribute("data-venue"))).toEqual(["bybit"]);
  });

  it("leaves stock contracts out until Stocks is on, then says whether the US market is open", async () => {
    await renderPage();
    expect(calls).toEqual([{ venue: "merged", includeStocks: false }]);
    expect(screen.queryByTestId("overview-us-market")).toBeNull();
    const stocks = screen.getByRole("switch", { name: "Stocks" });
    expect(stocks.getAttribute("aria-checked")).toBe("false");
    expect(stocks.className).toContain("vex-switch");
    await act(async () => {
      fireEvent.click(stocks);
      await Promise.resolve();
    });
    expect(stocks.getAttribute("aria-checked")).toBe("true");
    expect(calls.at(-1)).toEqual({ venue: "merged", includeStocks: true });
    // NOW is Monday 09:24 in New York: six minutes before the open.
    expect(screen.getByTestId("overview-us-market").textContent).toContain("US market closed (regular hours)");
  });

  it("opens the token modal from a mover row; its Ask Vex writes the question and sends nothing", async () => {
    useUiStore.getState().closeCreateSession();
    resetDraftsForTest();
    await renderPage();
    // No Ask Vex key on the rows any more: it lives in the modal.
    expect(within(screen.getByTestId("overview-movers")).queryAllByTestId("overview-ask-vex")).toEqual([]);
    const sol = within(screen.getByTestId("overview-gainers")).getByRole("button", { name: /^SOL, up 4.20%, price / });
    fireEvent.click(sol);
    const dialog = screen.getByTestId("token-detail");
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(within(dialog).getByTestId("token-detail-ticker").textContent).toBe("SOL");
    fireEvent.click(within(dialog).getByRole("button", { name: "Ask Vex" }));
    const state = useUiStore.getState();
    expect(readDraft(WELCOME_DRAFT_KEY)).toBe("Tell me about SOL today");
    expect(state.createSessionOpen).toBe(false);
    expect(state.createSessionInitialTurn).toBeNull();
  });

  it("opens Lookup on a mover's coin from its modal", async () => {
    await renderPage();
    fireEvent.click(within(screen.getByTestId("overview-gainers")).getByRole("button", { name: /^SOL, / }));
    await act(async () => {
      fireEvent.click(within(screen.getByTestId("token-detail")).getByRole("button", { name: "Open in Lookup" }));
      await Promise.resolve();
    });
    expect(screen.getByTestId("overview-lookup-form")).toBeTruthy();
    expect(screen.getByLabelText("Coin to look up")).toBe(screen.getByDisplayValue("SOL"));
  });

  it("drafts a question about one of a coin's markets from the lookup", async () => {
    useUiStore.getState().closeCreateSession();
    await renderPage();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Lookup" }));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Coin to look up"), { target: { value: "PEPE" } });
      fireEvent.submit(screen.getByTestId("overview-lookup-form"));
      await Promise.resolve();
    });
    const keys = screen.getAllByTestId("overview-ask-vex");
    fireEvent.click(keys[1] as HTMLElement);
    expect(useUiStore.getState().createSessionInitialTurn?.message).toBe(
      "Tell me about PEPE on uniswap on ethereum (pool 0xA43fe16908251ee70EF74718545e4FE6C5cCEc9f): how deep is it, and is it the best place to trade PEPE?",
    );
    useUiStore.getState().closeCreateSession();
  });
});

describe("MarketOverviewScreen - a failed refresh", () => {
  const REFUSED: Result<MarketMoversOutput> = {
    ok: false,
    error: {
      code: "internal.unexpected",
      domain: "market",
      message: "No venue answered.",
      retryable: true,
      userActionable: false,
      redacted: true,
      correlationId: "11111111-1111-4111-8111-111111111111",
    },
  };

  /** The fake market's movers read, writable so the test can swap it. */
  interface MoversRead {
    readOverviewMovers: MarketBridge["readOverviewMovers"];
  }

  function failNextMovers(times: number): void {
    const market: MoversRead = window.vex.market;
    const good = market.readOverviewMovers;
    let left = times;
    market.readOverviewMovers = (input: MarketMoversInput): AbortableInvocation<MarketMoversOutput> => {
      if (left <= 0) return good(input);
      left -= 1;
      calls.push(input);
      return { promise: Promise.resolve(REFUSED), cancel: () => undefined };
    };
  }

  it("keeps the movers on screen with one Retry line, and Retry reads again", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await renderPage();
    expect(within(screen.getByTestId("overview-gainers")).getByText("SOL")).toBeTruthy();
    failNextMovers(1);
    await act(async () => {
      vi.advanceTimersByTime(60_000);
      await Promise.resolve();
    });
    expect(screen.getByRole("alert").textContent).toBe("Couldn't refresh the market.");
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
    expect(within(screen.getByTestId("overview-gainers")).getByText("SOL")).toBeTruthy();
    const stamp = document.querySelector("[data-vex-area='page-updated'] time");
    expect(stamp?.getAttribute("dateTime")).toBe(new Date(NOW).toISOString());

    const before = calls.length;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(calls.length).toBe(before + 1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the failure in place of the rows only when nothing has loaded", async () => {
    failNextMovers(1);
    await renderPage();
    expect(screen.queryByTestId("overview-gainers")).toBeNull();
    const block = screen.getByRole("alert");
    expect(block.textContent).toContain("Couldn't read the exchanges.");
    expect(block.textContent).toContain("No venue answered.");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(within(screen.getByTestId("overview-gainers")).getByText("SOL")).toBeTruthy();
  });
});

