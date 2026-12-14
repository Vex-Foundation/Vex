/**
 * The header's PAUSE ALL cell (H3-DESKTOP.md section 4.27): PAUSE ALL while
 * running, PAUSED · RESUME while paused; pausing is instant, resuming asks
 * who is asking; it follows main's broadcast; and while the limits cannot be
 * read the key is held.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChatHeaderCells } from "../../appShell/ChatHeaderCells.js";
import { installSpendBridge, LIMITS, okView, refusal, TOUCH_OFF, type SpendBridge } from "./spend-bridge.js";

const SENTINEL = "vex-sentinel-SPEND-HEAD-0xBEEF";

let client: QueryClient;
let bridge: SpendBridge;

function renderCells(): ReturnType<typeof render> {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ChatHeaderCells />
    </QueryClientProvider>,
  );
}

function key(): HTMLButtonElement {
  const found = document.querySelector<HTMLButtonElement>('[data-vex-head-cell="pause"] button');
  if (found === null) throw new Error("the pause key is not drawn");
  return found;
}

async function keyReads(state: "true" | "false" | "unknown"): Promise<HTMLButtonElement> {
  return waitFor(() => {
    const found = key();
    if (found.dataset.vexSpendPaused !== state) throw new Error(`not ${state} yet`);
    return found;
  });
}

beforeEach(() => {
  bridge = installSpendBridge(LIMITS, TOUCH_OFF);
});

afterEach(() => {
  cleanup();
  client.clear();
  Reflect.deleteProperty(window, "vex");
});

describe("PAUSE ALL in the header", () => {
  it("stands between the network statement and the caption reserve, which keep the window drag", async () => {
    const view = renderCells();
    const cells = Array.from(view.container.querySelectorAll<HTMLElement>("[data-vex-head-cell]")).map(
      (cell) => cell.dataset.vexHeadCell,
    );
    expect(cells).toEqual(["funds", "pause", "caption-reserve"]);
    expect(view.container.querySelector('[data-vex-head-cell="funds"]')?.classList.contains("vex-drag")).toBe(true);
    expect(view.container.querySelector('[data-vex-head-cell="caption-reserve"]')?.classList.contains("vex-drag")).toBe(true);
    // The cell is a key, not a drag region.
    expect(view.container.querySelector('[data-vex-head-cell="pause"]')?.classList.contains("vex-drag")).toBe(false);
    const running = await keyReads("false");
    expect(running.textContent).toBe("Pause all");
    expect(running.getAttribute("aria-label")).toBe("Pause all: Vex stops spending on its own");
    expect(running.getAttribute("aria-pressed")).toBe("false");
  });

  it("pauses at once, with no re-auth", async () => {
    bridge.setSpendPause.mockImplementation(() => {
      const next = { ...LIMITS, paused: true, revision: 4 };
      bridge.setView(next);
      return Promise.resolve(okView(next));
    });
    renderCells();
    fireEvent.click(await keyReads("false"));
    const paused = await keyReads("true");
    expect(bridge.setSpendPause).toHaveBeenCalledWith({ paused: true, expectedRevision: 3 });
    expect(paused.textContent).toBe("Paused·Resume");
    expect(paused.querySelector(".vex-head-pause__plate")?.textContent).toBe("Paused");
    expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull();
  });

  it("resuming asks Confirm it's you, then resumes with the password", async () => {
    bridge.setView({ ...LIMITS, paused: true });
    bridge.setSpendPause.mockResolvedValueOnce(refusal("spend.reauth_required")).mockImplementationOnce(() => {
      const next = { ...LIMITS, paused: false, revision: 4 };
      bridge.setView(next);
      return Promise.resolve(okView(next));
    });
    renderCells();
    fireEvent.click(await keyReads("true"));
    const dialog = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-vex-spend-reauth="open"][open]');
      if (found === null) throw new Error("no dialog yet");
      return found;
    });
    // Portalled out of the header's drag region.
    expect(document.querySelector('[data-vex-head-cell="pause"] [data-vex-spend-reauth]')).toBeNull();
    expect(key().disabled).toBe(true);
    const field = dialog.querySelector<HTMLInputElement>("[data-vex-spend-reauth-password]");
    if (field === null) throw new Error("no password field");
    fireEvent.change(field, { target: { value: SENTINEL } });
    const confirm = dialog.querySelector<HTMLButtonElement>("[data-vex-spend-reauth-confirm]");
    if (confirm === null) throw new Error("no confirm key");
    fireEvent.click(confirm);
    await keyReads("false");
    expect(bridge.setSpendPause).toHaveBeenNthCalledWith(1, { paused: false, expectedRevision: 3 });
    expect(bridge.setSpendPause).toHaveBeenNthCalledWith(2, {
      paused: false,
      expectedRevision: 3,
      reauth: { kind: "password", password: SENTINEL },
    });
    expect(document.body.innerHTML).not.toContain(SENTINEL);
  });

  it("cancelling the resume leaves Vex paused", async () => {
    bridge.setView({ ...LIMITS, paused: true });
    bridge.setSpendPause.mockResolvedValueOnce(refusal("spend.reauth_required"));
    renderCells();
    fireEvent.click(await keyReads("true"));
    const cancel = await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>('[data-vex-spend-reauth="open"] [data-vex-spend-reauth-cancel]');
      if (found === null) throw new Error("no dialog yet");
      return found;
    });
    fireEvent.click(cancel);
    await waitFor(() => expect(document.querySelector('[data-vex-spend-reauth="open"]')).toBeNull());
    expect((await keyReads("true")).disabled).toBe(false);
    expect(bridge.setSpendPause).toHaveBeenCalledTimes(1);
  });

  it("follows a pause made in another window", async () => {
    renderCells();
    await keyReads("false");
    act(() => bridge.emit({ ...LIMITS, paused: true, revision: 4 }));
    await keyReads("true");
    act(() => bridge.emit({ ...LIMITS, paused: false, revision: 5 }));
    await keyReads("false");
  });

  it("is held while the limits cannot be read", async () => {
    bridge.setView(null);
    renderCells();
    const held = await waitFor(() => {
      const found = key();
      if (!found.disabled) throw new Error("not held yet");
      return found;
    });
    expect(held.dataset.vexSpendPaused).toBe("unknown");
    expect(held.getAttribute("aria-label")).toBe("Pause all: Vex could not read your spending limits");
    fireEvent.click(held);
    expect(bridge.setSpendPause).not.toHaveBeenCalled();
  });
});
