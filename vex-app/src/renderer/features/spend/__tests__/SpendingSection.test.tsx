/**
 * Settings > Spending (H3-DESKTOP.md section 4.27): every row, the edit
 * dialog, and the re-auth flows. Every change goes out first without
 * `reauth`; main decides whether it widens what Vex may spend. A narrowing
 * change lands at once; a widening one comes back `spend.reauth_required`,
 * "Confirm it's you" opens, and the same change goes again with the password
 * or the touch. A wrong password, a newer revision and `spend.invalid` each
 * say their sentence, and the password never stays anywhere.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Result } from "@shared/ipc/result.js";
import type { BiometricEmbeddedAck, BiometricEmbeddedCancelInput, BiometricEmbeddedMoveInput } from "@shared/schemas/biometric-unlock.js";
import type { SpendLimitsView, UpdateSpendLimitsInput } from "@shared/schemas/spend-limits.js";
import { SpendingSection } from "../SpendingSection.js";
import {
  installSpendBridge,
  LIMITS,
  okView,
  refusal,
  TOUCH_OFF,
  TOUCH_READY,
  type SpendBridge,
} from "./spend-bridge.js";

const SENTINEL = "vex-sentinel-SPEND-REAUTH-0xC0FFEE";

let client: QueryClient;
let bridge: SpendBridge;

function renderSection(): ReturnType<typeof render> {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SpendingSection />
    </QueryClientProvider>,
  );
}

async function rows(): Promise<HTMLElement> {
  return waitFor(() => {
    const found = document.querySelector<HTMLElement>("[data-vex-spend-rows]");
    if (found === null) throw new Error("rows not drawn yet");
    return found;
  });
}

function row(name: string): HTMLElement {
  const found = document.querySelector<HTMLElement>(`[data-vex-spend-row="${name}"]`);
  if (found === null) throw new Error(`row ${name} not drawn`);
  return found;
}

function el<T extends Element>(selector: string, root: ParentNode = document): T {
  const found = root.querySelector<T>(selector);
  if (found === null) throw new Error(`${selector} not drawn`);
  return found;
}

/** Main's answer to a write: the new view, which the next read answers too. */
function writes(next: SpendLimitsView): (input: UpdateSpendLimitsInput) => Promise<ReturnType<typeof okView>> {
  return () => {
    bridge.setView(next);
    return Promise.resolve(okView(next));
  };
}

async function openEdit(field: "perTrade" | "daily"): Promise<HTMLElement> {
  await rows();
  fireEvent.click(el(`[data-vex-spend-edit-key="${field}"]`));
  return waitFor(() => el<HTMLElement>(`[data-vex-spend-edit="${field}"][open]`));
}

function typeAmount(dialog: HTMLElement, value: string): void {
  fireEvent.change(el<HTMLInputElement>("[data-vex-spend-amount-input]", dialog), { target: { value } });
}

function save(dialog: HTMLElement): void {
  fireEvent.click(el("[data-vex-spend-edit-save]", dialog));
}

async function reauthDialog(): Promise<HTMLElement> {
  return waitFor(() => el<HTMLElement>('[data-vex-spend-reauth="open"][open]'));
}

function typePassword(dialog: HTMLElement, value: string): HTMLInputElement {
  const field = el<HTMLInputElement>("[data-vex-spend-reauth-password]", dialog);
  fireEvent.change(field, { target: { value } });
  return field;
}

beforeEach(() => {
  bridge = installSpendBridge(LIMITS, TOUCH_OFF);
});

afterEach(() => {
  cleanup();
  client.clear();
  Reflect.deleteProperty(window, "vex");
});

describe("Settings > Spending: the rows", () => {
  it("draws Per trade, Per day, Last 24 hours with its meter, and Pause all, with the status word", async () => {
    renderSection();
    await rows();
    expect(row("perTrade").textContent).toContain("Per trade");
    expect(el("[data-vex-spend-value]", row("perTrade")).textContent).toBe("$100");
    expect(el("[data-vex-spend-value]", row("daily")).textContent).toBe("$500");
    expect(el("[data-vex-spend-used]", row("used")).textContent).toBe("$320 of $500");
    const meter = el("[data-vex-spend-meter]", row("used"));
    expect(meter.getAttribute("role")).toBe("meter");
    expect(meter.getAttribute("aria-valuenow")).toBe("15");
    expect(el("[data-vex-spend-pause-switch]").getAttribute("aria-checked")).toBe("false");
    expect(el("[data-vex-settings-head-status]").textContent).toBe("$100 / $500");
    expect(screen.getByText("Vex asks you before any trade above these, and only you can change them.")).not.toBeNull();
  });

  it("says No limit for a limit that is off, and the day's use without a meter", async () => {
    bridge.setView({ ...LIMITS, dailyUsd: null });
    renderSection();
    await rows();
    expect(el("[data-vex-spend-value]", row("daily")).textContent).toBe("No limit");
    expect(el("[data-vex-spend-used]").textContent).toBe("$320, no daily limit");
    expect(document.querySelector("[data-vex-spend-meter]")).toBeNull();
    expect(el("[data-vex-settings-head-status]").textContent).toBe("$100 / No limit");
  });

  it("says Paused in the head and on the switch while Pause all is on, and Off with both limits off", async () => {
    bridge.setView({ ...LIMITS, paused: true });
    renderSection();
    await rows();
    expect(el("[data-vex-settings-head-status]").textContent).toBe("Paused");
    expect(el("[data-vex-spend-pause-switch]").getAttribute("aria-checked")).toBe("true");
    act(() => bridge.emit({ ...LIMITS, perTradeUsd: null, dailyUsd: null, revision: 4 }));
    await waitFor(() => expect(el("[data-vex-settings-head-status]").textContent).toBe("Off"));
  });

  it("follows main's broadcast without a reload", async () => {
    renderSection();
    await rows();
    act(() => bridge.emit({ ...LIMITS, usedLast24hUsd: 410 }));
    await waitFor(() => expect(el("[data-vex-spend-used]").textContent).toBe("$410 of $500"));
  });

  it("draws no guessed rows while the limits cannot be read, and reads again on Try again", async () => {
    bridge.setView(null);
    renderSection();
    await waitFor(() => el('[data-vex-spend-unread="failed"]'));
    expect(document.querySelector("[data-vex-spend-rows]")).toBeNull();
    bridge.setView(LIMITS);
    fireEvent.click(el("[data-vex-spend-retry]"));
    await rows();
  });
});

describe("Settings > Spending: changes that narrow land without re-auth", () => {
  it("lowers Per trade at once, sending no reauth", async () => {
    bridge.updateSpendLimits.mockImplementation(writes({ ...LIMITS, perTradeUsd: 50, revision: 4 }));
    renderSection();
    const dialog = await openEdit("perTrade");
    typeAmount(dialog, "50");
    save(dialog);
    await waitFor(() => expect(el("[data-vex-spend-value]", row("perTrade")).textContent).toBe("$50"));
    expect(bridge.updateSpendLimits).toHaveBeenCalledTimes(1);
    expect(bridge.updateSpendLimits).toHaveBeenCalledWith({ perTradeUsd: 50, dailyUsd: 500, expectedRevision: 3 });
    expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull();
    await waitFor(() => expect(document.querySelector('[data-vex-spend-edit="perTrade"][open]')).toBeNull());
  });

  it("pauses at once from the switch", async () => {
    bridge.setSpendPause.mockImplementation(() => {
      const next = { ...LIMITS, paused: true, revision: 4 };
      bridge.setView(next);
      return Promise.resolve(okView(next));
    });
    renderSection();
    await rows();
    fireEvent.click(el("[data-vex-spend-pause-switch]"));
    await waitFor(() => expect(el("[data-vex-spend-pause-switch]").getAttribute("aria-checked")).toBe("true"));
    expect(bridge.setSpendPause).toHaveBeenCalledWith({ paused: true, expectedRevision: 3 });
  });

  it("refuses an amount it can read as wrong before main is asked", async () => {
    renderSection();
    const dialog = await openEdit("daily");
    typeAmount(dialog, "-5");
    save(dialog);
    await waitFor(() => expect(el("[data-vex-spend-amount-error]", dialog).textContent).toBe("Enter 0 or more."));
    typeAmount(dialog, "");
    save(dialog);
    await waitFor(() =>
      expect(el("[data-vex-spend-amount-error]", dialog).textContent).toBe(
        "Enter an amount in US dollars, or choose No limit.",
      ),
    );
    expect(bridge.updateSpendLimits).not.toHaveBeenCalled();
  });

  it("shows main's spend.invalid sentence over the foot and keeps the form", async () => {
    bridge.updateSpendLimits.mockResolvedValue(refusal("spend.invalid", "The per-trade limit must be at most $1,000,000."));
    renderSection();
    const dialog = await openEdit("perTrade");
    typeAmount(dialog, "40");
    save(dialog);
    await waitFor(() =>
      expect(el("[data-vex-spend-edit-refusal]", dialog).textContent).toContain(
        "The per-trade limit must be at most $1,000,000.",
      ),
    );
    expect(dialog.hasAttribute("open")).toBe(true);
  });
});

describe("Settings > Spending: changes that widen ask who is asking", () => {
  it("raising a limit: reauth_required, then the password resends the same change with reauth", async () => {
    bridge.updateSpendLimits
      .mockResolvedValueOnce(refusal("spend.reauth_required"))
      .mockImplementationOnce(writes({ ...LIMITS, perTradeUsd: 250, revision: 4 }));
    renderSection();
    const edit = await openEdit("perTrade");
    typeAmount(edit, "250");
    save(edit);
    const dialog = await reauthDialog();
    expect(within(dialog).getByText("Confirm it's you")).not.toBeNull();
    expect(bridge.updateSpendLimits).toHaveBeenNthCalledWith(1, { perTradeUsd: 250, dailyUsd: 500, expectedRevision: 3 });
    // Touch ID is off here: the password alone.
    expect(dialog.querySelector("[data-vex-spend-reauth-touch]")).toBeNull();
    const confirm = el<HTMLButtonElement>("[data-vex-spend-reauth-confirm]", dialog);
    expect(confirm.disabled).toBe(true);
    const field = typePassword(dialog, SENTINEL);
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(el("[data-vex-spend-value]", row("perTrade")).textContent).toBe("$250"));
    expect(bridge.updateSpendLimits).toHaveBeenNthCalledWith(2, {
      perTradeUsd: 250,
      dailyUsd: 500,
      expectedRevision: 3,
      reauth: { kind: "password", password: SENTINEL },
    });
    // The field is wiped and the dialog closed; the password is nowhere.
    expect(field.value).toBe("");
    await waitFor(() => expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull());
    expect(document.body.innerHTML).not.toContain(SENTINEL);
    expect(JSON.stringify(client.getQueryCache().getAll().map((query) => query.state.data))).not.toContain(SENTINEL);
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });

  it("No limit is a widening change too", async () => {
    bridge.updateSpendLimits.mockResolvedValueOnce(refusal("spend.reauth_required"));
    renderSection();
    const edit = await openEdit("daily");
    fireEvent.click(el("[data-vex-spend-amount-none]", edit));
    expect(el<HTMLInputElement>("[data-vex-spend-amount-input]", edit).disabled).toBe(true);
    save(edit);
    await reauthDialog();
    expect(bridge.updateSpendLimits).toHaveBeenCalledWith({ perTradeUsd: 100, dailyUsd: null, expectedRevision: 3 });
  });

  // These four run on a bridge without the silent touch: the system's sheet
  // (Windows Hello, and the Mac's fallback). The silent glyph is below.
  it("Touch ID starts by itself as the dialog opens, and sends a touch, never a password (the sheet)", async () => {
    bridge = installSpendBridge(LIMITS, TOUCH_READY);
    bridge.updateSpendLimits
      .mockResolvedValueOnce(refusal("spend.reauth_required"))
      .mockImplementationOnce(writes({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    renderSection();
    const edit = await openEdit("daily");
    typeAmount(edit, "900");
    save(edit);
    const dialog = await reauthDialog();
    // The key is still there for another try; nothing was pressed.
    expect((await waitFor(() => el<HTMLButtonElement>("[data-vex-spend-reauth-touch]", dialog))).textContent).toMatch(/Touch ID/);
    await waitFor(() => expect(el("[data-vex-spend-value]", row("daily")).textContent).toBe("$900"));
    expect(bridge.updateSpendLimits).toHaveBeenCalledTimes(2);
    expect(bridge.updateSpendLimits).toHaveBeenNthCalledWith(2, {
      perTradeUsd: 100,
      dailyUsd: 900,
      expectedRevision: 3,
      reauth: { kind: "biometric" },
    });
  });

  it("a cancelled automatic touch says main's sentence, is not asked again by itself, and the key tries again (the sheet)", async () => {
    bridge = installSpendBridge(LIMITS, TOUCH_READY);
    bridge.updateSpendLimits
      .mockResolvedValueOnce(refusal("spend.reauth_required"))
      .mockResolvedValueOnce(
        refusal("spend.reauth_failed", "Touch ID was cancelled. Your spending limits were not changed.", {
          details: { reason: "biometric_cancelled" },
        }),
      )
      .mockImplementationOnce(writes({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    renderSection();
    const edit = await openEdit("daily");
    typeAmount(edit, "900");
    save(edit);
    const dialog = await reauthDialog();
    await waitFor(() =>
      expect(el("[data-vex-spend-reauth-error]", dialog).textContent).toBe(
        "Touch ID was cancelled. Your spending limits were not changed.",
      ),
    );
    expect(el("[data-vex-spend-value]", row("daily")).textContent).toBe("$500");
    // No second automatic prompt.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(bridge.updateSpendLimits).toHaveBeenCalledTimes(2);
    fireEvent.click(el<HTMLButtonElement>("[data-vex-spend-reauth-touch]", dialog));
    await waitFor(() => expect(el("[data-vex-spend-value]", row("daily")).textContent).toBe("$900"));
    expect(bridge.updateSpendLimits).toHaveBeenNthCalledWith(3, {
      perTradeUsd: 100,
      dailyUsd: 900,
      expectedRevision: 3,
      reauth: { kind: "biometric" },
    });
  });

  it("an unfocused window waits for its first focus before Touch ID starts (the sheet)", async () => {
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      bridge = installSpendBridge(LIMITS, TOUCH_READY);
      bridge.updateSpendLimits
        .mockResolvedValueOnce(refusal("spend.reauth_required"))
        .mockImplementationOnce(writes({ ...LIMITS, dailyUsd: 900, revision: 4 }));
      renderSection();
      const edit = await openEdit("daily");
      typeAmount(edit, "900");
      save(edit);
      const dialog = await reauthDialog();
      await waitFor(() => el<HTMLButtonElement>("[data-vex-spend-reauth-touch]", dialog));
      expect(bridge.updateSpendLimits).toHaveBeenCalledTimes(1);
      act(() => {
        window.dispatchEvent(new Event("focus"));
      });
      await waitFor(() => expect(el("[data-vex-spend-value]", row("daily")).textContent).toBe("$900"));
      expect(bridge.updateSpendLimits).toHaveBeenNthCalledWith(2, expect.objectContaining({ reauth: { kind: "biometric" } }));
    } finally {
      hasFocus.mockRestore();
    }
  });

  it("offers no Touch ID key while it is off, paused or not offered", async () => {
    bridge = installSpendBridge(LIMITS, { ...TOUCH_READY, state: "paused_attempts" });
    bridge.updateSpendLimits.mockResolvedValueOnce(refusal("spend.reauth_required"));
    renderSection();
    const edit = await openEdit("daily");
    typeAmount(edit, "900");
    save(edit);
    const dialog = await reauthDialog();
    await waitFor(() => expect(bridge.biometricStatus).toHaveBeenCalled());
    expect(dialog.querySelector("[data-vex-spend-reauth-touch]")).toBeNull();
  });

  it("a wrong password says so, clears the field and keeps the values", async () => {
    bridge.updateSpendLimits
      .mockResolvedValueOnce(refusal("spend.reauth_required"))
      .mockResolvedValueOnce(refusal("spend.reauth_failed", "That password is not right.", { details: { reason: "wrong_password" } }));
    renderSection();
    const edit = await openEdit("perTrade");
    typeAmount(edit, "250");
    save(edit);
    const dialog = await reauthDialog();
    const field = typePassword(dialog, SENTINEL);
    fireEvent.click(el("[data-vex-spend-reauth-confirm]", dialog));
    await waitFor(() =>
      expect(el("[data-vex-spend-reauth-error]", dialog).textContent).toBe("That didn't match. Try again."),
    );
    expect(field.value).toBe("");
    expect(el("[data-vex-spend-value]", row("perTrade")).textContent).toBe("$100");
    // Cancel leaves the limit as it was and writes nothing more.
    fireEvent.click(el("[data-vex-spend-reauth-cancel]", dialog));
    await waitFor(() => expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull());
    expect(bridge.updateSpendLimits).toHaveBeenCalledTimes(2);
    expect(el("[data-vex-spend-value]", row("perTrade")).textContent).toBe("$100");
  });

  it("the throttle says its wait", async () => {
    bridge.updateSpendLimits
      .mockResolvedValueOnce(refusal("spend.reauth_required"))
      .mockResolvedValueOnce(refusal("spend.reauth_failed", "Throttled.", { retryAfterMs: 30_000, details: { reason: "throttled" } }));
    renderSection();
    const edit = await openEdit("perTrade");
    typeAmount(edit, "250");
    save(edit);
    const dialog = await reauthDialog();
    typePassword(dialog, SENTINEL);
    fireEvent.click(el("[data-vex-spend-reauth-confirm]", dialog));
    await waitFor(() =>
      expect(el("[data-vex-spend-reauth-error]", dialog).textContent).toBe("Too many tries. Try again in 30 seconds."),
    );
  });

  it("Esc on Confirm it's you leaves the values unchanged", async () => {
    bridge.updateSpendLimits.mockResolvedValueOnce(refusal("spend.reauth_required"));
    renderSection();
    const edit = await openEdit("perTrade");
    typeAmount(edit, "250");
    save(edit);
    const dialog = await reauthDialog();
    const field = typePassword(dialog, SENTINEL);
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    await waitFor(() => expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull());
    expect(field.value).toBe("");
    expect(bridge.updateSpendLimits).toHaveBeenCalledTimes(1);
    expect(el("[data-vex-spend-value]", row("perTrade")).textContent).toBe("$100");
  });

  it("turning Pause all off asks who is asking, then resumes with the password", async () => {
    bridge.setView({ ...LIMITS, paused: true });
    bridge.setSpendPause.mockResolvedValueOnce(refusal("spend.reauth_required")).mockImplementationOnce(() => {
      const next = { ...LIMITS, paused: false, revision: 4 };
      bridge.setView(next);
      return Promise.resolve(okView(next));
    });
    renderSection();
    await rows();
    fireEvent.click(el("[data-vex-spend-pause-switch]"));
    const dialog = await reauthDialog();
    expect(el("[data-vex-spend-reauth-line]", dialog).textContent).toContain("Resuming lets Vex spend on its own again");
    expect(bridge.setSpendPause).toHaveBeenNthCalledWith(1, { paused: false, expectedRevision: 3 });
    typePassword(dialog, SENTINEL);
    fireEvent.click(el("[data-vex-spend-reauth-confirm]", dialog));
    await waitFor(() => expect(el("[data-vex-spend-pause-switch]").getAttribute("aria-checked")).toBe("false"));
    expect(bridge.setSpendPause).toHaveBeenNthCalledWith(2, {
      paused: false,
      expectedRevision: 3,
      reauth: { kind: "password", password: SENTINEL },
    });
  });
});

describe("Settings > Spending: a newer revision", () => {
  it("re-reads the limits and says they changed elsewhere", async () => {
    bridge.updateSpendLimits.mockImplementation(() => {
      bridge.setView({ ...LIMITS, perTradeUsd: 75, revision: 5 });
      return Promise.resolve(refusal("spend.revision_conflict"));
    });
    renderSection();
    const edit = await openEdit("perTrade");
    typeAmount(edit, "50");
    save(edit);
    await waitFor(() =>
      expect(el("[data-vex-spend-notice]").textContent).toBe("The limits changed elsewhere. Check them and try again."),
    );
    await waitFor(() => expect(el("[data-vex-spend-value]", row("perTrade")).textContent).toBe("$75"));
    await waitFor(() => expect(document.querySelector('[data-vex-spend-edit="perTrade"][open]')).toBeNull());
  });

  it("a conflict after the password closes Confirm it's you and says the same", async () => {
    bridge.updateSpendLimits.mockResolvedValueOnce(refusal("spend.reauth_required")).mockImplementationOnce(() => {
      bridge.setView({ ...LIMITS, perTradeUsd: 75, revision: 5 });
      return Promise.resolve(refusal("spend.revision_conflict"));
    });
    renderSection();
    const edit = await openEdit("perTrade");
    typeAmount(edit, "250");
    save(edit);
    const dialog = await reauthDialog();
    typePassword(dialog, SENTINEL);
    fireEvent.click(el("[data-vex-spend-reauth-confirm]", dialog));
    await waitFor(() => expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull());
    await waitFor(() =>
      expect(el("[data-vex-spend-notice]").textContent).toBe("The limits changed elsewhere. Check them and try again."),
    );
    await waitFor(() => expect(el("[data-vex-spend-value]", row("perTrade")).textContent).toBe("$75"));
  });
});

describe("Confirm it's you: Touch ID listens silently in the field (macOS)", () => {
  const CELL = { x: 900, y: 512, width: 56, height: 40 };
  const ACK: Result<BiometricEmbeddedAck> = { ok: true, data: {} };
  const CANCELLED_BY_US = refusal("spend.reauth_failed", "Touch ID was cancelled. Your spending limits were not changed.", {
    details: { reason: "biometric_cancelled" },
  });
  let cancelEmbedded: ReturnType<typeof vi.fn<(input?: BiometricEmbeddedCancelInput) => Promise<Result<BiometricEmbeddedAck>>>>;
  let moveEmbedded: ReturnType<typeof vi.fn<(input: BiometricEmbeddedMoveInput) => Promise<Result<BiometricEmbeddedAck>>>>;
  /** The touch call main holds open while the glyph listens; answered by the test or by a cancel. */
  let touches: Array<(result: Result<SpendLimitsView>) => void>;
  let rect: { readonly mockRestore: () => void };

  function installSilent(): void {
    touches = [];
    cancelEmbedded = vi.fn(async () => {
      for (const answer of touches.splice(0)) answer(CANCELLED_BY_US);
      return ACK;
    });
    moveEmbedded = vi.fn(async () => ACK);
    bridge = installSpendBridge(LIMITS, TOUCH_READY, {
      biometricUnlock: { unlockEmbedded: vi.fn(), moveEmbedded, cancelEmbedded },
    });
  }

  /** Main's answers: reauth_required first, then a held touch for every silent one, else `then`. */
  function answers(then: (input: UpdateSpendLimitsInput) => Promise<Result<SpendLimitsView>>): void {
    bridge.updateSpendLimits.mockImplementation((input) => {
      if (input.reauth === undefined) return Promise.resolve(refusal("spend.reauth_required"));
      if (input.reauth.kind === "biometric" && input.reauth.place !== undefined && input.reauth.place !== null) {
        return new Promise((resolve) => {
          touches.push(resolve);
        });
      }
      return then(input);
    });
  }

  function touchCalls(): number {
    return bridge.updateSpendLimits.mock.calls.filter(([input]) => input.reauth?.kind === "biometric").length;
  }

  async function openReauth(): Promise<HTMLElement> {
    renderSection();
    const edit = await openEdit("daily");
    typeAmount(edit, "900");
    save(edit);
    return reauthDialog();
  }

  function listeningCell(dialog: HTMLElement): Promise<HTMLElement> {
    return waitFor(() => el<HTMLElement>('[data-vex-spend-reauth-glyph="listening"]', dialog));
  }

  beforeEach(() => {
    installSilent();
    rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(CELL.x, CELL.y, CELL.width, CELL.height));
  });

  afterEach(() => {
    rect.mockRestore();
  });

  it("starts by itself, sends the cell's place with the touch, and has no Waiting key or foot key", async () => {
    answers(writes({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    const dialog = await openReauth();
    const cell = await listeningCell(dialog);
    expect(cell.getAttribute("aria-hidden")).toBe("true");
    expect(cell.closest("[data-vex-spend-reauth-field]")?.getAttribute("data-vex-spend-reauth-field")).toBe("touch");
    expect(bridge.updateSpendLimits).toHaveBeenNthCalledWith(2, {
      perTradeUsd: 100,
      dailyUsd: 900,
      expectedRevision: 3,
      reauth: { kind: "biometric", place: { rect: CELL } },
    });
    // The glyph is the cue and the cell is the key: nothing in the foot.
    expect(dialog.querySelector("[data-vex-spend-reauth-touch]")).toBeNull();
    expect(dialog.textContent).not.toContain("Waiting");
    // The password stays usable while it listens.
    expect(el<HTMLInputElement>("[data-vex-spend-reauth-password]", dialog).disabled).toBe(false);
    expect(el<HTMLButtonElement>("[data-vex-spend-reauth-cancel]", dialog).disabled).toBe(false);
    // A finger on the sensor: main confirms and writes.
    bridge.setView({ ...LIMITS, dailyUsd: 900, revision: 4 });
    act(() => {
      touches.shift()?.(okView({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    });
    await waitFor(() => expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull());
    await waitFor(() => expect(el("[data-vex-spend-value]", row("daily")).textContent).toBe("$900"));
    expect(touchCalls()).toBe(1);
  });

  it("the glyph follows its cell through a resize, naming the confirmation's purpose", async () => {
    answers(writes({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    const dialog = await openReauth();
    await listeningCell(dialog);
    // The resize listener attaches in an effect after "listening" renders;
    // on a loaded machine one resize can land first. Resize until it follows.
    await waitFor(() => {
      fireEvent(window, new Event("resize"));
      expect(moveEmbedded).toHaveBeenCalledWith({ rect: CELL, purpose: "reauth" });
    });
  });

  it("a typed password, then Confirm: the glyph is stopped first, then the password goes alone", async () => {
    answers(writes({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    const dialog = await openReauth();
    await listeningCell(dialog);
    typePassword(dialog, SENTINEL);
    fireEvent.click(el("[data-vex-spend-reauth-confirm]", dialog));
    await waitFor(() => expect(el("[data-vex-spend-value]", row("daily")).textContent).toBe("$900"));
    expect(cancelEmbedded).toHaveBeenCalledWith({ purpose: "reauth" });
    const passwordCall = bridge.updateSpendLimits.mock.calls.findIndex(([input]) => input.reauth?.kind === "password");
    expect(passwordCall).toBe(2);
    expect(cancelEmbedded.mock.invocationCallOrder[0]).toBeLessThan(
      bridge.updateSpendLimits.mock.invocationCallOrder[passwordCall] ?? 0,
    );
    expect(bridge.updateSpendLimits).toHaveBeenNthCalledWith(3, {
      perTradeUsd: 100,
      dailyUsd: 900,
      expectedRevision: 3,
      reauth: { kind: "password", password: SENTINEL },
    });
    // Our own stop is not a failed touch: no sentence was shown for it.
    expect(document.querySelector("[data-vex-spend-reauth-touch-note]")).toBeNull();
  });

  it("a touch that landed as Confirm stopped the glyph already confirmed: the password is not sent", async () => {
    answers(writes({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    cancelEmbedded.mockImplementation(async () => {
      bridge.setView({ ...LIMITS, dailyUsd: 900, revision: 4 });
      for (const answer of touches.splice(0)) answer(okView({ ...LIMITS, dailyUsd: 900, revision: 4 }));
      return ACK;
    });
    const dialog = await openReauth();
    await listeningCell(dialog);
    typePassword(dialog, SENTINEL);
    fireEvent.click(el("[data-vex-spend-reauth-confirm]", dialog));
    await waitFor(() => expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull());
    expect(bridge.updateSpendLimits.mock.calls.some(([input]) => input.reauth?.kind === "password")).toBe(false);
  });

  it("a wrong password puts the glyph back", async () => {
    answers(() =>
      Promise.resolve(refusal("spend.reauth_failed", "That password is not right.", { details: { reason: "wrong_password" } })),
    );
    const dialog = await openReauth();
    await listeningCell(dialog);
    typePassword(dialog, "not the password");
    fireEvent.click(el("[data-vex-spend-reauth-confirm]", dialog));
    await waitFor(() => expect(el("[data-vex-spend-reauth-error]", dialog).textContent).toBe("That didn't match. Try again."));
    await listeningCell(dialog);
    await waitFor(() => expect(touchCalls()).toBe(2));
    expect(bridge.updateSpendLimits).toHaveBeenLastCalledWith(
      expect.objectContaining({ reauth: { kind: "biometric", place: { rect: CELL } } }),
    );
  });

  it("a touch the system cancelled shows the key and main's sentence, keeps a typed password, and a press listens again", async () => {
    answers(writes({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    const dialog = await openReauth();
    await listeningCell(dialog);
    const field = typePassword(dialog, SENTINEL);
    act(() => {
      touches.shift()?.(CANCELLED_BY_US);
    });
    const key = await waitFor(() => el<HTMLButtonElement>('[data-vex-spend-reauth-glyph="idle"]', dialog));
    expect(key.getAttribute("aria-label")).toBe("Use Touch ID");
    expect(el("[data-vex-spend-reauth-touch-note]", dialog).textContent).toBe(
      "Touch ID was cancelled. Your spending limits were not changed.",
    );
    // Not wiped and not an error: the person may be typing beside it.
    expect(field.value).toBe(SENTINEL);
    expect(dialog.querySelector("[data-vex-spend-reauth-error]")).toBeNull();
    // Not asked again by itself.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(touchCalls()).toBe(1);
    // The status is read again, in case the tries ran out.
    expect(bridge.biometricStatus.mock.calls.length).toBeGreaterThanOrEqual(2);
    fireEvent.click(key);
    await listeningCell(dialog);
    expect(touchCalls()).toBe(2);
    act(() => {
      touches.shift()?.(okView({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    });
    await waitFor(() => expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull());
  });

  it("an unfocused window waits for its first focus", async () => {
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      answers(writes({ ...LIMITS, dailyUsd: 900, revision: 4 }));
      const dialog = await openReauth();
      await waitFor(() => el('[data-vex-spend-reauth-glyph="idle"]', dialog));
      expect(touchCalls()).toBe(0);
      act(() => {
        window.dispatchEvent(new Event("focus"));
      });
      await listeningCell(dialog);
      expect(touchCalls()).toBe(1);
    } finally {
      hasFocus.mockRestore();
    }
  });

  it("closing Confirm it's you stops the glyph and leaves the limits as they were", async () => {
    answers(writes({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    const dialog = await openReauth();
    await listeningCell(dialog);
    fireEvent.click(el("[data-vex-spend-reauth-cancel]", dialog));
    await waitFor(() => expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull());
    await waitFor(() => expect(cancelEmbedded).toHaveBeenCalledWith({ purpose: "reauth" }));
    expect(el("[data-vex-spend-value]", row("daily")).textContent).toBe("$500");
    expect(bridge.updateSpendLimits.mock.calls.some(([input]) => input.reauth?.kind === "password")).toBe(false);
  });

  it("Cancel and Esc are held while Confirm stops the glyph: the dialog never closes ahead of the write", async () => {
    answers(writes({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    // The stop is slow to answer.
    let stopAnswered: () => void = () => undefined;
    cancelEmbedded.mockImplementation(
      () =>
        new Promise((resolve) => {
          stopAnswered = () => {
            for (const answer of touches.splice(0)) answer(CANCELLED_BY_US);
            resolve(ACK);
          };
        }),
    );
    const dialog = await openReauth();
    await listeningCell(dialog);
    typePassword(dialog, SENTINEL);
    fireEvent.click(el("[data-vex-spend-reauth-confirm]", dialog));
    await waitFor(() => expect(cancelEmbedded).toHaveBeenCalledTimes(1));
    // Busy from the first moment of Confirm, the stop included.
    expect(document.querySelector('[data-vex-spend-reauth="busy"]')).not.toBeNull();
    const cancel = el<HTMLButtonElement>("[data-vex-spend-reauth-cancel]", dialog);
    expect(cancel.disabled).toBe(true);
    fireEvent.click(cancel);
    fireEvent(el("dialog[data-vex-spend-reauth]"), new Event("cancel", { cancelable: true }));
    expect(document.querySelector('[data-vex-spend-reauth="busy"]')).not.toBeNull();
    expect(bridge.updateSpendLimits.mock.calls.some(([input]) => input.reauth?.kind === "password")).toBe(false);
    act(() => {
      stopAnswered();
    });
    // The person's Confirm goes on, in the open dialog, and lands.
    await waitFor(() => expect(el("[data-vex-spend-value]", row("daily")).textContent).toBe("$900"));
    expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull();
  });

  it("a stop that never answers does not hold Confirm for ever", async () => {
    answers(writes({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    // Neither the stop nor the held touch ever answers.
    cancelEmbedded.mockImplementation(() => new Promise(() => undefined));
    const dialog = await openReauth();
    await listeningCell(dialog);
    typePassword(dialog, SENTINEL);
    fireEvent.click(el("[data-vex-spend-reauth-confirm]", dialog));
    await waitFor(() => expect(cancelEmbedded).toHaveBeenCalledTimes(1));
    expect(document.querySelector('[data-vex-spend-reauth="busy"]')).not.toBeNull();
    // Main stops the glyph again before it checks the password, so going on is safe.
    await waitFor(() => expect(el("[data-vex-spend-value]", row("daily")).textContent).toBe("$900"), { timeout: 8_000 });
    expect(bridge.updateSpendLimits).toHaveBeenLastCalledWith(
      expect.objectContaining({ reauth: { kind: "password", password: SENTINEL } }),
    );
  }, 15_000);

  it("Cancel stops the glyph in the same task, and a touch that lands after it changes nothing on screen", async () => {
    answers(writes({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    // The stop does not answer the held touch: a finger landed first.
    cancelEmbedded.mockImplementation(async () => ACK);
    const dialog = await openReauth();
    await listeningCell(dialog);
    fireEvent.click(el("[data-vex-spend-reauth-cancel]", dialog));
    expect(cancelEmbedded).toHaveBeenCalledWith({ purpose: "reauth" });
    await waitFor(() => expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull());
    const reads = bridge.getSpendLimits.mock.calls.length;
    act(() => {
      touches.shift()?.(okView({ ...LIMITS, dailyUsd: 900, revision: 4 }));
    });
    // Not applied: the limits are read again and show what main holds.
    await waitFor(() => expect(bridge.getSpendLimits.mock.calls.length).toBeGreaterThan(reads));
    expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull();
    expect(bridge.updateSpendLimits.mock.calls.some(([input]) => input.reauth?.kind === "password")).toBe(false);
  });

  it("Windows Hello keeps its own prompt: the foot key, no cell in the field", async () => {
    bridge = installSpendBridge(LIMITS, { ...TOUCH_READY, kind: "windows_hello" }, {
      biometricUnlock: { unlockEmbedded: vi.fn(), moveEmbedded, cancelEmbedded },
    });
    bridge.updateSpendLimits
      .mockResolvedValueOnce(refusal("spend.reauth_required"))
      .mockImplementationOnce(() => new Promise(() => undefined));
    const dialog = await openReauth();
    await waitFor(() => expect(el("[data-vex-spend-reauth-touch]", dialog).textContent).toBe("Waiting for Windows Hello…"));
    expect(dialog.querySelector("[data-vex-spend-reauth-glyph]")).toBeNull();
    expect(bridge.updateSpendLimits).toHaveBeenNthCalledWith(2, expect.objectContaining({ reauth: { kind: "biometric" } }));
  });
});
