/**
 * FilteredRows: no filter at ten rows or fewer; past ten a field narrows the
 * rows by every typed word, keeps their order, and says so when none match.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FILTER_THRESHOLD, FilteredRows, rowMatches } from "../FilteredRows.js";

function names(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `Asset ${index + 1}`);
}

function mount(rows: readonly string[]): void {
  render(
    <FilteredRows rows={rows} label="followed assets" textOf={(row) => row} testId="list">
      {(shown) => (
        <ul>
          {shown.map((row) => (
            <li key={row} data-testid="row">
              {row}
            </li>
          ))}
        </ul>
      )}
    </FilteredRows>,
  );
}

afterEach(() => {
  cleanup();
});

describe("FilteredRows", () => {
  it("shows no filter at 10 rows", () => {
    mount(names(FILTER_THRESHOLD));
    expect(FILTER_THRESHOLD).toBe(10);
    expect(screen.queryByTestId("list-filter")).toBeNull();
    expect(screen.getAllByTestId("row")).toHaveLength(10);
  });

  it("draws its filter as the kit field, at the form's 40 high", () => {
    mount(names(FILTER_THRESHOLD + 1));
    const filter = screen.getByTestId("list-filter");
    // The Input primitive's own stroke and caret, with the page's height.
    expect(filter.className).toContain("border-line-input");
    expect(filter.className).toContain("caret-accent-primary");
    expect(filter.className).toContain("h-10");
    expect(filter.getAttribute("type")).toBe("search");
  });

  it("shows a filter at 11 rows and narrows them in order", () => {
    mount([...names(9), "BTC perp on Lighter RHC", "1000PEPE perp on Lighter Core"]);
    const filter = screen.getByTestId("list-filter");
    expect(filter.getAttribute("placeholder")).toBe("Filter 11 followed assets");
    fireEvent.change(filter, { target: { value: "lighter perp" } });
    expect(screen.getAllByTestId("row").map((row) => row.textContent)).toEqual([
      "BTC perp on Lighter RHC",
      "1000PEPE perp on Lighter Core",
    ]);
    fireEvent.change(filter, { target: { value: "  " } });
    expect(screen.getAllByTestId("row")).toHaveLength(11);
  });

  it("says so when nothing matches", () => {
    mount(names(12));
    fireEvent.change(screen.getByTestId("list-filter"), { target: { value: "doge" } });
    expect(screen.queryAllByTestId("row")).toHaveLength(0);
    expect(screen.getByTestId("list-filter-empty").textContent).toBe('No followed assets match "doge".');
  });

  it("matches every word, in any case", () => {
    expect(rowMatches("WETH on Base · uniswap", "weth BASE")).toBe(true);
    expect(rowMatches("WETH on Base · uniswap", "weth solana")).toBe(false);
  });
});
