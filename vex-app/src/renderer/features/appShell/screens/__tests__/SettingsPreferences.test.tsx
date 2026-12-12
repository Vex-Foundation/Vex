/**
 * SettingsPreferences - the Preferences section of the Settings page
 * (docs/design/R3-MINIMAL.md section 9.6): Show Vex, the Session permission
 * explainer, the composer Enter-key row and the switches. The Background
 * row is retired (owner decision, 2026-11-08).
 *
 * Pins:
 *   - there is no theme choice: H3 is dark only, so the Appearance row and
 *     its three cubes (Chronos, Celeris, System) are gone and nothing on the
 *     page can move the room off dark,
 *   - Show Vex is Kimm's one open or closed choice (plan row S4-14): it
 *     round-trips through `vexOpenChat` alone (never the table pages' slot,
 *     never the retired `showAvatar`), and R3's Show avatar row and its
 *     "Looking at you" preview are gone,
 *   - the Session permission row explains Restricted and Full access in plain
 *     words and offers no control,
 *   - the Enter-key choice round-trips through the composer submission
 *     policy's public API,
 *   - the notifications row round-trips through the typed uiStore slot,
 *   - Show Vex's help describes the panel (H3-DESKTOP.md sections 6.3 and
 *     6.4), not the retired strip, and names the chord that opens and
 *     closes her,
 *   - the wallet activity switch reads main's setting and writes only its own
 *     key, so the price alert switch is never reset,
 *   - "Notify me when Vex needs you" and "Show a count on the app icon" are
 *     on by default, read main's setting and write only their own key, and a
 *     refusal from the OS is said under the first, with where to allow them.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { useUiStore } from "../../../../stores/uiStore.js";
import {
  getSubmitKeyBehavior,
  resetSubmitKeyBehaviorForTest,
} from "../../../../lib/composer-submission-policy.js";
import { studioPlatform } from "../../studio/keybindings-labels.js";
import { vexToggleShortcutLabel } from "../../../vex/vex-toggle-shortcut.js";
import { SettingsPreferences, notificationOsLine } from "../SettingsScreen/SettingsPreferences.js";

/** Built from its code point so this file holds no dash itself. */
const EM_DASH = String.fromCodePoint(0x2014);

function renderGroup(ui: ReactElement): ReturnType<typeof render> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(async () => {
  window.localStorage.clear();
  await resetSubmitKeyBehaviorForTest();
  useUiStore.setState({ showAvatar: true, vexOpenChat: true, vexOpenPages: false });
});

afterEach(() => {
  cleanup();
});

describe("SettingsPreferences", () => {
  it("offers no theme choice: no Appearance row, no theme cube, the room stays dark", () => {
    renderGroup(<SettingsPreferences />);
    expect(document.querySelector("[data-vex-settings-appearance]")).toBeNull();
    expect(document.querySelector("[data-vex-theme-cube]")).toBeNull();
    for (const word of ["Appearance", /Chronos/, /Celeris/, /Match OS/]) {
      expect(screen.queryByText(word)).toBeNull();
    }
    expect(useUiStore.getState().theme).toBe("chronos");
  });

  it("the Enter-key choice round-trips through the submission policy's public API", () => {
    renderGroup(<SettingsPreferences />);
    const modEnter = screen.getByRole("button", { name: "Ctrl/Cmd+Enter sends" });
    expect(getSubmitKeyBehavior()).toBe("enter");
    fireEvent.click(modEnter);
    expect(getSubmitKeyBehavior()).toBe("mod-enter");
    expect(modEnter.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Enter sends" }));
    expect(getSubmitKeyBehavior()).toBe("enter");
  });

  it("offers no Background row (owner decision, 2026-11-08)", () => {
    renderGroup(<SettingsPreferences />);
    expect(document.querySelector("[data-vex-settings-backdrop]")).toBeNull();
    expect(screen.queryByText("Background")).toBeNull();
    expect(screen.queryByText(/print window of Vex's sidebar/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose image" })).toBeNull();
    // The permission row is followed straight by the Enter key.
    const rows = Array.from(
      document.querySelectorAll("[data-vex-settings-permission], [data-vex-settings-enter]"),
    ).map((row) => row.getAttributeNames().find((name) => name.startsWith("data-vex-settings-")));
    expect(rows).toEqual(["data-vex-settings-permission", "data-vex-settings-enter"]);
  });

  it("names each switch by its row's label, and a press on the name flips it (Cloud's built row)", () => {
    useUiStore.setState({ notificationsEnabled: true });
    renderGroup(<SettingsPreferences />);
    const toggle = screen.getByRole("switch", { name: "Notifications" });
    const label = document.querySelector(`label[for="${toggle.id}"]`);
    expect(label?.textContent).toBe("Notifications");
    expect(label?.hasAttribute("data-vex-pref-row-press")).toBe(true);
    fireEvent.click(label as HTMLElement);
    expect(useUiStore.getState().notificationsEnabled).toBe(false);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });

  it("the notifications row reads the typed uiStore slot and a click round-trips through its setter", () => {
    useUiStore.setState({ notificationsEnabled: true });

    renderGroup(<SettingsPreferences />);
    const toggle = screen.getByRole("switch", { name: "Notifications" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(useUiStore.getState().notificationsEnabled).toBe(false);
  });
  it("lets a user re-enable the persisted terminal paste warning after Don't ask again", () => {
    useUiStore.getState().setTerminalPasteWarning(false);
    const view = renderGroup(<SettingsPreferences />);
    const toggle = screen.getByRole("switch", { name: "Multi-line paste warning" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(useUiStore.getState().terminalPasteWarning).toBe(true);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    view.unmount();
    renderGroup(<SettingsPreferences />);
    expect(screen.getByRole("switch", { name: "Multi-line paste warning" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("switch", { name: "Multi-line paste warning" }));
    expect(useUiStore.getState().terminalPasteWarning).toBe(false);
    useUiStore.getState().setTerminalPasteWarning(true);
  });


  it("draws the head and every row in the design's order", () => {
    renderGroup(<SettingsPreferences />);
    expect(screen.getByRole("heading", { level: 2, name: "Preferences" })).not.toBeNull();
    expect(screen.getByText("How Vex looks and behaves on this machine.")).not.toBeNull();
    const titles = Array.from(document.querySelectorAll(".vex-pref__title")).map(
      (title) => title.textContent,
    );
    expect(titles).toEqual([
      "Show Vex",
      "Session permission",
      "Enter key",
      "Notifications",
      "Notify me when Vex needs you",
      "Show a count on the app icon",
      "Price alert notifications",
      "Wallet activity notifications",
      "Multi-line paste warning",
    ]);
  });

  it("Show Vex writes her one choice, vexOpenChat, never the table pages' slot or the welcome's", () => {
    useUiStore.setState({ vexOpenPages: false, bookOpen: true, welcomeVexShown: true });
    renderGroup(<SettingsPreferences />);
    expect(screen.queryByRole("switch", { name: "Show avatar" })).toBeNull();
    const toggle = screen.getByRole("switch", { name: "Show Vex" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    const off = useUiStore.getState();
    expect(off.vexOpenChat).toBe(false);
    expect(off.vexOpenPages).toBe(false);
    expect(off.bookOpen).toBe(true);
    expect(off.welcomeVexShown).toBe(true);
    expect(off.showAvatar).toBe(true);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(useUiStore.getState().vexOpenChat).toBe(true);
    expect(useUiStore.getState().vexOpenPages).toBe(false);
  });

  it("explains Restricted and Full access in plain words and offers no control", () => {
    renderGroup(<SettingsPreferences />);
    const row = document.querySelector("[data-vex-settings-permission]");
    if (!(row instanceof HTMLElement)) throw new Error("permission row missing");
    expect(row.textContent).toContain(
      "Restricted: funds require approval. Vex asks before every transaction and nothing signs until you approve.",
    );
    expect(row.textContent).toContain(
      "Full access: Vex runs approved tools without asking each time, including moves of funds. Mode and permission are locked once the session is created.",
    );
    expect(row.textContent).toContain("Chosen per session");
    expect(row.querySelector("button, input, [role='switch']")).toBeNull();
    // The word is beside a fill swatch, never a hue alone.
    expect(row.querySelector(".vex-pref__word .vex-swatch")?.getAttribute("data-s")).toBe("awaiting");
  });

  it("Show Vex's help describes her panel and names the chord that opens and closes her", () => {
    renderGroup(<SettingsPreferences />);
    const chord = vexToggleShortcutLabel(studioPlatform);
    const row = document.querySelector("[data-vex-settings-vex-open-chat]");
    if (!(row instanceof HTMLElement)) throw new Error("Show Vex row missing");
    expect(row.querySelector(".vex-pref__help")?.textContent).toBe(
      `Vex's panel at the chat's top right, in chats, on approvals and in Studio. Off, the panel closes and the chat shows where she stood, with nothing in it moving; the Vex key in the header or ${chord} brings her back, and her state word stays on that key. Pages and the Lighter desk keep a choice of their own, and in a window under 1024 wide she starts closed on every visit.`,
    );
  });

  it("draws no avatar preview: her figure is in her section, not on this page", () => {
    renderGroup(<SettingsPreferences />);
    expect(document.querySelector("[data-vex-settings-avatar-preview]")).toBeNull();
    expect(document.querySelector("[data-vex-area='vex-portrait-plate']")).toBeNull();
    expect(screen.queryByText("Looking at you")).toBeNull();
  });
});

describe("wallet activity notifications", () => {
  const prefs = (walletActivityOs: boolean) => ({
    ok: true,
    data: { notifications: { priceAlertsOs: true, walletActivityOs } },
  });

  afterEach(() => {
    Reflect.deleteProperty(window, "vex");
  });

  it("reads main's setting and writes only its own switch", async () => {
    const setNotificationPreferences = vi.fn(async () => prefs(true));
    Object.defineProperty(window, "vex", {
      value: { settings: { getPreferences: vi.fn(async () => prefs(false)), setNotificationPreferences } },
      configurable: true,
      writable: true,
    });
    renderGroup(<SettingsPreferences />);
    const toggle = screen.getByRole("switch", { name: "Wallet activity notifications" });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
    fireEvent.click(toggle);
    expect(setNotificationPreferences).toHaveBeenCalledWith({ walletActivityOs: true });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
  });
});

describe("Vex needs you switches", () => {
  const ALL_ON = { priceAlertsOs: true, walletActivityOs: true, needsYouOs: true, needsYouBadge: true };

  afterEach(() => {
    Reflect.deleteProperty(window, "vex");
  });

  function install(settings: Record<string, unknown>): void {
    Object.defineProperty(window, "vex", { value: { settings }, configurable: true, writable: true });
  }

  it("shows both on by default, beside the other notification switches", () => {
    renderGroup(<SettingsPreferences />);
    const notify = screen.getByRole("switch", { name: "Notify me when Vex needs you" });
    const badge = screen.getByRole("switch", { name: "Show a count on the app icon" });
    expect(notify.getAttribute("aria-checked")).toBe("true");
    expect(badge.getAttribute("aria-checked")).toBe("true");
    const order = [...document.querySelectorAll('[role="switch"]')].map((node) => node.getAttribute("aria-label"));
    expect(order.indexOf("Notify me when Vex needs you")).toBe(order.indexOf("Notifications") + 1);
    expect(order.indexOf("Show a count on the app icon")).toBe(order.indexOf("Notifications") + 2);
  });

  it("each reads main's setting and writes only its own key", async () => {
    const setNotificationPreferences = vi.fn(async (input: Record<string, boolean>) => ({
      ok: true,
      data: { notifications: { ...ALL_ON, needsYouOs: false, ...input } },
    }));
    install({
      getPreferences: vi.fn(async () => ({ ok: true, data: { notifications: { ...ALL_ON, needsYouOs: false } } })),
      setNotificationPreferences,
    });
    renderGroup(<SettingsPreferences />);
    const notify = screen.getByRole("switch", { name: "Notify me when Vex needs you" });
    await waitFor(() => expect(notify.getAttribute("aria-checked")).toBe("false"));
    fireEvent.click(notify);
    expect(setNotificationPreferences).toHaveBeenCalledWith({ needsYouOs: true });
    await waitFor(() => expect(notify.getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(screen.getByRole("switch", { name: "Show a count on the app icon" }));
    expect(setNotificationPreferences).toHaveBeenLastCalledWith({ needsYouBadge: false });
  });

  it("says when the OS blocks them, and where to allow them", async () => {
    install({
      getPreferences: vi.fn(async () => ({ ok: true, data: { notifications: ALL_ON } })),
      getNotificationStatus: vi.fn(async () => ({ ok: true, data: { os: "blocked", platform: "windows" } })),
    });
    renderGroup(<SettingsPreferences />);
    const line = await screen.findByRole("status");
    expect(line.textContent).toBe(
      "Windows is blocking notifications from Vex. To allow them, open Settings > System > Notifications, turn notifications on and turn Vex on.",
    );
    expect(line.getAttribute("data-vex-settings-notify-os")).toBe("blocked");
  });

  it("says nothing while the OS reports no refusal, and on a Mac names where to look", async () => {
    install({
      getPreferences: vi.fn(async () => ({ ok: true, data: { notifications: ALL_ON } })),
      getNotificationStatus: vi.fn(async () => ({ ok: true, data: { os: "available", platform: "mac" } })),
    });
    renderGroup(<SettingsPreferences />);
    await screen.findByText(/If none appear, allow Vex in System Settings > Notifications\./);
    expect(document.querySelector("[data-vex-settings-notify-os]")).toBeNull();
  });

  it("words every refusal without an em dash", () => {
    const lines = (["mac", "windows", "linux"] as const).flatMap((platform) => [
      notificationOsLine({ os: "blocked", platform }),
      notificationOsLine({ os: "unsupported", platform }),
    ]);
    expect(notificationOsLine({ os: "available", platform: "mac" })).toBeNull();
    expect(notificationOsLine(null)).toBeNull();
    for (const line of lines) {
      expect(line).not.toBeNull();
      expect(line ?? "").not.toContain(EM_DASH);
    }
    expect(notificationOsLine({ os: "blocked", platform: "mac" })).toBe(
      "macOS is blocking notifications from Vex. To allow them, open System Settings > Notifications > Vex and turn on Allow notifications.",
    );
  });
});
