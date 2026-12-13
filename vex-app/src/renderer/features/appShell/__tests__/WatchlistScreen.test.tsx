/**
 * The Watchlist page (F01): rows with price and change, a refusal shown by
 * name, setting an alert from a row, cancelling, and clearing fired ones.
 * `window.vex.alerts` is a fake; the real engine is covered by its own tests.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PriceAlertDto, WatchlistItemDto, WatchlistSnapshotDto } from "@shared/schemas/alerts.js";
import { announceOnWatchlist } from "../../../lib/api/alerts.js";
import { WATCHLIST_LEAD, WatchlistPage } from "../screens/WatchlistScreen.js";

const WETH = "0x4200000000000000000000000000000000000006";
const NOW = "2026-10-24T12:00:00.000Z";
const PASTED = "0x0000000000000000000000000000000000000001";
const BRETT_HIT = {
  address: "0x532f27101965dd16442E59d40670FaF5eBB142E4",
  symbol: "BRETT",
  name: "Brett",
  priceUsd: "0.004663",
  liquidityUsd: 2_100_000,
  volume24hUsd: 222_297,
  poolCount: 14,
  dexId: "aerodrome",
  pairAddress: "0xpool1",
};
const COPYCAT_HIT = { ...BRETT_HIT, address: "0x9999999999999999999999999999999999999999", volume24hUsd: 3, poolCount: 1 };
const ACTIVE_ID = "6f1c2a4e-8b3d-4c5e-9f10-1a2b3c4d5e6f";
const FIRED_ID = "7a2d3b5f-9c4e-4d6f-8a21-2b3c4d5e6f70";

function alert(over: Partial<PriceAlertDto>): PriceAlertDto {
  return {
    id: ACTIVE_ID,
    assetKind: "token",
    chain: "base",
    address: WETH,
    assetKey: `base:${WETH}`,
    label: "WETH",
    quoteAsset: null,
    bundleSize: null,
    condition: "above",
    value: "4000",
    referencePrice: "3500.25",
    triggerPrice: "4000",
    direction: "above",
    note: null,
    origin: "chat",
    sessionId: null,
    status: "active",
    triggeredAt: null,
    triggeredPrice: null,
    acknowledgedAt: null,
    createdAt: NOW,
    ...over,
  };
}

const SNAPSHOT: WatchlistSnapshotDto = {
  items: [
    {
      assetKey: `base:${WETH}`,
      assetKind: "token",
      chain: "base",
      address: WETH,
      label: "WETH",
      quoteAsset: null,
      bundleSize: null,
      createdAt: NOW,
      quote: { source: "dex", price: "3500.25", quoteAsset: "USD", priceKind: "dex", priceUsd: "3500.25", change24hPct: -1.25, pairAddress: "0xpool", dexId: "uniswap" },
      priceStatus: "priced",
    },
  ],
  activeAlerts: [alert({})],
  firedAlerts: [
    alert({
      id: FIRED_ID,
      condition: "falls_pct",
      value: "5",
      status: "triggered",
      triggeredAt: NOW,
      triggeredPrice: "3325.2",
    }),
  ],
  limits: { watchlist: 30, activeAlerts: 20 },
  pricedAt: NOW,
};

const alerts = {
  getWatchlist: vi.fn(),
  editWatchlist: vi.fn(),
  setPriceAlert: vi.fn(),
  cancelPriceAlert: vi.fn(),
  acknowledgeFired: vi.fn(),
  searchTokens: vi.fn(),
  onPriceAlertFired: vi.fn(() => () => undefined),
  onOpenWatchlist: vi.fn(() => () => undefined),
};

function renderPage(): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <WatchlistPage />
    </QueryClientProvider>,
  );
  return client;
}

/** Open the folded follow form ("+ Follow a token") and give its token field. */
async function followField(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name: "Follow a token" }));
  return screen.getByTestId("watchlist-add-address");
}

/** Open a row's More menu and choose Remove. */
function removeFromMenu(row: HTMLElement): void {
  fireEvent.click(within(row).getByRole("button", { name: /^More for / }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
}

beforeEach(() => {
  for (const fn of Object.values(alerts)) fn.mockReset();
  alerts.getWatchlist.mockResolvedValue({ ok: true, data: SNAPSHOT });
  Object.defineProperty(window, "vex", { value: { alerts }, configurable: true, writable: true });
});

afterEach(() => {
  cleanup();
});

describe("WatchlistPage", () => {
  it("lists the followed token with its price, change and pool", async () => {
    renderPage();
    expect(await screen.findByText("$3500.25")).toBeTruthy();
    expect(screen.getByTestId("watchlist-change").textContent).toBe("-1.25%");
    expect(screen.getByText("Base · uniswap")).toBeTruthy();
    expect(screen.getByTestId("watchlist-counts").textContent).toContain("1 of 30");
  });

  it("shows a refusal by name when following fails", async () => {
    alerts.editWatchlist.mockResolvedValue({
      ok: true,
      data: { ok: false, reason: "invalid_address", message: "That is not a Base token address." },
    });
    renderPage();
    const field = await followField();
    fireEvent.change(field, { target: { value: PASTED } });
    fireEvent.click(screen.getByRole("button", { name: "Follow" }));
    expect((await screen.findByTestId("watchlist-add-refusal")).textContent).toBe("That is not a Base token address.");
    expect(alerts.editWatchlist).toHaveBeenCalledWith({ action: "add", chain: "base", tokenAddress: PASTED });
    // A pasted address is followed as it is: nothing is searched.
    expect(alerts.searchTokens).not.toHaveBeenCalled();
  });

  it("searches a typed ticker on the chosen chain and follows the picked token by its address", async () => {
    alerts.searchTokens.mockResolvedValue({
      ok: true,
      data: { ok: true, chain: "base", query: "BRETT", source: "chain_search", tokens: [BRETT_HIT, COPYCAT_HIT] },
    });
    alerts.editWatchlist.mockResolvedValue({ ok: true, data: { ok: true, action: "add", item: SNAPSHOT.items[0], created: true } });
    renderPage();
    const field = await followField();
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "BRETT" } });
    // A ticker alone is not an address: Follow waits for a pick.
    expect(screen.getByRole("button", { name: "Follow" })).toHaveProperty("disabled", true);
    const options = await screen.findAllByTestId("watchlist-token-option");
    expect(alerts.searchTokens).toHaveBeenCalledWith({ chain: "base", query: "BRETT" });
    expect(options).toHaveLength(2);
    expect(options[0]?.textContent).toContain("0x532f…42E4");
    expect(options[0]?.textContent).toContain("$222k 24h volume · 14 pools");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByTestId("watchlist-add-picked").textContent).toContain("BRETT on Base");
    fireEvent.click(screen.getByRole("button", { name: "Follow" }));
    await waitFor(() =>
      expect(alerts.editWatchlist).toHaveBeenCalledWith({
        action: "add",
        chain: "base",
        tokenAddress: BRETT_HIT.address,
        label: "BRETT",
      }),
    );
  });

  it("says so when nothing on the chain matches", async () => {
    alerts.searchTokens.mockResolvedValue({
      ok: true,
      data: { ok: true, chain: "base", query: "ZZZQ", source: "chain_search", tokens: [] },
    });
    renderPage();
    const field = await followField();
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "ZZZQ" } });
    await waitFor(() =>
      expect(screen.getByTestId("watchlist-token-status").textContent).toBe(
        'No Base token matches "ZZZQ". Paste its address instead.',
      ),
    );
  });

  it("sets an alert from a row with the token's identity", async () => {
    alerts.setPriceAlert.mockResolvedValue({ ok: true, data: { ok: true, status: "created", alert: alert({}), price: "3500.25", quoteAsset: "USD", priceUsd: "3500.25" } });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /^Set alert for WETH/ }));
    fireEvent.change(screen.getByTestId("watchlist-alert-value"), { target: { value: "4200" } });
    fireEvent.click(within(screen.getByTestId("watchlist-alert-form")).getByRole("button", { name: "Set alert" }));
    await waitFor(() => expect(alerts.setPriceAlert).toHaveBeenCalled());
    expect(alerts.setPriceAlert).toHaveBeenCalledWith({
      chain: "base",
      tokenAddress: WETH,
      condition: "above",
      value: "4200",
      label: "WETH",
    });
  });

  it("names where an active alert came from and cancels it", async () => {
    alerts.cancelPriceAlert.mockResolvedValue({ ok: true, data: { ok: true, alert: alert({ status: "cancelled" }) } });
    renderPage();
    const row = await screen.findByTestId("watchlist-active-row");
    expect(row.textContent).toContain("WETH on Base, above $4000");
    expect(row.textContent).toContain("Set from chat");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(alerts.cancelPriceAlert).toHaveBeenCalledWith({ alertId: ACTIVE_ID }));
  });

  it("shows a fired alert with its sentence and clears it", async () => {
    alerts.acknowledgeFired.mockResolvedValue({ ok: true, data: { ok: true, acknowledged: 1, cleared: 1 } });
    renderPage();
    const row = await screen.findByTestId("watchlist-fired-row");
    expect(row.textContent).toContain("WETH on Base fell 5%, at $3325.2.");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(alerts.acknowledgeFired).toHaveBeenCalledWith({ alertIds: [FIRED_ID], clear: true }));
  });

  it("puts the fired time under the words and states the price once", async () => {
    renderPage();
    const row = await screen.findByTestId("watchlist-fired-row");
    const text = row.textContent ?? "";
    expect(text.split("3325.2")).toHaveLength(2);
    const time = within(row).getByTestId("watchlist-fired-time");
    expect(time.textContent).toBe("12:00 UTC, 24 Oct");
    // The sentence and the time share one text block, the time after the words.
    const block = time.parentElement;
    expect(block?.className).toContain("vex-mk__fired");
    expect(block?.firstElementChild?.textContent).toBe("WETH on Base fell 5%, at $3325.2.");
    expect(block?.lastElementChild).toBe(time);
  });

  it("draws the follow and alert fields as the kit Input, figures in mono", async () => {
    renderPage();
    const token = await followField();
    fireEvent.click(screen.getByRole("button", { name: /^Set alert for WETH/ }));
    const value = screen.getByTestId("watchlist-alert-value");
    const note = screen.getByLabelText("Note (optional)");
    for (const field of [token, value, note]) {
      expect(field.className).toContain("border-line-input");
      expect(field.className).toContain("h-10");
    }
    expect(token.className).toContain("font-mono");
    expect(value.className).toContain("font-mono");
    // The combobox keeps its role and list wiring through the primitive.
    expect(token.getAttribute("role")).toBe("combobox");
    expect(token.getAttribute("aria-autocomplete")).toBe("list");
  });

  it("says what an alert is not", async () => {
    renderPage();
    expect((await screen.findByTestId("watchlist-footnote")).textContent).toContain("it never trades");
  });
});

describe("WatchlistPage - a row key that fails says so", () => {
  const IPC_ERROR = {
    ok: false,
    error: {
      code: "internal.unexpected",
      domain: "alerts",
      message: "The alerts store could not be reached.",
      retryable: true,
      userActionable: false,
      redacted: true,
      correlationId: "11111111-1111-4111-8111-111111111111",
    },
  };

  it("Remove shows the engine's refusal under the row, keeps the row and frees the key", async () => {
    alerts.editWatchlist.mockResolvedValue({
      ok: true,
      data: { ok: false, reason: "not_found", message: "WETH on Base is not on your watchlist." },
    });
    renderPage();
    const row = await screen.findByTestId("watchlist-row");
    const more = within(row).getByRole("button", { name: "More for WETH" });
    removeFromMenu(row);
    const line = await within(row).findByTestId("watchlist-row-error");
    expect(line.getAttribute("role")).toBe("alert");
    expect(line.textContent).toBe("WETH on Base is not on your watchlist.");
    expect(line.querySelector("[data-s='error']")).not.toBeNull();
    expect(more.getAttribute("aria-busy")).toBe("false");
    expect(screen.getByTestId("watchlist-row")).toBe(row);
    expect(alerts.getWatchlist).toHaveBeenCalledTimes(1);
  });

  it("Cancel that rejects re-enables the key and says it could not cancel", async () => {
    alerts.cancelPriceAlert.mockRejectedValue(new Error("bridge gone"));
    renderPage();
    const row = await screen.findByTestId("watchlist-active-row");
    const cancel = within(row).getByRole("button", { name: "Cancel" });
    fireEvent.click(cancel);
    expect(cancel).toHaveProperty("disabled", true);
    expect((await screen.findByTestId("watchlist-active-error")).textContent).toBe(
      "Couldn't cancel the WETH alert. Try again.",
    );
    expect(cancel).toHaveProperty("disabled", false);
    expect(screen.getByTestId("watchlist-active-row")).toBeTruthy();
  });

  it("Clear and Clear all show an IPC failure by its message and keep the fired row", async () => {
    alerts.acknowledgeFired.mockResolvedValue(IPC_ERROR);
    renderPage();
    const row = await screen.findByTestId("watchlist-fired-row");
    fireEvent.click(within(row).getByRole("button", { name: "Clear" }));
    expect((await screen.findByTestId("watchlist-fired-row-error")).textContent).toBe(
      "The alerts store could not be reached.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect((await screen.findByTestId("watchlist-fired-error")).textContent).toBe(
      "The alerts store could not be reached.",
    );
    expect(screen.getByRole("button", { name: "Clear all" })).toHaveProperty("disabled", false);
    expect(screen.getByTestId("watchlist-fired-row")).toBeTruthy();
  });

  it("a Remove that goes through refreshes the list", async () => {
    alerts.editWatchlist.mockResolvedValue({ ok: true, data: { ok: true, action: "remove", assetKey: `base:${WETH}` } });
    renderPage();
    removeFromMenu(await screen.findByTestId("watchlist-row"));
    await waitFor(() => expect(alerts.getWatchlist).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("watchlist-row-error")).toBeNull();
  });
});

describe("WatchlistPage - H3 rows (H3-DESKTOP.md sections 2.2 and 4.9)", () => {
  it("colours the 24 hour change as a trading value, by its sign, and nothing else in the row", async () => {
    renderPage();
    await screen.findByText("$3500.25");
    expect(screen.getByTestId("watchlist-change").getAttribute("data-trade")).toBe("down");
    expect(screen.getByTestId("watchlist-price").hasAttribute("data-trade")).toBe(false);
  });

  it("ends an armed alert in an ink WAITING mark and a fired one in a green mark", async () => {
    renderPage();
    const active = await screen.findByTestId("watchlist-active-row");
    expect(active.querySelector(".vex-status-mark")?.getAttribute("data-status")).toBe("waiting");
    expect(active.querySelector(".vex-status-mark")?.textContent).toBe("Waiting");
    const fired = screen.getByTestId("watchlist-fired-row");
    expect(fired.querySelector(".vex-status-mark")?.getAttribute("data-status")).toBe("filled");
  });
});

describe("WatchlistPage - Cloud's built watchlist as the plate (owner decision 2026-11-09)", () => {
  it("carries each list's count in its head", async () => {
    renderPage();
    await screen.findByText("$3500.25");
    const following = screen.getByRole("region", { name: "Followed tokens" });
    expect(within(following).getByTestId("watchlist-counts").textContent).toBe("1 of 30");
    const alertsRegion = screen.getByRole("region", { name: "Alerts" });
    expect(within(alertsRegion).getByTestId("watchlist-alert-counts").textContent).toBe("1 of 20 waiting");
  });

  it("stands the follow form in Following, under the rows, once its key opens it", async () => {
    renderPage();
    await screen.findByText("$3500.25");
    expect(screen.queryByTestId("watchlist-add")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Follow a token" }));
    const following = screen.getByRole("region", { name: "Followed tokens" });
    const form = within(following).getByTestId("watchlist-add");
    const row = within(following).getByTestId("watchlist-row");
    expect(row.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps the rows when a refresh fails, says so and Retry reads again", async () => {
    const client = renderPage();
    await screen.findByText("$3500.25");
    alerts.getWatchlist.mockResolvedValue({
      ok: false,
      error: {
        code: "internal.unexpected",
        domain: "alerts",
        message: "boom",
        retryable: true,
        userActionable: false,
        redacted: true,
        correlationId: "11111111-1111-4111-8111-111111111111",
      },
    });
    await act(async () => {
      await client.refetchQueries();
    });
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't refresh your watchlist.");
    expect(screen.getByText("$3500.25")).toBeTruthy();
    alerts.getWatchlist.mockResolvedValue({ ok: true, data: SNAPSHOT });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});

describe("WatchlistPage - what fires while it is open", () => {
  it("says the sentence politely in place of a toast", async () => {
    renderPage();
    await screen.findByText("$3500.25");
    act(() => announceOnWatchlist("WETH on Base rose 5%, at $3680."));
    const said = screen.getByTestId("watchlist-announcer");
    expect(said.getAttribute("aria-live")).toBe("polite");
    expect(said.textContent).toBe("WETH on Base rose 5%, at $3680.");
  });
});

describe("WatchlistPage - the first read", () => {
  it("is the word over three cover rows, never a figure", () => {
    alerts.getWatchlist.mockReturnValue(new Promise(() => undefined));
    renderPage();
    const status = screen.getByRole("status", { name: "Reading your watchlist…" });
    expect(status.querySelectorAll("[data-vex-cover-rows] > li")).toHaveLength(3);
    expect(screen.queryByText(/\$/)).toBeNull();
  });
});

describe("WatchlistScreen - the frame", () => {
  it("names itself, leads with what an alert is, and stamps its row with the time the engine priced the list", async () => {
    const { WatchlistScreen } = await import("../screens/WatchlistScreen.js");
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <WatchlistScreen origin={null} onClose={() => undefined} />
      </QueryClientProvider>,
    );
    await screen.findByText("$3500.25");
    const local = new Date(NOW);
    const clock = `${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`;
    expect(document.querySelector('[data-vex-area="page-updated"]')?.textContent).toBe(`Updated ${clock}`);
    expect(document.querySelector("[data-vex-chapter]")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Watchlist" }).className).toBe("vex-pg-title");
    expect(screen.getByText(WATCHLIST_LEAD).className).toBe("vex-pg-lead");
  });
});

describe("WatchlistPage - Lighter markets", () => {
  const BTC_RHC: WatchlistItemDto = {
    assetKey: "lighter:rhc:1",
    assetKind: "lighter_perp",
    chain: "rhc",
    address: "1",
    label: "BTC",
    quoteAsset: "USDG",
    bundleSize: null,
    createdAt: NOW,
    quote: { source: "lighter", price: "90100.5", quoteAsset: "USDG", priceKind: "mark", change24hPct: 0.42, marketId: 1 },
    priceStatus: "priced",
  };
  const PEPE_CORE: WatchlistItemDto = {
    ...BTC_RHC,
    assetKey: "lighter:core:4",
    chain: "core",
    address: "4",
    label: "1000PEPE",
    quoteAsset: "USDC",
    bundleSize: 1000,
    quote: { source: "lighter", price: "0.0036", quoteAsset: "USDC", priceKind: "mark", change24hPct: -2.1, marketId: 4 },
  };
  const ETH_SPOT: WatchlistItemDto = {
    ...BTC_RHC,
    assetKey: "lighter:core:2048",
    assetKind: "lighter_spot",
    chain: "core",
    address: "2048",
    label: "ETH/USDC",
    quoteAsset: "USDC",
    quote: null,
    priceStatus: "unavailable",
  };
  const FIRED_BTC = alert({
    id: "8b3e4c6a-0d5f-4e7a-9b32-3c4d5e6f7081",
    assetKind: "lighter_perp",
    chain: "rhc",
    address: "1",
    assetKey: "lighter:rhc:1",
    label: "BTC",
    quoteAsset: "USDG",
    condition: "above",
    value: "100000",
    status: "triggered",
    triggeredAt: NOW,
    triggeredPrice: "100012.5",
  });

  beforeEach(() => {
    alerts.getWatchlist.mockResolvedValue({
      ok: true,
      data: { ...SNAPSHOT, items: [...SNAPSHOT.items, BTC_RHC, PEPE_CORE, ETH_SPOT], firedAlerts: [FIRED_BTC] },
    });
  });

  it("reads a market's venue, environment, product and price kind, in its quote asset", async () => {
    renderPage();
    expect(await screen.findByText("90100.5 USDG")).toBeTruthy();
    const subs = screen.getAllByTestId("watchlist-row-sub").map((node) => node.textContent);
    expect(subs).toEqual([
      "Base · uniswap",
      "Lighter · RHC · Perp, mark price",
      "Lighter · Core · Perp, mark price · per 1,000 PEPE",
      "Lighter · Core · Spot, last trade",
    ]);
    expect(screen.getByText("0.0036 USDC")).toBeTruthy();
    expect(screen.getByText("Price unavailable")).toBeTruthy();
    expect(screen.queryByText("$90100.5")).toBeNull();
  });

  it("shows a fired Lighter alert in its quote asset, never with a dollar sign", async () => {
    renderPage();
    const fired = await screen.findAllByTestId("watchlist-fired-row");
    const text = fired.map((row) => row.textContent ?? "").join(" ");
    expect(text).toContain("BTC perp on Lighter RHC went above 100000 USDG, at 100012.5 USDG.");
    expect(text).not.toContain("$100012.5");
  });

  it("sets an alert on a Lighter market in its quote asset, stating a bundled market's unit", async () => {
    alerts.setPriceAlert.mockResolvedValue({
      ok: true,
      data: { ok: true, status: "created", alert: FIRED_BTC, price: "0.0036", quoteAsset: "USDC" },
    });
    renderPage();
    const row = (await screen.findAllByTestId("watchlist-row")).find((node) => node.getAttribute("data-asset-key") === "lighter:core:4");
    if (row === undefined) throw new Error("no 1000PEPE row");
    fireEvent.click(within(row).getByRole("button", { name: /^Set alert for / }));
    const form = screen.getByTestId("watchlist-alert-form");
    expect(within(form).getByText("Price (USDC)")).toBeTruthy();
    const value = screen.getByTestId("watchlist-alert-value");
    expect(value.getAttribute("placeholder")).toBe("USDC price, now 0.0036");
    expect(screen.getByTestId("watchlist-alert-unit").textContent).toBe("The price is per 1,000 PEPE, as 1000PEPE is quoted on Lighter.");
    fireEvent.change(value, { target: { value: "0.0035" } });
    fireEvent.click(within(form).getByRole("button", { name: "Set alert" }));
    await waitFor(() =>
      expect(alerts.setPriceAlert).toHaveBeenCalledWith({
        venue: "lighter",
        environment: "core",
        market: "1000PEPE",
        condition: "above",
        value: "0.0035",
      }),
    );
  });

  it("drops the price label and the unit for a percentage", async () => {
    renderPage();
    const row = (await screen.findAllByTestId("watchlist-row")).find((node) => node.getAttribute("data-asset-key") === "lighter:core:4");
    if (row === undefined) throw new Error("no 1000PEPE row");
    fireEvent.click(within(row).getByRole("button", { name: /^Set alert for / }));
    fireEvent.click(screen.getByRole("combobox", { name: "When" }));
    fireEvent.click(screen.getByRole("option", { name: "Rises by %" }));
    expect(within(screen.getByTestId("watchlist-alert-form")).getByText("Value")).toBeTruthy();
    expect(screen.queryByTestId("watchlist-alert-unit")).toBeNull();
    expect(screen.getByTestId("watchlist-alert-value").getAttribute("placeholder")).toBe("Percent, e.g. 5");
  });

  it("says what a Lighter outage means for its alerts", async () => {
    renderPage();
    const foot = (await screen.findByTestId("watchlist-footnote")).textContent ?? "";
    expect(foot).toContain("mark price on perps and the last trade on spot");
    expect(foot).toContain("not USD");
    expect(foot).toContain("while Lighter is down");
  });
});

describe("WatchlistPage - follow a Lighter market", () => {
  function market(marketId: number, symbol: string, marketType: "perp" | "spot", status: "active" | "inactive", quoteVolume: number) {
    return {
      marketId,
      symbol,
      marketType,
      status,
      baseAssetId: 1,
      quoteAssetId: 3,
      minBaseAmount: "0.001",
      minQuoteAmount: "10",
      orderQuoteLimit: "1000000",
      decimals: { size: 4, price: 2, quote: 6 },
      fees: { maker: "0", taker: "0", makerEnabled: false, takerEnabled: false, integratorMaker: null, integratorTaker: null },
      activity24h: { tradesCount: 10, quoteVolume },
    };
  }
  const listMarkets = vi.fn();

  beforeEach(() => {
    listMarkets.mockReset();
    // The desk's channel returns a cancellable invocation, not a bare promise.
    listMarkets.mockImplementation(({ environment }: { environment: "core" | "rhc" }) => ({
      cancel: () => undefined,
      promise: Promise.resolve({
        ok: true,
        data: {
          environment,
          retrievedAt: 1,
          markets: [
            market(1, "BTC", "perp", "active", 900),
            market(2, "BTCX", "perp", "inactive", 5),
            market(0, "ETH", "perp", "active", 800),
            market(2048, "ETH/USDG", "spot", "active", 100),
          ],
        },
      }),
    }));
    Object.defineProperty(window, "vex", { value: { alerts, lighterTrading: { listMarkets } }, configurable: true, writable: true });
  });

  it("switches to Lighter, picks an environment and an active market, and follows it by symbol", async () => {
    alerts.editWatchlist.mockResolvedValue({ ok: true, data: { ok: true, action: "add", item: SNAPSHOT.items[0], created: true } });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Follow a token" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Venue" }));
    fireEvent.click(screen.getByRole("option", { name: "Lighter market" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Environment" }));
    fireEvent.click(screen.getByRole("option", { name: "RHC (USDG)" }));
    const field = screen.getByTestId("watchlist-add-market");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "bt" } });
    expect(screen.getByRole("button", { name: "Follow" })).toHaveProperty("disabled", true);
    const options = await screen.findAllByTestId("watchlist-market-option");
    expect(listMarkets).toHaveBeenCalledWith({ environment: "rhc" });
    // The inactive market is not offered.
    expect(options.map((option) => option.textContent)).toEqual(["BTCPerp"]);
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByTestId("watchlist-add-picked").textContent).toContain("BTC perp on Lighter RHC");
    fireEvent.click(screen.getByRole("button", { name: "Follow" }));
    await waitFor(() =>
      expect(alerts.editWatchlist).toHaveBeenCalledWith({ action: "add", venue: "lighter", environment: "rhc", market: "BTC" }),
    );
  });

  it("lists spot markets too, and shows a refusal by name", async () => {
    alerts.editWatchlist.mockResolvedValue({ ok: true, data: { ok: false, reason: "market_inactive", message: "ETH/USDG on Lighter RHC is not active." } });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Follow a token" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Venue" }));
    fireEvent.click(screen.getByRole("option", { name: "Lighter market" }));
    const field = screen.getByTestId("watchlist-add-market");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "eth" } });
    const options = await screen.findAllByTestId("watchlist-market-option");
    expect(listMarkets).toHaveBeenCalledWith({ environment: "core" });
    expect(options.map((option) => option.textContent)).toEqual(["ETHPerp", "ETH/USDGSpot"]);
    fireEvent.mouseDown(options[1] as HTMLElement);
    fireEvent.click(screen.getByRole("button", { name: "Follow" }));
    expect((await screen.findByTestId("watchlist-add-refusal")).textContent).toBe("ETH/USDG on Lighter RHC is not active.");
  });
});

describe("WatchlistScreen - followed wallets", () => {
  it("shows the Followed wallets section when the bridge is there", async () => {
    const followedWallets = {
      list: vi.fn(async () => ({
        ok: true,
        data: { wallets: [], chains: { available: [], unavailable: [] }, limits: { wallets: 10, labelChars: 40 }, unacknowledged: [] },
      })),
      onActivity: vi.fn(() => () => undefined),
    };
    Object.defineProperty(window, "vex", { value: { alerts, followedWallets }, configurable: true, writable: true });
    renderPage();
    expect(await screen.findByTestId("followed-wallets-empty")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Followed wallets" })).toBeTruthy();
  });
});

describe("WatchlistPage - the calm one-column layout (owner decision 2026-12-13)", () => {
  it("orders Following, Followed wallets and Alerts in one column, with no framed box", async () => {
    renderPage();
    await screen.findByText("$3500.25");
    const page = screen.getByTestId("watchlist-page");
    expect(page.className).toContain("vex-wl");
    expect(page.querySelector(".vex-mk__cols")).toBeNull();
    expect(page.querySelector(".vex-mk__box")).toBeNull();
    const sections = Array.from(page.querySelectorAll(":scope > section")).map((s) => s.getAttribute("aria-label"));
    expect(sections).toEqual(["Followed tokens", "Alerts"]);
  });

  it("draws a row as the mark, the bold ticker over one muted line that never wraps, then the price and the change", async () => {
    renderPage();
    const row = await screen.findByTestId("watchlist-row");
    expect(row.tagName).toBe("LI");
    const open = within(row).getByTestId("watchlist-row-open");
    expect(open.tagName).toBe("BUTTON");
    expect(open.getAttribute("aria-label")).toBe("WETH, $3500.25, -1.25% over 24 hours");
    expect(open.querySelector(".vex-wl__mark")?.textContent).toBe("W");
    expect(open.querySelector(".vex-wl__tk")?.textContent).toBe("WETH");
    const sub = within(row).getByTestId("watchlist-row-sub");
    expect(sub.className).toBe("vex-wl__sub");
    expect(sub.getAttribute("title")).toBe("Base · uniswap");
    const order = Array.from(open.querySelectorAll(".vex-wl__fig > span")).map((n) => n.getAttribute("data-testid"));
    expect(order).toEqual(["watchlist-price", "watchlist-change"]);
  });

  it("ends a row in a bell named Set alert for the token, with its alert count, and a More menu with Remove", async () => {
    renderPage();
    const row = await screen.findByTestId("watchlist-row");
    const bell = within(row).getByRole("button", { name: "Set alert for WETH, 1 set" });
    expect(bell.querySelector(".vex-wl__bell-n")?.textContent).toBe("1");
    expect(bell.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(bell);
    expect(bell.getAttribute("aria-expanded")).toBe("true");
    expect(within(row).getByTestId("watchlist-alert-form")).toBeTruthy();
    const more = within(row).getByRole("button", { name: "More for WETH" });
    expect(more.getAttribute("aria-haspopup")).toBe("menu");
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Remove"]);
  });

  it("shows a token's alerts under its row as small lines, each with Remove", async () => {
    alerts.cancelPriceAlert.mockResolvedValue({ ok: true, data: { ok: true, alert: alert({ status: "cancelled" }) } });
    renderPage();
    const row = await screen.findByTestId("watchlist-row");
    const line = within(row).getByTestId("watchlist-inline-alert");
    expect(line.textContent).toBe("Alert above $4000·Remove");
    fireEvent.click(within(line).getByRole("button", { name: "Remove the alert: Alert above $4000" }));
    await waitFor(() => expect(alerts.cancelPriceAlert).toHaveBeenCalledWith({ alertId: ACTIVE_ID }));
  });

  it("opens the shared token modal from a row click, fed from the watchlist, with In watchlist and Remove", async () => {
    alerts.editWatchlist.mockResolvedValue({ ok: true, data: { ok: true, action: "remove", assetKey: `base:${WETH}` } });
    renderPage();
    const open = await screen.findByTestId("watchlist-row-open");
    fireEvent.click(open);
    const dialog = screen.getByTestId("token-detail");
    expect(dialog.hasAttribute("open")).toBe(true);
    const inside = within(dialog);
    expect(inside.getByTestId("token-detail-ticker").textContent).toBe("WETH");
    expect(inside.getByTestId("token-detail-source").textContent).toBe("Base · uniswap");
    expect(inside.getByTestId("token-detail-price").textContent).toBe("Last price$3500.25");
    expect(inside.getByTestId("token-detail-change").textContent).toBe("24h change-1.25%");
    expect(inside.queryByTestId("token-detail-volume")).toBeNull();
    expect(inside.queryByTestId("token-detail-lookup")).toBeNull();
    expect(inside.getByTestId("token-detail-watch").textContent).toBe("In watchlist");
    await act(async () => {
      fireEvent.click(inside.getByRole("button", { name: "Remove" }));
    });
    expect(alerts.editWatchlist).toHaveBeenCalledWith({ action: "remove", assetKey: `base:${WETH}` });
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(dialog.hasAttribute("open")).toBe(false);
    expect(document.activeElement).toBe(open);
  });

  it("opens no modal from the bell or the More key", async () => {
    renderPage();
    const row = await screen.findByTestId("watchlist-row");
    fireEvent.click(within(row).getByRole("button", { name: /^Set alert for WETH/ }));
    fireEvent.click(within(row).getByRole("button", { name: "More for WETH" }));
    expect(screen.getByTestId("token-detail").hasAttribute("open")).toBe(false);
  });

  it("draws no Alerts section when nothing waits or fired", async () => {
    alerts.getWatchlist.mockResolvedValue({ ok: true, data: { ...SNAPSHOT, activeAlerts: [], firedAlerts: [] } });
    renderPage();
    await screen.findByText("$3500.25");
    expect(screen.queryByTestId("watchlist-alerts")).toBeNull();
    expect(screen.queryByText("No alerts set.")).toBeNull();
    expect(screen.getByRole("button", { name: "Set alert for WETH" })).toBeTruthy();
  });

  it("writes a tiny price with its zero count, the exact decimal in its title", async () => {
    const tiny = { ...SNAPSHOT.items[0], quote: { source: "dex" as const, price: "0.00000004428", quoteAsset: "USD" as const, priceKind: "dex" as const, priceUsd: "0.00000004428", change24hPct: 3.1, pairAddress: "0xpool", dexId: "uniswap" } };
    alerts.getWatchlist.mockResolvedValue({ ok: true, data: { ...SNAPSHOT, items: [tiny] } });
    renderPage();
    const price = await screen.findByTestId("watchlist-price");
    expect(price.textContent).toBe("$0.0₇4428");
    expect(price.getAttribute("title")).toBe("$0.00000004428");
  });

  it("folds the follow form: one quiet key opens and closes it in place", async () => {
    renderPage();
    const key = await screen.findByRole("button", { name: "Follow a token" });
    expect(key.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("watchlist-add")).toBeNull();
    fireEvent.click(key);
    expect(key.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Follow" }).getAttribute("data-vex-button")).toBe("primary");
    fireEvent.click(key);
    expect(screen.queryByTestId("watchlist-add")).toBeNull();
  });

  it("says one footnote line and keeps the full words behind How this works", async () => {
    renderPage();
    expect((await screen.findByTestId("watchlist-footline")).textContent).toBe(
      "Prices from DexScreener, checked every 30 seconds. Alerts only tell you; they never trade.",
    );
    const how = screen.getByTestId("watchlist-how");
    expect(how.tagName).toBe("DETAILS");
    expect(how.hasAttribute("open")).toBe(false);
    expect(within(how).getByText("How this works").tagName).toBe("SUMMARY");
    expect(within(how).getByTestId("watchlist-footnote").textContent).toContain("while Lighter is down");
    expect(within(how).getByTestId("followed-wallets-privacy").textContent).toContain("only with that chain's own explorer or RPC");
  });
});
