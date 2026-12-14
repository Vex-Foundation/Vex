/**
 * The first Full-access confirmation (H3-DESKTOP.md section 4.27), through
 * the new-session sheet: Full access before the limits were ever confirmed
 * shows "Spending limits for Full access"; Cancel stays Restricted; "Use
 * these limits" confirms (re-auth when the values widen) and only then is
 * Full access chosen; confirmed limits go straight through; unread limits
 * hold it; and a Full-access create cannot skip it.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Result } from "@shared/ipc/result.js";
import type { SessionCreateInput } from "@shared/schemas/sessions.js";
import type { SpendLimitsView, UpdateSpendLimitsInput } from "@shared/schemas/spend-limits.js";
import { installSpendBridge, LIMITS, okView, refusal, TOUCH_OFF, TOUCH_READY, type SpendBridge } from "./spend-bridge.js";

const createMutateAsync = vi.fn<(input: SessionCreateInput) => Promise<unknown>>(async () => ({
  ok: true,
  data: { id: "s1" },
}));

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
  createMutateAsync.mockReset();
  createMutateAsync.mockImplementation(async () => ({ ok: true, data: { id: "s1" } }));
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

/**
 * Main has the last word (owner decision, 2026-12-14): it refuses to make
 * anything Full access before the limits were confirmed. When it answers
 * `spend.confirmation_required` although this window believed them
 * confirmed (another window, a read not caught up), the confirmation opens
 * instead of an error, and the same create goes again only once it is
 * written.
 */
describe("main's spend.confirmation_required", () => {
  const MAIN_REFUSES = {
    ok: false,
    error: {
      code: "spend.confirmation_required",
      domain: "internal",
      message: "Confirm your spending limits before choosing Full access. Nothing was changed.",
      retryable: false,
      userActionable: true,
      redacted: true,
      correlationId: "test",
      details: { reason: "unconfirmed" },
    },
  };

  async function createFullSession(): Promise<void> {
    // This window read the limits as confirmed, so Full access goes straight through.
    bridge.setView(LIMITS);
    renderSheet();
    await limitsRead();
    fireEvent.change(el<HTMLInputElement>("#vex-session-name"), { target: { value: "Desk run" } });
    fireEvent.click(full());
    expect(full().checked).toBe(true);
    // Main knows better: the limits were never confirmed.
    bridge.setView(UNCONFIRMED);
    createMutateAsync.mockResolvedValueOnce(MAIN_REFUSES);
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(createMutateAsync).toHaveBeenCalledTimes(1));
  }

  it("opens the confirmation instead of an error, reading the limits again", async () => {
    await createFullSession();
    const dialog = await confirmation();
    expect(dialog.textContent).toContain("Spending limits for Full access");
    expect(screen.queryByText(MAIN_REFUSES.error.message)).toBeNull();
    // Read again, so the form shows what main holds.
    expect(bridge.getSpendLimits.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("sends the same create again once the limits are confirmed", async () => {
    bridge.updateSpendLimits.mockImplementation(
      confirmedBy({ ...UNCONFIRMED, confirmedAt: "2026-12-14T10:00:00.000Z", revision: 4 }),
    );
    await createFullSession();
    const dialog = await confirmation();
    fireEvent.click(el("[data-vex-spend-full-access-use]", dialog));
    await waitFor(() => expect(createMutateAsync).toHaveBeenCalledTimes(2));
    expect(bridge.updateSpendLimits).toHaveBeenCalledWith({
      perTradeUsd: 100,
      dailyUsd: 500,
      expectedRevision: 3,
      confirm: true,
    });
    const [first] = createMutateAsync.mock.calls[0] ?? [];
    const [second] = createMutateAsync.mock.calls[1] ?? [];
    expect(first).toMatchObject({ mode: "agent", name: "Desk run", permission: "full" });
    expect(second).toEqual(first);
  });

  it("Cancel sends nothing again and shows no error", async () => {
    await createFullSession();
    const dialog = await confirmation();
    fireEvent.click(el("[data-vex-spend-full-access-cancel]", dialog));
    await waitFor(() => expect(document.querySelector('[data-vex-spend-full-access="open"]')).toBeNull());
    expect(createMutateAsync).toHaveBeenCalledTimes(1);
    expect(bridge.updateSpendLimits).not.toHaveBeenCalled();
    expect(screen.queryByText(MAIN_REFUSES.error.message)).toBeNull();
  });

  it("any other refusal is still shown as before", async () => {
    bridge.setView(LIMITS);
    renderSheet();
    await limitsRead();
    fireEvent.change(el<HTMLInputElement>("#vex-session-name"), { target: { value: "Desk run" } });
    createMutateAsync.mockResolvedValueOnce({
      ok: false,
      error: { ...MAIN_REFUSES.error, code: "internal.unexpected", message: "Unable to complete the session operation." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(screen.getByText("Unable to complete the session operation.")).not.toBeNull());
    expect(document.querySelector('[data-vex-spend-full-access="open"]')).toBeNull();
  });
});

describe("Confirm it's you with the silent touch: a Cancel is final", () => {
  const CONFIRMED: SpendLimitsView = { ...UNCONFIRMED, perTradeUsd: 300, confirmedAt: "2026-12-14T10:00:00.000Z", revision: 4 };
  const ACK = { ok: true, data: {} };
  const STOPPED = refusal("spend.reauth_failed", "Touch ID was cancelled.", { details: { reason: "biometric_cancelled" } });
  let touches: Array<(result: Result<SpendLimitsView>) => void>;
  let cancelEmbedded: ReturnType<typeof vi.fn<(input?: unknown) => Promise<typeof ACK>>>;
  let rect: { readonly mockRestore: () => void };

  beforeEach(() => {
    touches = [];
    cancelEmbedded = vi.fn(async () => ACK);
    bridge = installSpendBridge(UNCONFIRMED, TOUCH_READY, {
      biometricUnlock: { unlockEmbedded: vi.fn(), moveEmbedded: vi.fn(async () => ACK), cancelEmbedded },
    });
    // Widening first; every silent touch is held until the test answers it.
    bridge.updateSpendLimits.mockImplementation((input) => {
      if (input.reauth === undefined) return Promise.resolve(refusal("spend.reauth_required"));
      if (input.reauth.kind === "biometric") {
        return new Promise((resolve) => {
          touches.push(resolve);
        });
      }
      bridge.setView(CONFIRMED);
      return Promise.resolve(okView(CONFIRMED));
    });
    rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(900, 512, 56, 40));
  });

  afterEach(() => {
    rect.mockRestore();
  });

  async function reauthListening(): Promise<HTMLElement> {
    const dialog = await confirmation();
    fireEvent.change(el('[data-vex-spend-amount="perTrade"] input[inputmode="decimal"]', dialog), {
      target: { value: "300" },
    });
    fireEvent.click(el("[data-vex-spend-full-access-use]", dialog));
    const reauth = await waitFor(() => el<HTMLElement>('[data-vex-spend-reauth="open"][open]'));
    await waitFor(() => el('[data-vex-spend-reauth-glyph="listening"]', reauth));
    await waitFor(() => expect(touches).toHaveLength(1));
    return reauth;
  }

  it("a touch that lands after Cancel never chooses Full access", async () => {
    renderSheet();
    await limitsRead();
    fireEvent.click(full());
    const reauth = await reauthListening();
    fireEvent.click(el("[data-vex-spend-reauth-cancel]", reauth));
    expect(cancelEmbedded).toHaveBeenCalledWith({ purpose: "reauth" });
    await waitFor(() => expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull());
    bridge.setView(CONFIRMED);
    act(() => {
      touches.shift()?.(okView(CONFIRMED));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(full().checked).toBe(false);
    expect(restricted().checked).toBe(true);
  });

  it("after main's confirmation_required, a touch that lands after Cancel never sends the create again", async () => {
    // This window read the limits as confirmed; main knows they were not.
    bridge.setView(LIMITS);
    renderSheet();
    await limitsRead();
    fireEvent.change(el<HTMLInputElement>("#vex-session-name"), { target: { value: "Desk run" } });
    fireEvent.click(full());
    bridge.setView(UNCONFIRMED);
    createMutateAsync.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "spend.confirmation_required",
        domain: "internal",
        message: "Confirm your spending limits before choosing Full access. Nothing was changed.",
        retryable: false,
        userActionable: true,
        redacted: true,
        correlationId: "test",
        details: { reason: "unconfirmed" },
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(createMutateAsync).toHaveBeenCalledTimes(1));
    const reauth = await reauthListening();
    fireEvent.click(el("[data-vex-spend-reauth-cancel]", reauth));
    await waitFor(() => expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull());
    bridge.setView(CONFIRMED);
    act(() => {
      touches.shift()?.(okView(CONFIRMED));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(createMutateAsync).toHaveBeenCalledTimes(1);
  });

  it("Cancel is held while Confirm stops the glyph, and nothing is created ahead of the person's Confirm", async () => {
    let stopAnswered: () => void = () => undefined;
    cancelEmbedded.mockImplementation(
      () =>
        new Promise((resolve) => {
          stopAnswered = () => {
            for (const answer of touches.splice(0)) answer(STOPPED);
            resolve(ACK);
          };
        }),
    );
    renderSheet();
    await limitsRead();
    fireEvent.click(full());
    const reauth = await reauthListening();
    fireEvent.change(el("[data-vex-spend-reauth-password]", reauth), { target: { value: SENTINEL } });
    fireEvent.click(el("[data-vex-spend-reauth-confirm]", reauth));
    await waitFor(() => expect(cancelEmbedded).toHaveBeenCalledTimes(1));
    const cancel = el<HTMLButtonElement>("[data-vex-spend-reauth-cancel]", reauth);
    expect(cancel.disabled).toBe(true);
    fireEvent.click(cancel);
    fireEvent(el("dialog[data-vex-spend-reauth]"), new Event("cancel", { cancelable: true }));
    // Still confirming: not closed, not chosen, no password sent yet.
    expect(document.querySelector('[data-vex-spend-reauth="busy"]')).not.toBeNull();
    expect(full().checked).toBe(false);
    expect(bridge.updateSpendLimits.mock.calls.some(([input]) => input.reauth?.kind === "password")).toBe(false);
    act(() => {
      stopAnswered();
    });
    await waitFor(() => expect(full().checked).toBe(true));
    expect(document.body.innerHTML).not.toContain(SENTINEL);
  });
});
