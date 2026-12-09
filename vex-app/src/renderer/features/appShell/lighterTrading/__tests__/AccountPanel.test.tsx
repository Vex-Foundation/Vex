import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LighterTradingAccount } from "@shared/schemas/lighter-trading.js";
import type { OrderCancelStage, PositionCloseStage } from "../account-model.js";
import { useUiStore } from "../../../../stores/uiStore.js";
import { TradingBottomPanel } from "../AccountPanel.js";
import { formatRetrievedAt } from "../format.js";

interface MockAccountQuery {
  readonly data:
    | { readonly ok: true; readonly data: LighterTradingAccount }
    | {
        readonly ok: false;
        readonly error: {
          readonly message: string;
          readonly code?: string;
          readonly retryable?: boolean;
        };
      }
    | undefined;
  readonly isLoading: boolean;
  readonly isFetching: boolean;
  readonly refetch: ReturnType<typeof vi.fn>;
}

const mocks = vi.hoisted(() => ({
  refetch: vi.fn(),
  useAccount: vi.fn(),
  useFills: vi.fn(),
  actions: {
    onReviewPosition: vi.fn(),
    onClosePosition: vi.fn(),
    onProtectPosition: vi.fn(),
    onCloseLimit: vi.fn(),
    onOpenMarket: vi.fn(),
    onCancelOrder: vi.fn(),
    onCancelAllOrders: vi.fn(),
    onFund: vi.fn(),
    onConnect: vi.fn(),
    onOpenSettings: vi.fn(),
    onRestoreCloseConfirm: vi.fn(),
  },
}));

vi.mock("../../../../lib/api/lighter-trading.js", () => ({
  useLighterTradingAccount: mocks.useAccount,
  useLighterTradingFills: mocks.useFills,
}));

const EMPTY_ACCOUNT: LighterTradingAccount = {
  environment: "rhc",
  retrievedAt: 1_787_530_000_000,
  status: "ready",
  unavailableReason: null,
  accountIndex: 42,
  openOrdersAvailable: true,
  openOrdersTruncated: false,
  summary: {
    collateral: "1200.5",
    availableBalance: "800.25",
    unrealizedPnl: "12.75",
  },
  assets: [],
  positions: [],
  marginTerms: [],
  exchangeFees: { makerTicks: 120, takerTicks: 350, source: "account" },
  openOrders: [],
};

beforeEach(() => {
  useUiStore.setState({ activeSessionId: "11111111-1111-4111-8111-111111111111" });
  mocks.refetch.mockReset();
  for (const action of Object.values(mocks.actions)) action.mockReset();
  mocks.useAccount.mockReset();
  mocks.useAccount.mockReturnValue(query());
  mocks.useFills.mockReset();
  mocks.useFills.mockReturnValue({ data: undefined, isLoading: true, isFetching: true, refetch: mocks.refetch });
});

describe("TradingBottomPanel", () => {
  it("loads positions by default, keeps the tab order, and wires tab semantics", () => {
    renderPanel();

    expect(mocks.useAccount).toHaveBeenLastCalledWith("rhc", true, "11111111-1111-4111-8111-111111111111");
    expect(screen.getAllByRole("tab").map((item) => item.textContent)).toEqual([
      "Positions",
      "Open orders",
      "Trade history",
      "Assets",
    ]);
    const positionsTab = screen.getByRole("tab", { name: /^Positions/ });
    const positionsPanel = screen.getByRole("tabpanel", { name: /^Positions/ });
    expect(positionsTab.getAttribute("aria-selected")).toBe("true");
    expect(positionsTab.getAttribute("aria-controls")).toBe("lit-bottom-panel-positions");
    expect(positionsPanel.id).toBe("lit-bottom-panel-positions");
    expect(positionsPanel.getAttribute("aria-labelledby")).toBe("lit-bottom-tab-positions");

    const ordersTab = screen.getByRole("tab", { name: /^Open orders/ });
    fireEvent.click(ordersTab);
    expect(ordersTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel", { name: /^Open orders/ }).id).toBe("lit-bottom-panel-orders");
    expect(screen.getByRole("tabpanel", { name: /^Open orders/ }).getAttribute("aria-labelledby")).toBe("lit-bottom-tab-orders");
  });

  it("moves across account tabs with arrow keys", () => {
    renderPanel();
    const positionsTab = screen.getByRole("tab", { name: /^Positions/ });
    fireEvent.keyDown(positionsTab, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: /^Open orders/ }).getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(screen.getByRole("tab", { name: /^Open orders/ }), { key: "End" });
    expect(screen.getByRole("tab", { name: /^Assets/ }).getAttribute("aria-selected")).toBe("true");
  });

  it("keeps the account's risk in the dock header, even folded", () => {
    mocks.useAccount.mockReturnValue(query({ data: { ok: true, data: EMPTY_ACCOUNT } }));
    const view = render(panel({ collapsed: true }));
    const strip = screen.getByLabelText("Account risk");
    expect(strip.textContent).toBe("Equity1,213.25 USDGAvailable800.25 USDGUnrealized PnL+12.75 USDG (+3.19%)Margin400.25 USDG33%");
    const meter = screen.getByRole("meter", { name: "Margin usage" });
    expect(meter.getAttribute("aria-valuenow")).toBe("33");
    expect(meter.getAttribute("data-level")).toBe("low");
    // The kit's ten cell meter: Math.round(0.33 * 10) = 3 cells are on.
    expect(meter.querySelectorAll("i")).toHaveLength(10);
    expect(meter.querySelectorAll("i[data-on]")).toHaveLength(3);
    // VEX Cloud's meter: the last lit cell is its head (60%), and only it.
    const head = meter.querySelectorAll("i[data-head]");
    expect(head).toHaveLength(1);
    expect(head[0]).toBe(meter.querySelectorAll("i")[2]);
    // The Unrealized PnL (with its ROE) is the one figure that takes the trading pair, by sign.
    expect(screen.getByText("Unrealized PnL").nextElementSibling?.getAttribute("data-tone")).toBe("positive");
    expect(screen.getByText("Equity").nextElementSibling?.hasAttribute("data-tone")).toBe(false);
    mocks.useAccount.mockReturnValue(query({ data: { ok: true, data: { ...EMPTY_ACCOUNT, status: "unavailable", unavailableReason: "locked_vault", summary: null } } }));
    view.rerender(panel({ collapsed: true }));
    expect(screen.queryByLabelText("Account risk")).toBeNull();
  });

  it("fills the meter to the tenth and turns its cells ink past 80%", () => {
    // 1,100.5 of 1,200.5 collateral is held: Math.round(0.917 * 10) = 9 cells.
    const heavy: LighterTradingAccount = {
      ...EMPTY_ACCOUNT,
      summary: { collateral: "1200.5", availableBalance: "100", unrealizedPnl: "-5" },
    };
    mocks.useAccount.mockReturnValue(query({ data: { ok: true, data: heavy } }));
    render(panel({ collapsed: true }));
    const meter = screen.getByRole("meter", { name: "Margin usage" });
    expect(meter.getAttribute("data-level")).toBe("high");
    expect(meter.getAttribute("aria-valuenow")).toBe("92");
    expect(meter.querySelectorAll("i")).toHaveLength(10);
    expect(meter.querySelectorAll("i[data-on]")).toHaveLength(9);
    expect(meter.querySelectorAll("i[data-head]")).toHaveLength(1);
    // A losing account reads down in the trading pair, by the same tone attribute.
    expect(screen.getByText("Unrealized PnL").nextElementSibling?.getAttribute("data-tone")).toBe("negative");
  });

  it("keeps the account read paused while the desk is closed", () => {
    render(panel({ open: false }));
    expect(mocks.useAccount).toHaveBeenLastCalledWith("rhc", false, "11111111-1111-4111-8111-111111111111");
  });

  it("renders account loading, provider error, and unavailable states", () => {
    mocks.useAccount.mockReturnValue(query({ isLoading: true, isFetching: true }));
    const view = renderPanel();
    expect(screen.getByText("Loading account…")).toBeTruthy();

    mocks.useAccount.mockReturnValue(query({
      data: { ok: false, error: { message: "Account read timed out" } },
    }));
    view.rerender(panel());
    expect(screen.getByText("Account read timed out")).toBeTruthy();

    mocks.useAccount.mockReturnValue(query({
      data: {
        ok: true,
        data: {
          ...EMPTY_ACCOUNT,
          status: "unavailable",
          unavailableReason: "not_onboarded",
          accountIndex: null,
        },
      },
    }));
    view.rerender(panel());
    // The dock and the ticket say the same two words for the same gap.
    expect(screen.getAllByText("Not connected").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Set up Lighter" }));
    expect(mocks.actions.onConnect).toHaveBeenCalledTimes(1);
    expect(mocks.actions.onOpenSettings).not.toHaveBeenCalled();
  });

  it("tells the reader WHY the panel is empty, and offers retry only where it helps", () => {
    // A locked vault used to read as a Lighter outage with a retry button.
    mocks.useAccount.mockReturnValue(query({
      data: {
        ok: true,
        data: {
          ...EMPTY_ACCOUNT,
          status: "unavailable",
          unavailableReason: "locked_vault",
          accountIndex: null,
        },
      },
    }));
    const openUnlock = vi.fn();
    act(() => { useUiStore.setState({ openUnlock }); });
    const view = renderPanel();
    expect(screen.getByText("Vex is locked")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Unlock Vex" }));
    expect(openUnlock).toHaveBeenCalledWith("appShell");

    mocks.useAccount.mockReturnValue(query({
      data: {
        ok: true,
        data: {
          ...EMPTY_ACCOUNT,
          status: "unavailable",
          unavailableReason: "ambiguous_account",
          accountIndex: null,
        },
      },
    }));
    view.rerender(panel());
    expect(screen.getByText("Several Lighter accounts are connected")).toBeTruthy();

    mocks.useAccount.mockReturnValue(query({
      data: {
        ok: false,
        error: {
          code: "wallet.keystore_locked",
          message: "Unlock Vex to read your Lighter account.",
          retryable: false,
        },
      },
    }));
    view.rerender(panel());
    expect(screen.getByText("Unlock Vex to read your Lighter account.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();

    mocks.useAccount.mockReturnValue(query({
      data: {
        ok: false,
        error: {
          code: "provider.unavailable",
          message: "Live Lighter market data is temporarily unavailable.",
          retryable: true,
        },
      },
    }));
    view.rerender(panel());
    expect(screen.getByText("Lighter is not answering")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refetch).toHaveBeenCalled();
  });

  it("renders empty positions and open orders truthfully", () => {
    mocks.useAccount.mockReturnValue(query({
      data: { ok: true, data: EMPTY_ACCOUNT },
    }));
    renderPanel();

    expect(screen.getByText("No open positions.")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /^Open orders/ }));
    expect(screen.getByText("No open orders.")).toBeTruthy();
  });

  it("keeps a closing position visible but prevents another close from its row", () => {
    const account: LighterTradingAccount = {
      ...EMPTY_ACCOUNT,
      positions: [{
        marketId: 1, symbol: "BTC", side: "long", size: "0.25", entryPrice: "64000",
        value: "16000", unrealizedPnl: "0", liquidationPrice: "41000",
        initialMarginFraction: 1000, marginMode: "cross", allocatedMargin: "1600",
        fundingPaidOut: null,
        openedAt: null,
      }],
    };
    mocks.useAccount.mockReturnValue(query({ data: { ok: true, data: account } }));
    render(panel({ closingPositions: new Map([["1-long", "checking"]]) }));

    const close = screen.getByRole("button", { name: "Close BTC position" }) as HTMLButtonElement;
    // The status reads under the close control that started it, not under the market.
    expect(screen.getByText("Confirming close").closest('[role="cell"]')).toBe(close.closest('[role="cell"]'));
    expect(close.disabled).toBe(true);
    fireEvent.click(close);
    expect(screen.queryByRole("dialog", { name: "Close BTC long" })).toBeNull();
    expect(mocks.actions.onClosePosition).not.toHaveBeenCalled();
    expect(screen.getByRole("row", { busy: true })).toBeTruthy();
  });

  it("opens a position's PnL card from its row, and the card only reads", () => {
    const account: LighterTradingAccount = {
      ...EMPTY_ACCOUNT,
      positions: [{
        marketId: 1, symbol: "BTC", side: "long", size: "0.25", entryPrice: "64000",
        value: "16250", unrealizedPnl: "250", liquidationPrice: "41000",
        initialMarginFraction: 1000, marginMode: "isolated", allocatedMargin: "1600",
        fundingPaidOut: "-0.42", openedAt: null,
      }],
    };
    mocks.useAccount.mockReturnValue(query({ data: { ok: true, data: account } }));
    renderPanel();

    const key = screen.getByRole("button", { name: "PnL card for the BTC long position" });
    // One key in the row's actions cell, beside the row's other keys.
    expect(key.closest('[role="cell"]')?.classList.contains("lit-row-actions")).toBe(true);
    expect(key.getAttribute("aria-haspopup")).toBe("dialog");
    expect(screen.getAllByRole("columnheader")).toHaveLength(9);
    expect(screen.queryByRole("heading", { name: "Long BTC" })).toBeNull();

    fireEvent.click(key);

    expect(screen.getByRole("heading", { name: "Long BTC" })).toBeTruthy();
    expect(screen.getByTestId("pnl-card-amount").textContent).toBe("+250.00 USDG");
    expect(screen.getByText("Return on margin")).toBeTruthy();
    for (const action of Object.values(mocks.actions)) expect(action).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("heading", { name: "Long BTC" })).toBeNull();
  });

  it("formats a long liquidation price for the table while retaining the exact value", () => {
    const account: LighterTradingAccount = {
      ...EMPTY_ACCOUNT,
      positions: [{
        marketId: 1, symbol: "ETH", side: "long", size: "0.0086", entryPrice: "2701.04",
        value: "23.219914", unrealizedPnl: "-0.009030",
        liquidationPrice: "1358.164250076146", initialMarginFraction: 5000,
        marginMode: "cross", allocatedMargin: "11.62",
        fundingPaidOut: null,
        openedAt: null,
      }],
    };
    mocks.useAccount.mockReturnValue(query({ data: { ok: true, data: account } }));
    renderPanel();

    const liquidation = screen.getAllByRole("cell")[4];
    expect(liquidation?.textContent?.trim()).toBe("1,358.2");
    expect(liquidation?.getAttribute("title")).toBe("1,358.164250076146");
  });

  it("dims only the cancelling order and prevents another cancel click", () => {
    const account: LighterTradingAccount = {
      ...EMPTY_ACCOUNT,
      openOrders: [limitOrder(), limitOrder({ orderId: "order-2" })],
    };
    mocks.useAccount.mockReturnValue(query({ data: { ok: true, data: account } }));
    render(panel({ cancellingOrders: new Map([["1:order-1", "checking"]]) }));
    fireEvent.click(screen.getByRole("tab", { name: /^Open orders ?2$/ }));

    const pending = screen.getByRole("button", { name: "Cancel BTC order order-1" }) as HTMLButtonElement;
    const other = screen.getByRole("button", { name: "Cancel BTC order order-2" }) as HTMLButtonElement;
    expect(pending.disabled).toBe(true);
    expect(other.disabled).toBe(false);
    expect((screen.getByRole("button", { name: "Cancel all" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Confirming cancellation").closest('[role="cell"]')).toBe(pending.closest('[role="cell"]'));
    expect(pending.closest('[role="row"]')?.hasAttribute("data-cancel-pending")).toBe(true);
    fireEvent.click(pending);
    expect(mocks.actions.onCancelOrder).not.toHaveBeenCalled();
  });

  it("keeps cancellation controls disabled when the approved order set has disappeared but its card is still pending", () => {
    mocks.useAccount.mockReturnValue(query({ data: { ok: true, data: { ...EMPTY_ACCOUNT, openOrders: [limitOrder({ orderId: "later-order" })] } } }));
    render(panel({ cancelAllPending: true }));
    fireEvent.click(screen.getByRole("tab", { name: /^Open orders/ }));
    const cancelAll = screen.getByRole("button", { name: "Cancel all" });
    const cancel = screen.getByRole("button", { name: "Cancel BTC order later-order" });
    expect(cancelAll.hasAttribute("disabled")).toBe(true);
    expect(cancel.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Account-wide cancellation is pending. Wait for its approval or order status.")).toBeTruthy();
    fireEvent.click(cancelAll);
    fireEvent.click(cancel);
    expect(mocks.actions.onCancelAllOrders).not.toHaveBeenCalled();
    expect(mocks.actions.onCancelOrder).not.toHaveBeenCalled();
  });

  it("reads fills only on its own tab and renders them from the account's side", () => {
    mocks.useAccount.mockReturnValue(query({ data: { ok: true, data: EMPTY_ACCOUNT } }));
    mocks.useFills.mockReturnValue({
      isLoading: false,
      isFetching: false,
      refetch: mocks.refetch,
      data: {
        ok: true,
        data: {
          environment: "rhc",
          retrievedAt: 1_787_530_000_000,
          accountIndex: 42,
          available: true,
          truncated: true,
          fills: [{
            tradeId: "7",
            orderId: "9001",
            marketId: 1,
            symbol: "ETH",
            side: "sell",
            role: "maker",
            type: "liquidation",
            size: "0.5",
            price: "3200.5",
            value: "1600.25",
            realizedPnl: "-12.5",
            timestamp: 1_787_530_000_000,
          }],
        },
      },
    });
    renderPanel();
    expect(mocks.useFills).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("tab", { name: /^Trade history/ }));
    expect(mocks.useFills).toHaveBeenLastCalledWith("rhc", true, "11111111-1111-4111-8111-111111111111");
    const table = screen.getByRole("table", { name: "Recent Lighter fills" });
    expect(table.textContent).toContain("ETH");
    expect(table.textContent).toContain("Liquidation · Maker");
    expect(table.textContent).toContain("Sell");
    expect(table.textContent).toContain("3,200.5");
    expect(table.textContent).toContain("-12.5");
    // Sell and a realized loss are trading values: each carries its tone for the trading pair.
    expect(within(table).getByText("Sell").getAttribute("data-side")).toBe("sell");
    expect(within(table).getByText("Sell").hasAttribute("data-tone")).toBe(false);
    expect(within(table).getByText("-12.5").getAttribute("data-tone")).toBe("negative");
    expect(screen.getByRole("note").textContent).toContain("older activity is not loaded");

    mocks.useFills.mockReturnValue({
      isLoading: false,
      isFetching: false,
      refetch: mocks.refetch,
      data: { ok: true, data: { environment: "rhc", retrievedAt: 1, accountIndex: 42, available: false, truncated: false, fills: [] } },
    });
    fireEvent.click(screen.getByRole("tab", { name: /^Assets/ }));
    fireEvent.click(screen.getByRole("tab", { name: /^Trade history/ }));
    expect(screen.getByText(/Fills are unavailable/)).toBeTruthy();
  });

  it("renders position, remaining-order, and asset snapshot content", () => {
    const account: LighterTradingAccount = {
      ...EMPTY_ACCOUNT,
      assets: [{
        assetId: 3,
        symbol: "USDG",
        balance: "1200.5",
        available: "800.25",
        marginMode: "enabled",
      }],
      positions: [{
        marketId: 1,
        symbol: "BTC",
        side: "long",
        size: "0.25",
        entryPrice: "64000",
        value: "16000",
        unrealizedPnl: "12.75",
        liquidationPrice: "41000",
        initialMarginFraction: 1000,
        marginMode: "cross",
        allocatedMargin: "1600",
        fundingPaidOut: null,
        openedAt: null,
      }],
      openOrders: [{
        orderId: "order-1",
        marketId: 1,
        symbol: "BTC",
        side: "sell",
        type: "limit",
        price: "70000",
        size: "0.25",
        remaining: "0.1",
        filled: "0.15",
        clientOrderId: "client-order-1",
        timeInForce: "good-till-time",
        reduceOnly: false,
        triggerPrice: null,
        triggerStatus: null,
        triggeredAt: null,
        orderExpiry: 1_900_000_000_000,
        status: "open",
        createdAt: 1_787_530_000_000,
      }],
    };
    mocks.useAccount.mockReturnValue(query({
      data: { ok: true, data: account },
    }));
    renderPanel();

    expect(screen.getByRole("tab", { name: /^Positions ?1$/ })).toBeTruthy();
    // The side word is its own element, a word in ink, never the trading pair
    // (VEX Cloud's DG5-07: red means refused).
    const sideWord = screen.getByText("Long");
    expect(sideWord.getAttribute("data-side")).toBe("long");
    expect(sideWord.hasAttribute("data-trade")).toBe(false);
    expect(sideWord.closest("small")?.textContent).toBe("Long · 10x Cross");
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Market", "Size", "Entry", "Mark", "Liq. price", "Margin", "uPnL (ROE)", "TP / SL", "Actions",
    ]);
    expect(screen.getByText("41,000.0")).toBeTruthy();
    expect(screen.getByText("Account #42 · " + formatRetrievedAt(EMPTY_ACCOUNT.retrievedAt))).toBeTruthy();
    // Live mark for the desk's market at its price decimals; margin and ROE
    // from the row's own terms.
    expect(screen.getByTitle("Live mark").textContent).toBe("64,100.0");
    expect(screen.getByText("of 16,000")).toBeTruthy();
    expect(screen.getByText("+0.8%")).toBeTruthy();
    // The uPnL cell carries its sign as the tone the trading pair paints, figure and ROE together.
    expect(screen.getByText("+0.8%").closest('[role="cell"]')?.getAttribute("data-tone")).toBe("positive");
    // A plain resting limit is not protection: TP / SL reads None, on one
    // line (H3-DESKTOP.md section 4.9).
    const tpSl = screen.getAllByRole("cell")[7];
    expect(tpSl?.querySelector("b")?.textContent).toBe("None");
    expect(tpSl?.querySelector("small")).toBeNull();
    expect(tpSl?.querySelector("b")?.hasAttribute("data-empty")).toBe(true);
    // The market's cell carries its mark beside the symbol.
    expect(screen.getAllByRole("cell")[0]?.querySelector(".lit-market-symbol")).not.toBeNull();

    // Ask Vex is the vx mark; its accessible name still says what it asks about.
    const askKey = screen.getByRole("button", { name: "Review BTC position with Vex" });
    expect(askKey.getAttribute("title")).toBe("Ask Vex");
    expect(askKey.querySelector("svg")).not.toBeNull();
    fireEvent.click(askKey);
    expect(mocks.actions.onReviewPosition).toHaveBeenCalledWith(account.positions[0]);
    // The row's one close key opens the card; it decides nothing by itself.
    fireEvent.click(screen.getByRole("button", { name: "Close BTC position" }));
    expect(mocks.actions.onClosePosition).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Market" }));
    expect(mocks.actions.onClosePosition).toHaveBeenCalledWith(account.positions[0], 1);

    // The chosen portion rides along with whichever key sends it.
    fireEvent.click(screen.getByRole("button", { name: "Close BTC position" }));
    fireEvent.click(screen.getByRole("radio", { name: "50%" }));
    fireEvent.click(screen.getByRole("button", { name: "Market" }));
    expect(mocks.actions.onClosePosition).toHaveBeenLastCalledWith(account.positions[0], 0.5);
    fireEvent.click(screen.getByRole("button", { name: "Close BTC position" }));
    fireEvent.click(screen.getByRole("button", { name: "Limit" }));
    expect(mocks.actions.onCloseLimit).toHaveBeenCalledWith(account.positions[0], 0.5);
    fireEvent.click(screen.getByRole("button", { name: "Set stop loss and take profit for BTC" }));
    expect(mocks.actions.onProtectPosition).toHaveBeenCalledWith(account.positions[0]);

    fireEvent.click(screen.getByRole("tab", { name: /^Open orders ?1$/ }));
    expect(screen.getByText("0.1")).toBeTruthy();
    expect(screen.getByText("Open")).toBeTruthy();
    expect(screen.getByText("GTC")).toBeTruthy();
    expect(screen.getByText("Filled 0.15 / 0.25")).toBeTruthy();
    expect(screen.getByText("Sell").getAttribute("data-side")).toBe("sell");
    expect(screen.getByText("Sell").hasAttribute("data-tone")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancel BTC order order-1" }));
    expect(mocks.actions.onCancelOrder).toHaveBeenCalledWith(account.openOrders[0]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel all" }));
    expect(mocks.actions.onCancelAllOrders).toHaveBeenCalledWith(account.openOrders);

    fireEvent.click(screen.getByRole("tab", { name: "Assets" }));
    expect(screen.getByText("USDG")).toBeTruthy();
    // The dock header's summary line says Available and Unrealized PnL too, so the tab is asked on its own.
    const assets = within(screen.getByRole("tabpanel"));
    expect(assets.getByText("Collateral").nextElementSibling?.textContent).toBe("1,200.5 USDG");
    expect(assets.getByText("Available").nextElementSibling?.textContent).toBe("800.25 USDG");
    const pnl = assets.getByText("Unrealized PnL").nextElementSibling;
    expect(pnl?.textContent).toBe("12.75 USDG");
    expect(pnl?.getAttribute("data-tone")).toBe("positive");
    expect(screen.getByText(/800\.25 available/)).toBeTruthy();
    const meter = screen.getByRole("meter", { name: "Margin in use" });
    expect(meter.getAttribute("aria-valuenow")).toBe("33");
    expect(meter.getAttribute("data-level")).toBe("low");
    expect(meter.querySelectorAll("i")).toHaveLength(10);
    expect(meter.querySelectorAll("i[data-on]")).toHaveLength(3);
    expect(screen.getByText("33.3%")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Deposit" }));
    expect(mocks.actions.onFund).toHaveBeenCalledWith("deposit");
    fireEvent.click(screen.getByRole("button", { name: "Withdrawal help" }));
    expect(mocks.actions.onFund).toHaveBeenCalledWith("withdraw");
  });

  it("explains when open orders cannot be derived", () => {
    mocks.useAccount.mockReturnValue(query({
      data: { ok: true, data: { ...EMPTY_ACCOUNT, openOrdersAvailable: false } },
    }));
    renderPanel();

    const ordersTab = screen.getByRole("tab", { name: /^Open orders$/ });
    expect(ordersTab.querySelector("i")).toBeNull();
    fireEvent.click(ordersTab);
    expect(screen.getByText(/Open orders are unavailable: unlock your vault/)).toBeTruthy();
  });

  it("does not blame the vault when the orders read itself failed", () => {
    mocks.useAccount.mockReturnValue(query({
      data: { ok: true, data: { ...EMPTY_ACCOUNT, openOrdersAvailable: false, openOrdersUnavailableReason: "read_failed" } },
    }));
    renderPanel();

    fireEvent.click(screen.getByRole("tab", { name: /^Open orders$/ }));
    expect(screen.getByText(/could not be loaded from Lighter/)).toBeTruthy();
    expect(screen.queryByText(/unlock your vault/)).toBeNull();
  });

  it("refreshes the account on demand without hiding existing rows", () => {
    const account: LighterTradingAccount = {
      ...EMPTY_ACCOUNT,
      openOrders: [limitOrder({ orderId: "resting-1" })],
    };
    mocks.useAccount.mockReturnValue(query({
      data: { ok: true, data: account },
      isFetching: true,
    }));
    const view = renderPanel();

    fireEvent.click(screen.getByRole("tab", { name: /^Open orders ?1$/ }));
    expect(screen.getByText("Refreshing…")).toBeTruthy();
    expect(screen.getByText("Limit")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Refresh" }) as HTMLButtonElement).disabled).toBe(true);

    mocks.useAccount.mockReturnValue(query({ data: { ok: true, data: account } }));
    view.rerender(panel());
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(mocks.refetch).toHaveBeenCalledTimes(1);
  });

  it("tells the reader when Market close skips its card and offers the way back", () => {
    // The note only matters next to a row that has a Market close button.
    const account: LighterTradingAccount = {
      ...EMPTY_ACCOUNT,
      positions: [{
        marketId: 1,
        symbol: "BTC",
        side: "long",
        size: "0.25",
        entryPrice: "64000",
        value: "16000",
        unrealizedPnl: "12.75",
        liquidationPrice: "41000",
        initialMarginFraction: 1000,
        marginMode: "cross",
        allocatedMargin: "1600",
        fundingPaidOut: null,
        openedAt: null,
      }],
    };
    mocks.useAccount.mockReturnValue(query({ data: { ok: true, data: account } }));
    const view = render(panel());
    expect(screen.queryByRole("note")).toBeNull();

    view.rerender(panel({ closeConfirmSkipped: true }));
    expect(screen.getByRole("note").textContent).toContain("Market close sends without confirmation.");
    fireEvent.click(screen.getByRole("button", { name: "Ask again" }));
    expect(mocks.actions.onRestoreCloseConfirm).toHaveBeenCalledOnce();
  });

  it("shows every resting limit variant and discloses truncated results", () => {
    const account: LighterTradingAccount = {
      ...EMPTY_ACCOUNT,
      openOrdersTruncated: true,
      openOrders: [
        limitOrder({
          orderId: "limit-order",
          type: "limit",
          timeInForce: "post-only",
        }),
        limitOrder({
          orderId: "stop-order",
          clientOrderId: null,
          type: "stop-loss-limit",
          timeInForce: "good-till-time",
          reduceOnly: true,
          triggerPrice: "62500",
          triggerStatus: "pending",
        }),
        limitOrder({
          orderId: "take-profit-order",
          type: "take-profit-limit",
          timeInForce: "immediate-or-cancel",
          triggerPrice: "72000",
          triggerStatus: "triggered",
          triggeredAt: 1_900_000_000_000,
          orderExpiry: null,
        }),
      ],
    };
    mocks.useAccount.mockReturnValue(query({ data: { ok: true, data: account } }));
    renderPanel();

    fireEvent.click(screen.getByRole("tab", { name: /^Open orders ?3\+$/ }));

    expect(screen.getByText("Limit")).toBeTruthy();
    expect(screen.getByText("Stop-loss limit")).toBeTruthy();
    expect(screen.getByText("Take-profit limit")).toBeTruthy();
    expect(screen.getByText("Post-Only")).toBeTruthy();
    expect(screen.getByText("GTC · Reduce only")).toBeTruthy();
    expect(screen.getByText("IOC")).toBeTruthy();
    expect(screen.getByText("Trigger 62,500")).toBeTruthy();
    expect(screen.getByText("Trigger 72,000")).toBeTruthy();
    expect(screen.getByText("Pending")).toBeTruthy();
    expect(screen.getByText(/Triggered/)).toBeTruthy();
    expect(screen.getByText("Showing a partial active-order list (up to 200).")).toBeTruthy();
    expect(screen.getByRole("table", { name: "Open Lighter orders" })).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
      "Market", "Side", "Order", "Price", "Remaining", "Status", "Actions",
    ]);
  });
});

function query(overrides: Partial<MockAccountQuery> = {}): MockAccountQuery {
  return {
    data: undefined,
    isLoading: false,
    isFetching: false,
    refetch: mocks.refetch,
    ...overrides,
  };
}

function limitOrder(overrides: Partial<LighterTradingAccount["openOrders"][number]> = {}): LighterTradingAccount["openOrders"][number] {
  return {
    orderId: "order-1",
    clientOrderId: "client-order-1",
    marketId: 1,
    symbol: "BTC",
    side: "sell",
    type: "limit",
    timeInForce: "good-till-time",
    reduceOnly: false,
    price: "70000",
    triggerPrice: null,
    triggerStatus: null,
    triggeredAt: null,
    size: "0.25",
    filled: "0.15",
    remaining: "0.1",
    orderExpiry: 1_900_000_000_000,
    status: "open",
    createdAt: 1_787_530_000_000,
    ...overrides,
  };
}

function renderPanel(): ReturnType<typeof render> {
  return render(panel());
}

function panel({ open = true, collapsed = false, closeConfirmSkipped = false, closingPositions = new Map(), cancellingOrders = new Map(), cancelAllPending = false }: { readonly open?: boolean; readonly collapsed?: boolean; readonly closeConfirmSkipped?: boolean; readonly closingPositions?: ReadonlyMap<string, PositionCloseStage>; readonly cancellingOrders?: ReadonlyMap<string, OrderCancelStage>; readonly cancelAllPending?: boolean } = {}) {
  return (
    <TradingBottomPanel
      environment="rhc"
      open={open}
      collapsed={collapsed}
      onToggleCollapse={() => {}}
      activeMarketId={1}
      activeMarkPrice={64_100}
      activePriceDecimals={1}
      closeConfirmSkipped={closeConfirmSkipped}
      closingPositions={closingPositions}
      cancellingOrders={cancellingOrders}
      cancelAllPending={cancelAllPending}
      actions={mocks.actions}
    />
  );
}
