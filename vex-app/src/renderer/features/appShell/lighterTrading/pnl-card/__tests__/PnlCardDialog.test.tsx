/**
 * The PnL card of one Lighter position: Lighter's own figures, said for what
 * they are, a missing one said in words, funding apart from the PnL, and a
 * picture that leaves the amount out unless it is ticked in.
 */

import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { LighterPositionRow } from "../../account-model.js";
import { PnlCardDialog, type PnlCardDialogProps } from "../PnlCardDialog.js";

const READ_AT = Date.parse("2026-12-09T14:02:00.000Z");

const LONG: LighterPositionRow = {
  marketId: 1,
  symbol: "BTC",
  side: "long",
  size: "0.25",
  entryPrice: "64000",
  value: "16250",
  unrealizedPnl: "250",
  liquidationPrice: "41000",
  initialMarginFraction: 1000,
  marginMode: "isolated",
  allocatedMargin: "1600",
  fundingPaidOut: "-0.42",
  openedAt: "2026-12-09T07:42:00.000Z",
};

function renderCard(overrides: Partial<PnlCardDialogProps> = {}) {
  const props: PnlCardDialogProps = {
    position: LONG,
    environment: "core",
    readAt: READ_AT,
    onClose: vi.fn(),
    savePicture: vi.fn(async () => "saved" as const),
    now: () => READ_AT,
    ...overrides,
  };
  return { props, ...render(<PnlCardDialog {...props} />) };
}

describe("PnlCardDialog", () => {
  it("heads the card with the position, its terms and its real-funds marks", () => {
    const { container } = renderCard();
    expect(screen.getByRole("heading", { name: "Long BTC" })).toBeTruthy();
    expect(screen.getByText("10x isolated")).toBeTruthy();
    const head = container.querySelector("[data-vex-dialog-head]");
    expect(head?.querySelector(".vex-dialog-kicker")?.textContent).toBe("PnL card");
    expect(head?.querySelector("[data-vex-real-funds-mark]")?.textContent).toBe("Mainnet");
    expect(head?.querySelector(".vex-tag")?.textContent).toBe("Real funds");
  });

  it("prints the return large in the gain ink, the amount, and what the return is on", () => {
    renderCard();
    const figure = screen.getByTestId("pnl-card-return");
    expect(figure.textContent).toBe("+15.6%");
    expect(figure.getAttribute("data-trade")).toBe("up");
    const amount = screen.getByTestId("pnl-card-amount");
    expect(amount.textContent).toBe("+250.00 USDC");
    expect(amount.getAttribute("data-trade")).toBe("up");
    expect(screen.getByText("Return on margin")).toBeTruthy();
  });

  it("measures a cross position on its initial margin and says so", () => {
    renderCard({
      position: { ...LONG, side: "short", marginMode: "cross", allocatedMargin: "0", unrealizedPnl: "-100", initialMarginFraction: 500 },
      environment: "rhc",
    });
    expect(screen.getByText("20x cross")).toBeTruthy();
    expect(screen.getByText("Return on initial margin")).toBeTruthy();
    expect(screen.getByTestId("pnl-card-return").getAttribute("data-trade")).toBe("down");
    expect(screen.getByTestId("pnl-card-amount").textContent).toBe("-100.00 USDG");
  });

  it("shows the entry, the mark at the read's time, funding apart, and how long it is open", () => {
    renderCard();
    const rows = Object.fromEntries(
      [...document.querySelectorAll(".vex-pnl-card__rows > div")].map((row) => [
        row.querySelector("dt")?.textContent,
        row.querySelector("dd")?.textContent,
      ]),
    );
    expect(rows.Entry).toBe("64,000");
    expect(rows.Mark).toMatch(/^65,000 at \d{2}:\d{2} /);
    // Lighter's figure with Lighter's sign, no plus and no trading ink.
    expect(rows["Funding so far"]).toBe("-0.42 USDC");
    expect(rows["Open for"]).toBe("6 h 20 min");
    expect(screen.getByText(/Funding is shown apart and is not in it\./)).toBeTruthy();
    // Funding never reaches the PnL.
    expect(screen.getByTestId("pnl-card-amount").textContent).toBe("+250.00 USDC");
  });

  it("leaves out funding Lighter did not send and an opening Desktop did not see", () => {
    renderCard({ position: { ...LONG, fundingPaidOut: null, openedAt: null } });
    expect(screen.queryByText("Funding so far")).toBeNull();
    expect(screen.queryByText("Open for")).toBeNull();
  });

  it("says there is no return without a margin, and offers no picture", () => {
    renderCard({ position: { ...LONG, allocatedMargin: null, initialMarginFraction: null } });
    expect(screen.queryByTestId("pnl-card-return")).toBeNull();
    expect(screen.getByText("No margin figure, so no return.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save picture" })).toBeNull();
  });

  it("says there is no mark and no PnL when the read carried neither", () => {
    renderCard({ position: { ...LONG, value: null, unrealizedPnl: null } });
    expect(screen.getByText("No mark price right now.")).toBeTruthy();
    expect(screen.getByText("No PnL from Lighter right now.")).toBeTruthy();
    expect(screen.queryByTestId("pnl-card-amount")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save picture" })).toBeNull();
  });

  it("says the position is closed once it leaves the read", () => {
    renderCard({ position: null });
    expect(screen.getByText("This position is closed.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save picture" })).toBeNull();
  });

  it("saves the picture without the amount unless it is ticked in", async () => {
    const savePicture = vi.fn(async () => "saved" as const);
    renderCard({ savePicture });
    const include = screen.getByRole("checkbox", { name: "Include the amount" }) as HTMLInputElement;
    expect(include.checked).toBe(false);

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save picture" })); });
    expect(savePicture).toHaveBeenLastCalledWith(expect.objectContaining({ symbol: "BTC", pnl: "250" }), false);
    expect(screen.getByRole("status").textContent).toBe("Picture saved.");

    fireEvent.click(include);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save picture" })); });
    expect(savePicture).toHaveBeenLastCalledWith(expect.anything(), true);
  });

  it("says nothing for a cancelled save and says a failed one", async () => {
    const savePicture = vi.fn<PnlCardDialogProps["savePicture"]>(async () => "cancelled");
    renderCard({ savePicture });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save picture" })); });
    expect(screen.getByRole("status").textContent).toBe("");

    savePicture.mockResolvedValueOnce("draw_failed");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save picture" })); });
    expect(screen.getByRole("status").textContent).toBe("Could not draw the picture.");

    savePicture.mockRejectedValueOnce(new Error("ipc"));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save picture" })); });
    expect(screen.getByRole("status").textContent).toBe("Could not save the picture.");
  });
});
