/**
 * The Movers tab's two equal lists: one row template for both, one-height
 * rows with a one-line venue, the change in its own column with its bar,
 * tiny prices with a subscript zero count, and a row that opens the token
 * modal in place of the old Ask Vex key.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MarketMoversOutput } from "@shared/schemas/market-overview.js";
import {
  MoversTab,
  moverBarStep,
  moverRowLabel,
  moverSubLine,
  moverVenueTitle,
} from "../MoversTab.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.join(here, "../../../../styles/global-css/market-heat.css"), "utf8");

const NOW = Date.UTC(2026, 11, 7, 14, 24);

type Venue = MarketMoversOutput["gainers"][number]["venue"];

function row(base: string, change: number, price: number, venue: Venue, others: Venue[]) {
  return {
    base,
    venue,
    symbol: `${base}USDT`,
    kind: "perp" as const,
    quote: "USDT",
    assetClass: "crypto" as const,
    price,
    changePct24h: change,
    quoteVolume24h: 412_800_000,
    otherVenues: others,
    maxPriceGapPct: others.length > 0 ? 0.2 : null,
    observedAt: NOW,
  };
}

const MOVERS: MarketMoversOutput = {
  scope: "merged",
  includeStocks: false,
  minVolume24h: 1_000_000,
  gainers: [
    row("PORTO", 41.48, 0.382, "binance-usdm", ["binance-spot", "okx", "bybit", "hyperliquid", "lighter"]),
    row("MOG", 10, 0.00000004428, "binance-spot", ["okx"]),
  ],
  losers: [row("KITE", -20.74, 0.1123, "bybit", [])],
  venues: [],
  observedAt: NOW,
  window: "24h is each venue's own rolling 24 hour window.",
};

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MoversTab movers={MOVERS} />
    </QueryClientProvider>,
  );
}

function moverRow(base: string): HTMLElement {
  const found = screen.getAllByTestId("overview-mover").find((r) => r.getAttribute("data-base") === base);
  if (found === undefined) throw new Error(`no ${base} row`);
  return found;
}

afterEach(() => {
  cleanup();
});

describe("MoversTab", () => {
  it("gives both lists one row template, head and rows alike", () => {
    renderTab();
    const templates = css.match(/\.vex-mv__row \{[^}]*grid-template-columns:([^;]+);/g) ?? [];
    expect(templates).toHaveLength(1);
    expect(css).toContain("grid-template-columns: 24px 28px minmax(0, 1fr) 72px 88px 64px;");
    // Two equal columns, from a 900 wide page.
    expect(css).toMatch(/@container vex-mk \(width >= 900px\) \{\s*\.vex-mv \{\s*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\);/);
    for (const list of [screen.getByTestId("overview-gainers"), screen.getByTestId("overview-losers")]) {
      expect(list.querySelector(".vex-mv__row--head")?.className).toBe("vex-mv__row vex-mv__row--head");
      for (const r of within(list).getAllByTestId("overview-mover")) expect(r.className).toBe("vex-mv__row");
    }
  });

  it("draws a row as rank, mark, ticker over one venue line, the change, the price and the volume", () => {
    renderTab();
    const porto = moverRow("PORTO");
    expect(porto.tagName).toBe("BUTTON");
    const cells = Array.from(porto.children).map((c) => c.className);
    expect(cells).toEqual([
      "vex-num vex-mv__rank",
      "vex-mv__mark",
      "vex-mv__name",
      "vex-num vex-mv__pct",
      "vex-num vex-mv__r vex-mv__price",
      "vex-num vex-mv__r vex-mv__vol",
    ]);
    expect(porto.textContent).toBe("1PPORTOBinance futures · +5 venues+41.48%$0.3820$412.8M");
    expect(moverRow("KITE").querySelector(".vex-mv__rank")?.textContent).toBe("1");
  });

  it("keeps the venue line to one line, the whole list and the pair in its title", () => {
    renderTab();
    const sub = within(moverRow("PORTO")).getByTestId("overview-mover-sub");
    expect(sub.textContent).toBe("Binance futures · +5 venues");
    expect(sub.getAttribute("title")).toBe(
      "Binance futures PORTOUSDT, perpetual; also Binance spot, OKX, Bybit, Hyperliquid, Lighter",
    );
    expect(css).toMatch(/\.vex-mv__tk,\s*\.vex-mv__sub,[^{]*\{[^}]*white-space: nowrap;[^}]*text-overflow: ellipsis;/);
    expect(moverSubLine({ venue: "bybit", kind: "perp", otherVenues: [] })).toBe("Bybit perp");
    expect(moverSubLine({ venue: "okx", kind: "spot", otherVenues: ["bybit"] })).toBe("OKX spot · +1 venue");
    expect(moverVenueTitle({ venue: "okx", symbol: "ABC-USDT", kind: "spot", otherVenues: [] })).toBe("OKX ABC-USDT, spot");
  });

  it("shows the change in its own column, coloured by direction, with a bar against the largest move", () => {
    renderTab();
    const porto = within(moverRow("PORTO")).getByTestId("overview-mover-change");
    expect(porto.textContent).toBe("+41.48%");
    expect(porto.getAttribute("data-trade")).toBe("up");
    expect(porto.getAttribute("data-bar")).toBe("20");
    const kite = within(moverRow("KITE")).getByTestId("overview-mover-change");
    expect(kite.getAttribute("data-trade")).toBe("down");
    expect(kite.getAttribute("data-bar")).toBe("10");
    expect(within(moverRow("MOG")).getByTestId("overview-mover-change").getAttribute("data-bar")).toBe("5");
    expect(moverBarStep(0, 40)).toBe(0);
    expect(moverBarStep(0.01, 40)).toBe(1);
    expect(moverBarStep(-40, 40)).toBe(20);
    expect(moverBarStep(5, 0)).toBe(0);
    for (let step = 1; step <= 20; step += 1) {
      expect(css).toContain(`.vex-mv__pct[data-bar="${String(step)}"]::after { width: ${String(step * 5)}%; }`);
    }
  });

  it("writes a tiny price with its zero count, the full value in its title", () => {
    renderTab();
    const price = within(moverRow("MOG")).getByTestId("overview-mover-price");
    expect(price.textContent).toBe("$0.0₇4428");
    expect(price.getAttribute("title")).toBe("$0.00000004428");
    expect(within(moverRow("PORTO")).getByTestId("overview-mover-price").hasAttribute("title")).toBe(false);
  });

  it("names each row in one line and draws no Ask Vex key", () => {
    renderTab();
    expect(moverRow("PORTO").getAttribute("aria-label")).toBe("PORTO, up 41.48%, price $0.3820");
    expect(moverRow("KITE").getAttribute("aria-label")).toBe("KITE, down 20.74%, price $0.1123");
    expect(moverRowLabel({ base: "MOG", changePct24h: 10, price: 0.00000004428 })).toBe("MOG, up 10.00%, price $0.00000004428");
    expect(screen.queryAllByTestId("overview-ask-vex")).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Ask Vex/ })).toBeNull();
  });

  it("opens the token modal on a click, with Ask Vex inside it, and gives focus back on close", () => {
    renderTab();
    const kite = moverRow("KITE");
    fireEvent.click(kite);
    const dialog = screen.getByTestId("token-detail");
    expect(dialog.hasAttribute("open")).toBe(true);
    const inside = within(dialog);
    expect(inside.getByTestId("token-detail-ticker").textContent).toBe("KITE");
    expect(inside.getByTestId("token-detail-source").textContent).toBe("Bybit KITEUSDT, perpetual");
    expect(inside.getByRole("button", { name: "Ask Vex" })).toBeTruthy();
    expect(inside.queryByTestId("token-detail-share")).toBeNull();
    fireEvent.click(inside.getByRole("button", { name: "Close", hidden: true }));
    expect(dialog.hasAttribute("open")).toBe(false);
    expect(document.activeElement).toBe(kite);
  });
});
