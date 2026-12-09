import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StocksFilter, usMarketOpen, usMarketWords } from "../StocksFilter.js";

afterEach(() => {
  cleanup();
});

describe("usMarketOpen", () => {
  it.each([
    ["Monday 10:00 New York (winter)", Date.UTC(2026, 11, 7, 15, 0), true],
    ["Monday 09:29 New York", Date.UTC(2026, 11, 7, 14, 29), false],
    ["Monday 09:30 New York", Date.UTC(2026, 11, 7, 14, 30), true],
    ["Monday 15:59 New York", Date.UTC(2026, 11, 7, 20, 59), true],
    ["Monday 16:00 New York", Date.UTC(2026, 11, 7, 21, 0), false],
    ["Saturday noon New York", Date.UTC(2026, 11, 12, 17, 0), false],
    ["Wednesday 09:30 New York (summer)", Date.UTC(2026, 6, 15, 13, 30), true],
  ])("%s", (_name, ms, open) => {
    expect(usMarketOpen(ms)).toBe(open);
  });

  it("says regular hours, since holidays are not known", () => {
    expect(usMarketWords(Date.UTC(2026, 11, 7, 15, 0))).toBe("US market open (regular hours)");
    expect(usMarketWords(Date.UTC(2026, 11, 12, 17, 0))).toContain("closed (regular hours)");
  });
});

describe("StocksFilter", () => {
  const MONDAY_OPEN = Date.UTC(2026, 11, 7, 15, 0);

  it("is the kit switch named by its visible word, off by default", () => {
    const onChange = vi.fn();
    render(createElement(StocksFilter, { on: false, onChange, nowMs: MONDAY_OPEN }));
    const key = screen.getByRole("switch", { name: "Stocks" });
    expect(key.className).toBe("vex-switch");
    expect(key.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByTestId("overview-us-market")).toBeNull();
    fireEvent.click(key);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("flips from its word too, and on says whether the US market is open", () => {
    const onChange = vi.fn();
    render(createElement(StocksFilter, { on: true, onChange, nowMs: MONDAY_OPEN }));
    expect(screen.getByRole("switch", { name: "Stocks" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByTestId("overview-us-market").textContent).toBe("US market open (regular hours)");
    fireEvent.click(screen.getByText("Stocks"));
    expect(onChange).toHaveBeenCalledWith(false);
  });
});
