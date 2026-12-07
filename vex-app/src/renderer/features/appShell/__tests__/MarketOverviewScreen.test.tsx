/**
 * The Market overview page over a fake `window.vex.market`: the movers of
 * the merged view, a venue filter that reads that venue alone, a notice for
 * each venue that did not answer, the time of the read, and no read after
 * the page closes. The handlers and the poll have their own suites.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Result } from "@shared/ipc/result.js";
import type { MarketMoversInput, MarketMoversOutput } from "@shared/schemas/market-overview.js";
import type { AbortableInvocation } from "@shared/types/bridge/common.js";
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

const calls: MarketMoversInput[] = [];
const cancels: number[] = [];

beforeEach(() => {
  calls.length = 0;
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
  const view = render(<MarketOverviewScreen origin={null} onClose={onClose} />);
  await act(async () => {
    await Promise.resolve();
  });
  return { ...view, onClose };
}

describe("MarketOverviewScreen", () => {
  it("shows the merged movers with the venue each figure comes from", async () => {
    await renderPage();
    expect(calls).toEqual([{ venue: "merged", includeStocks: false }]);
    const gainers = screen.getByTestId("overview-gainers");
    const sol = within(gainers).getByText("SOL").closest("[data-testid='overview-mover']");
    expect(sol).not.toBeNull();
    expect(sol?.textContent).toContain("Hyperliquid SOL");
    expect(sol?.textContent).toContain("also Lighter");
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

  it("reads one venue alone when the filter names it", async () => {
    await renderPage();
    await act(async () => {
      fireEvent.change(screen.getByTestId("overview-venue-filter"), { target: { value: "hyperliquid" } });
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
});
