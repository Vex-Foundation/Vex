/**
 * The first Full-access confirmation (H3-DESKTOP.md section 4.27), through
 * the new-session sheet: Full access before the limits were ever confirmed
 * shows "Spending limits for Full access"; Cancel stays Restricted; "Use
 * these limits" confirms (re-auth when the values widen) and only then is
 * Full access chosen; confirmed limits go straight through; unread limits
 * hold it; and a Full-access create cannot skip it.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpendLimitsView, UpdateSpendLimitsInput } from "@shared/schemas/spend-limits.js";
import { installSpendBridge, LIMITS, okView, refusal, TOUCH_OFF, type SpendBridge } from "./spend-bridge.js";

const createMutateAsync = vi.fn(async () => ({ ok: true, data: { id: "s1" } }));

vi.mock("../../../lib/api/sessions.js", () => ({
  useSessionModel: () => ({ data: undefined }),
  useCreateSession: () => ({ mutateAsync: createMutateAsync, isPending: false }),
}));
vi.mock("../../../lib/api/session-wallets.js", () => ({
  useAvailableWallets: () => ({ data: { ok: true, data: { evm: [], solana: [] } } }),
}));
vi.mock("../../appShell/lighterTrading/desk-session.js", () => ({
  useDeskSessionName: () => null,
}));
vi.mock("../../../stores/uiStore.js", () => ({
  useUiStore: (selector: (s: unknown) => unknown) =>
    selector({
      sessionModeFilter: "all",
      createSessionInitialTurn: null,
      completeSessionCreate: vi.fn(),
      setSigningState: vi.fn(),
      runtimeMode: "agent",
    }),
}));

const { SessionCreator } = await import("../../appShell/SessionCreator.js");

const UNCONFIRMED: SpendLimitsView = { ...LIMITS, confirmedAt: null, usedLast24hUsd: 0 };
const SENTINEL = "vex-sentinel-SPEND-FIRST-0xF00D";

let client: QueryClient;
let bridge: SpendBridge;

function renderSheet(): void {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SessionCreator open onOpenChange={() => {}} />
    </QueryClientProvider>,
  );
}

function full(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>("radio", { name: /Full access/ });
}

function restricted(): HTMLInputElement {
  return screen.getByRole<HTMLInputElement>("radio", { name: /Restricted/ });
}

function el<T extends Element>(selector: string, root: ParentNode = document): T {
  const found = root.querySelector<T>(selector);
  if (found === null) throw new Error(`${selector} not drawn`);
  return found;
}

async function confirmation(): Promise<HTMLElement> {
  return waitFor(() => el<HTMLElement>('[data-vex-spend-full-access="open"][open]'));
}

/** Wait for the limits to be read, so a choice is routed on what main said. */
async function limitsRead(): Promise<void> {
  await waitFor(() => expect(bridge.getSpendLimits).toHaveBeenCalled());
  await waitFor(() => expect(client.getQueryData(["settings", "spendLimits"])).toBeDefined());
}

function confirmedBy(next: SpendLimitsView): (input: UpdateSpendLimitsInput) => Promise<ReturnType<typeof okView>> {
  return () => {
    bridge.setView(next);
    return Promise.resolve(okView(next));
  };
}

beforeEach(() => {
  createMutateAsync.mockClear();
  bridge = installSpendBridge(UNCONFIRMED, TOUCH_OFF);
});

afterEach(() => {
  cleanup();
  client.clear();
  Reflect.deleteProperty(window, "vex");
});

describe("the first Full-access choice", () => {
  it("shows the two limits and Pause all before Full access is chosen", async () => {
    renderSheet();
    await limitsRead();
    fireEvent.click(full());
    const dialog = await confirmation();
    expect(screen.getByText("Spending limits for Full access")).not.toBeNull();
    expect(el<HTMLInputElement>('[data-vex-spend-amount="perTrade"] input[inputmode="decimal"]', dialog).value).toBe("100");
    expect(el<HTMLInputElement>('[data-vex-spend-amount="daily"] input[inputmode="decimal"]', dialog).value).toBe("500");
    expect(el("[data-vex-spend-full-access-pause]", dialog).textContent).toContain("Pause all stops Vex spending");
    // Not chosen until the limits are confirmed.
    expect(full().checked).toBe(false);
    expect(restricted().checked).toBe(true);
  });

  it("Cancel stays Restricted and writes nothing", async () => {
    renderSheet();
    await limitsRead();
    fireEvent.click(full());
    const dialog = await confirmation();
    fireEvent.click(el("[data-vex-spend-full-access-cancel]", dialog));
    await waitFor(() => expect(document.querySelector('[data-vex-spend-full-access="open"]')).toBeNull());
    expect(restricted().checked).toBe(true);
    expect(bridge.updateSpendLimits).not.toHaveBeenCalled();
  });

  it("Use these limits confirms with confirm: true, then chooses Full access", async () => {
    bridge.updateSpendLimits.mockImplementation(
      confirmedBy({ ...UNCONFIRMED, confirmedAt: "2026-12-14T10:00:00.000Z", revision: 4 }),
    );
    renderSheet();
    await limitsRead();
    fireEvent.click(full());
    const dialog = await confirmation();
    fireEvent.click(el("[data-vex-spend-full-access-use]", dialog));
    await waitFor(() => expect(full().checked).toBe(true));
    expect(bridge.updateSpendLimits).toHaveBeenCalledWith({
      perTradeUsd: 100,
      dailyUsd: 500,
      expectedRevision: 3,
      confirm: true,
    });
    await waitFor(() => expect(document.querySelector('[data-vex-spend-full-access="open"]')).toBeNull());
  });

  it("changed values that widen go through Confirm it's you, and Full access follows the password", async () => {
    bridge.updateSpendLimits
      .mockResolvedValueOnce(refusal("spend.reauth_required"))
      .mockImplementationOnce(
        confirmedBy({ ...UNCONFIRMED, perTradeUsd: 300, confirmedAt: "2026-12-14T10:00:00.000Z", revision: 4 }),
      );
    renderSheet();
    await limitsRead();
    fireEvent.click(full());
    const dialog = await confirmation();
    fireEvent.change(el('[data-vex-spend-amount="perTrade"] input[inputmode="decimal"]', dialog), {
      target: { value: "300" },
    });
    fireEvent.click(el("[data-vex-spend-full-access-use]", dialog));
    const reauth = await waitFor(() => el<HTMLElement>('[data-vex-spend-reauth="open"][open]'));
    expect(full().checked).toBe(false);
    fireEvent.change(el("[data-vex-spend-reauth-password]", reauth), { target: { value: SENTINEL } });
    fireEvent.click(el("[data-vex-spend-reauth-confirm]", reauth));
    await waitFor(() => expect(full().checked).toBe(true));
    expect(bridge.updateSpendLimits).toHaveBeenNthCalledWith(2, {
      perTradeUsd: 300,
      dailyUsd: 500,
      expectedRevision: 3,
      confirm: true,
      reauth: { kind: "password", password: SENTINEL },
    });
    expect(document.body.innerHTML).not.toContain(SENTINEL);
  });

  it("cancelling Confirm it's you stays Restricted", async () => {
    bridge.updateSpendLimits.mockResolvedValueOnce(refusal("spend.reauth_required"));
    renderSheet();
    await limitsRead();
    fireEvent.click(full());
    const dialog = await confirmation();
    fireEvent.click(el('[data-vex-spend-amount="daily"] [data-vex-spend-amount-none]', dialog));
    fireEvent.click(el("[data-vex-spend-full-access-use]", dialog));
    const reauth = await waitFor(() => el<HTMLElement>('[data-vex-spend-reauth="open"][open]'));
    fireEvent.click(el("[data-vex-spend-reauth-cancel]", reauth));
    await waitFor(() => expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull());
    expect(restricted().checked).toBe(true);
    expect(bridge.updateSpendLimits).toHaveBeenCalledWith({
      perTradeUsd: 100,
      dailyUsd: null,
      expectedRevision: 3,
      confirm: true,
    });
  });

  it("goes straight through once the limits were confirmed", async () => {
    bridge.setView(LIMITS);
    renderSheet();
    await limitsRead();
    fireEvent.click(full());
    expect(full().checked).toBe(true);
    expect(document.querySelector('[data-vex-spend-full-access="open"]')).toBeNull();
  });

  it("holds Use these limits while the limits cannot be read", async () => {
    bridge.setView(null);
    renderSheet();
    await waitFor(() => expect(bridge.getSpendLimits).toHaveBeenCalled());
    fireEvent.click(full());
    const dialog = await waitFor(() => el<HTMLElement>('[data-vex-spend-full-access="unread"][open]'));
    expect(el<HTMLButtonElement>("[data-vex-spend-full-access-use]", dialog).disabled).toBe(true);
    expect(dialog.textContent).toContain("Vex could not read your spending limits, so Full access waits.");
    expect(restricted().checked).toBe(true);
  });

  it("an Enter in the confirmation never creates the session", async () => {
    bridge.updateSpendLimits.mockResolvedValueOnce(refusal("spend.invalid", "The per-day limit is too large."));
    renderSheet();
    await limitsRead();
    fireEvent.click(full());
    const dialog = await confirmation();
    fireEvent.submit(el("form", dialog));
    await waitFor(() =>
      expect(el("[data-vex-spend-full-access-refusal]", dialog).textContent).toContain("The per-day limit is too large."),
    );
    expect(createMutateAsync).not.toHaveBeenCalled();
  });
});
