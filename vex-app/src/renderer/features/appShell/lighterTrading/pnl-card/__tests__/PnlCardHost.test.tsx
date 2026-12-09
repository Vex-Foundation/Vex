/**
 * The PnL card's host: it follows the latest account read (the card says
 * closed once its position leaves it), and Save picture maps drawing and
 * main's answer to the card's four outcomes, with the bare picture name.
 */

import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Result } from "@shared/ipc/result.js";
import type { LighterTradingAccount } from "@shared/schemas/lighter-trading.js";
import type { PictureSaveInput, PictureSaveResult } from "@shared/schemas/pictures.js";
import type { PnlCardFacts } from "../pnl-card-facts.js";
import { pnlCardFacts } from "../pnl-card-facts.js";

const mocks = vi.hoisted(() => ({
  draw: vi.fn<(facts: PnlCardFacts, options: { readonly includeAmount: boolean }) => Promise<Uint8Array>>(),
  save: vi.fn<(input: PictureSaveInput) => Promise<Result<PictureSaveResult>>>(),
}));
vi.mock("../pnl-picture.js", () => ({ drawPnlPicture: mocks.draw }));
vi.mock("../../../../../lib/api/pictures.js", () => ({ savePicture: mocks.save }));

const { PnlCardHost, savePnlPicture } = await import("../PnlCardHost.js");

const BTC: LighterTradingAccount["positions"][number] = {
  marketId: 1, symbol: "BTC", side: "long", size: "0.2", entryPrice: "63920",
  value: "12820", unrealizedPnl: "36", liquidationPrice: "51940",
  initialMarginFraction: 1000, marginMode: "cross", allocatedMargin: null,
  fundingPaidOut: null, openedAt: null,
};

function account(positions: LighterTradingAccount["positions"]): LighterTradingAccount {
  return {
    environment: "core", retrievedAt: Date.UTC(2026, 11, 9, 14, 2), status: "ready",
    unavailableReason: null, accountIndex: 7, openOrdersAvailable: true, openOrdersTruncated: false,
    summary: { collateral: "1000", availableBalance: "600", unrealizedPnl: "36" },
    assets: [], positions, marginTerms: [], exchangeFees: null, openOrders: [],
  };
}

const FACTS = pnlCardFacts({ position: BTC, environment: "core", readAt: Date.UTC(2026, 11, 9, 14, 2) });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

beforeEach(() => {
  mocks.draw.mockReset();
  mocks.save.mockReset();
});

describe("PnlCardHost", () => {
  it("shows nothing until a row opens it, then the position from the latest read", () => {
    const { rerender } = render(<PnlCardHost account={account([BTC])} target={null} onClose={() => {}} />);
    expect(screen.queryByRole("dialog")).toBeNull();

    rerender(<PnlCardHost account={account([BTC])} target={{ marketId: 1, side: "long" }} onClose={() => {}} />);
    expect(screen.getByRole("heading", { name: "Long BTC" })).toBeTruthy();

    rerender(<PnlCardHost account={account([])} target={{ marketId: 1, side: "long" }} onClose={() => {}} />);
    expect(screen.getByText("This position is closed.")).toBeTruthy();
  });
});

describe("savePnlPicture", () => {
  it("draws, then saves under the bare picture name, and answers main's outcome", async () => {
    mocks.draw.mockResolvedValue(PNG);
    mocks.save.mockResolvedValue({ ok: true, data: { outcome: "saved" } });
    expect(await savePnlPicture(FACTS, true)).toBe("saved");
    expect(mocks.draw).toHaveBeenCalledWith(FACTS, { includeAmount: true });
    expect(mocks.save).toHaveBeenCalledWith({ bytes: PNG, suggestedName: "vex-btc-long-position.png" });

    mocks.save.mockResolvedValue({ ok: true, data: { outcome: "cancelled" } });
    expect(await savePnlPicture(FACTS, false)).toBe("cancelled");
  });

  it("says the drawing failed without asking main, and a refused save is save_failed", async () => {
    mocks.draw.mockRejectedValue(new Error("no face"));
    expect(await savePnlPicture(FACTS, false)).toBe("draw_failed");
    expect(mocks.save).not.toHaveBeenCalled();

    mocks.draw.mockResolvedValue(PNG);
    mocks.save.mockResolvedValue({
      ok: false,
      error: {
        code: "internal.unexpected",
        domain: "pictures",
        message: "The picture could not be saved there.",
        retryable: false,
        userActionable: true,
        redacted: true,
        correlationId: "c",
      },
    });
    expect(await savePnlPicture(FACTS, false)).toBe("save_failed");
  });
});
