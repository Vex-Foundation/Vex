/**
 * SettingsPreferences - the Preferences section of the Settings page
 * (docs/design/H3-DESKTOP.md section 4.25), drawn calm: APPEARANCE, CHAT,
 * NOTIFICATIONS and STUDIO on the ground, each row one short line with its
 * full words behind a More key. The Background row is retired (owner
 * decision, 2026-11-08).
 *
 * Pins:
 *   - THE INVENTORY: every control the page had before the calm pass is
 *     still here, found by its accessible name, and each one writes the same
 *     pref through the same setter: seven switches and the two Enter-key
 *     radios, no more and no fewer,
 *   - no explanation is lost: every row's words from before the calm pass
 *     stand word for word behind its More key, which opens and closes with
 *     `aria-expanded`,
 *   - the sections are h3 headings in the design's order, and the five
 *     notification switches are one group named by its label,
 *   - the Enter key is a radio group: `aria-checked`, a tick on the chosen
 *     one, one tab stop, and the arrow keys move the choice,
 *   - there is no theme choice: H3 is dark only,
 *   - Show Vex is Kimm's one open or closed choice (plan row S4-14): it
 *     round-trips through `vexOpenChat` alone, and its line names the chord
 *     this platform binds,
 *   - the session permission is a line with no control, and its More key
 *     keeps the Restricted and Full access words,
 *   - the main-kept switches read main's setting and write only their own
 *     key, and a refusal from the OS is said under "When Vex needs you",
 *     with where to allow them.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { useUiStore } from "../../../../stores/uiStore.js";
import {
  getSubmitKeyBehavior,
  resetSubmitKeyBehaviorForTest,
} from "../../../../lib/composer-submission-policy.js";
import { studioPlatform } from "../../studio/keybindings-labels.js";
import { vexToggleShortcutLabel } from "../../../vex/vex-toggle-shortcut.js";
import {
  SettingsPreferences,
  notificationOsLine,
  showVexHint,
} from "../SettingsScreen/SettingsPreferences.js";

/** Built from its code point so this file holds no dash itself. */
const EM_DASH = String.fromCodePoint(0x2014);

function renderGroup(ui: ReactElement): ReturnType<typeof render> {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function element(selector: string): HTMLElement {
  const node = document.querySelector(selector);
  if (!(node instanceof HTMLElement)) throw new Error(`${selector} missing`);
  return node;
}

/** The panel a More key controls. */
function panelOf(more: HTMLElement): HTMLElement {
  const id = more.getAttribute("aria-controls") ?? "";
  const panel = document.getElementById(id);
  if (panel === null) throw new Error(`no panel for ${more.getAttribute("aria-label") ?? "More"}`);
  return panel;
}

const ALL_ON = { priceAlertsOs: true, walletActivityOs: true, needsYouOs: true, needsYouBadge: true };

type MainKey = keyof typeof ALL_ON;

/** A bridge whose main keeps the four notification keys and answers each write with the whole set. */
function installMain(initial: Record<MainKey, boolean> = ALL_ON): ReturnType<typeof vi.fn> {
  let stored = { ...initial };
  const setNotificationPreferences = vi.fn(async (input: Partial<Record<MainKey, boolean>>) => {
    stored = { ...stored, ...input };
    return { ok: true, data: { notifications: stored } };
  });
  Object.defineProperty(window, "vex", {
    value: {
      settings: {
        getPreferences: vi.fn(async () => ({ ok: true, data: { notifications: stored } })),
        setNotificationPreferences,
      },
    },
    configurable: true,
    writable: true,
  });
  return setNotificationPreferences;
}

beforeEach(async () => {
  window.localStorage.clear();
  await resetSubmitKeyBehaviorForTest();
  useUiStore.setState({
    showAvatar: true,
    vexOpenChat: true,
    vexOpenPages: false,
    notificationsEnabled: true,
    terminalPasteWarning: true,
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "vex");
});

describe("the inventory: every Preferences control is still here and writes its own pref", () => {
  /** The switches on the page, by their accessible names, in the page's order. */
  const SWITCHES = [
    "Show Vex",
    "When Vex needs you",
    "Count on the app icon",
    "Turn finished",
    "Price alerts",
    "Wallet activity",
    "Multi-line paste warning",
  ];

  it("lists exactly seven switches and the two Enter-key radios, and nothing else to press but More", () => {
    renderGroup(<SettingsPreferences />);
    expect(screen.getAllByRole("switch").map((node) => node.getAttribute("aria-label"))).toEqual(SWITCHES);
    for (const name of SWITCHES) {
      // The visible name is the switch's label, so the name is the label's text too.
      const toggle = screen.getByRole("switch", { name });
      expect(document.querySelector(`label[for="${toggle.id}"]`)?.textContent).toBe(name);
    }
    expect(screen.getAllByRole("radio").map((node) => node.textContent)).toEqual([
      "Enter sends",
      "Ctrl/Cmd+Enter sends",
    ]);
    // Every other key on the page is a More key.
    for (const button of screen.getAllByRole("button")) {
      expect(button.hasAttribute("data-vex-pref-more")).toBe(true);
    }
  });

  it("each uiStore switch flips its own slot, both ways, and nothing else", () => {
    renderGroup(<SettingsPreferences />);
    const cases = [
      { name: "Show Vex", read: () => useUiStore.getState().vexOpenChat },
      { name: "Turn finished", read: () => useUiStore.getState().notificationsEnabled },
      { name: "Multi-line paste warning", read: () => useUiStore.getState().terminalPasteWarning },
    ] as const;
    for (const { name, read } of cases) {
      const toggle = screen.getByRole("switch", { name });
      const before = useUiStore.getState();
      expect(read()).toBe(true);
      expect(toggle.getAttribute("aria-checked")).toBe("true");
      fireEvent.click(toggle);
      expect(read()).toBe(false);
      expect(toggle.getAttribute("aria-checked")).toBe("false");
      for (const other of cases) {
        if (other.name !== name) expect(other.read()).toBe(true);
      }
      expect(useUiStore.getState().vexOpenPages).toBe(before.vexOpenPages);
      fireEvent.click(toggle);
      expect(read()).toBe(true);
      expect(toggle.getAttribute("aria-checked")).toBe("true");
    }
  });

  it("each main-kept switch writes only its own key, both ways", async () => {
    const write = installMain();
    renderGroup(<SettingsPreferences />);
    const cases: ReadonlyArray<readonly [string, MainKey]> = [
      ["When Vex needs you", "needsYouOs"],
      ["Count on the app icon", "needsYouBadge"],
      ["Price alerts", "priceAlertsOs"],
      ["Wallet activity", "walletActivityOs"],
    ];
    for (const [name, key] of cases) {
      const toggle = screen.getByRole("switch", { name });
      await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
      fireEvent.click(toggle);
      expect(write).toHaveBeenLastCalledWith({ [key]: false });
      await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
      fireEvent.click(toggle);
      expect(write).toHaveBeenLastCalledWith({ [key]: true });
      await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    }
    expect(write).toHaveBeenCalledTimes(8);
  });

  it("the Enter-key radios write the submission policy, both ways", () => {
    renderGroup(<SettingsPreferences />);
    expect(getSubmitKeyBehavior()).toBe("enter");
    fireEvent.click(screen.getByRole("radio", { name: "Ctrl/Cmd+Enter sends" }));
    expect(getSubmitKeyBehavior()).toBe("mod-enter");
    fireEvent.click(screen.getByRole("radio", { name: "Enter sends" }));
    expect(getSubmitKeyBehavior()).toBe("enter");
  });

  it("shows the defaults before main answers: every notification switch on, Enter sends", () => {
    renderGroup(<SettingsPreferences />);
    for (const name of SWITCHES) {
      expect(screen.getByRole("switch", { name }).getAttribute("aria-checked")).toBe("true");
    }
    expect(screen.getByRole("radio", { name: "Enter sends" }).getAttribute("aria-checked")).toBe("true");
  });

  it("keeps every row's seam", () => {
    renderGroup(<SettingsPreferences />);
    for (const seam of [
      "data-vex-settings-vex-open-chat",
      "data-vex-settings-enter",
      "data-vex-settings-permission",
      "data-vex-settings-needs-you-notifications",
      "data-vex-settings-needs-you-badge",
      "data-vex-settings-notifications",
      "data-vex-settings-price-alert-notifications",
      "data-vex-settings-wallet-activity-notifications",
      "data-vex-settings-terminal-paste",
    ]) {
      expect(document.querySelectorAll(`[${seam}]`)).toHaveLength(1);
    }
  });
});

describe("More: every row's full words, word for word", () => {
  const chord = vexToggleShortcutLabel(studioPlatform);
  const FULL_WORDS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
    [
      "More about Show Vex",
      [
        `Vex's panel at the chat's top right, in chats, on approvals and in Studio. Off, the panel closes and the chat shows where she stood, with nothing in it moving; the Vex key in the header or ${chord} brings her back, and her state word stays on that key. Pages and the Lighter desk keep a choice of their own, and in a window under 1024 wide she starts closed on every visit.`,
      ],
    ],
    ["More about Enter key", ["Shift+Enter always inserts a newline; Ctrl/Cmd+Enter always sends."]],
    [
      "More about session permission",
      [
        "Session permission is chosen per session.",
        "Restricted: funds require approval. Vex asks before every transaction and nothing signs until you approve.",
        "Full access: Vex runs approved tools without asking each time, including moves of funds. Mode and permission are locked once the session is created.",
      ],
    ],
    [
      "More about When Vex needs you",
      [
        "Show a system notification when an approval, a question or a stopped mission waits for you and Vex is in the background, and once more when an approval is 10 minutes from expiring. It never names the chat, the amount or the token, and it only opens Vex.",
      ],
    ],
    [
      "More about Count on the app icon",
      ["The number of things waiting for you, on Vex's icon in the Dock or on the taskbar. It clears when nothing waits."],
    ],
    [
      "More about Price alerts",
      [
        "Show a system notification when a price alert fires and Vex is in the background. While the vault is locked it says only that an alert fired.",
      ],
    ],
    [
      "More about Wallet activity",
      [
        "Show a system notification when a wallet you follow makes new transactions and Vex is in the background. While the vault is locked it says only that a followed wallet moved.",
      ],
    ],
    [
      "More about Multi-line paste warning",
      ["Ask before pasting multiple lines when the terminal program does not handle bracketed paste."],
    ],
  ];

  it("each More key opens its row's words and closes them again", () => {
    renderGroup(<SettingsPreferences />);
    expect(screen.getAllByRole("button", { name: /^More about / })).toHaveLength(FULL_WORDS.length);
    for (const [name, words] of FULL_WORDS) {
      const more = screen.getByRole("button", { name });
      expect(more.textContent).toBe("More");
      const panel = panelOf(more);
      expect(more.getAttribute("aria-expanded")).toBe("false");
      expect(panel.hidden).toBe(true);
      fireEvent.click(more);
      expect(more.getAttribute("aria-expanded")).toBe("true");
      expect(panel.hidden).toBe(false);
      expect(Array.from(panel.querySelectorAll("p")).map((p) => p.textContent)).toEqual(words);
      fireEvent.click(more);
      expect(more.getAttribute("aria-expanded")).toBe("false");
      expect(panel.hidden).toBe(true);
    }
  });

  it("a More key never flips its row's switch", () => {
    renderGroup(<SettingsPreferences />);
    fireEvent.click(screen.getByRole("button", { name: "More about Show Vex" }));
    expect(useUiStore.getState().vexOpenChat).toBe(true);
  });

  it("the turn-finished switch keeps its whole line in view; it needs no More", () => {
    renderGroup(<SettingsPreferences />);
    const row = element("[data-vex-settings-notifications]");
    expect(row.querySelector(".vex-prf-row__hint")?.textContent).toBe(
      "Notify when a turn finishes while the window is unfocused.",
    );
    expect(row.querySelector("[data-vex-pref-more]")).toBeNull();
  });

  it("words every line without an em dash", () => {
    renderGroup(<SettingsPreferences />);
    expect(element("[data-vex-settings-preferences]").textContent).not.toContain(EM_DASH);
  });
});

describe("the calm layout", () => {
  it("draws the head, then APPEARANCE, CHAT, NOTIFICATIONS and STUDIO as h3 sections over their rows", () => {
    renderGroup(<SettingsPreferences />);
    expect(screen.getByRole("heading", { level: 2, name: "Preferences" })).not.toBeNull();
    expect(screen.getByText("How Vex looks and behaves on this machine.")).not.toBeNull();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Appearance",
      "Chat",
      "Notifications",
      "Studio",
    ]);
    const names = (seam: string): string[] =>
      Array.from(element(`[${seam}]`).querySelectorAll(".vex-prf-row__name")).map((n) => n.textContent ?? "");
    expect(names("data-vex-prefs-appearance")).toEqual(["Show Vex"]);
    expect(names("data-vex-prefs-chat")).toEqual(["Enter key"]);
    expect(names("data-vex-prefs-notifications")).toEqual([
      "When Vex needs you",
      "Count on the app icon",
      "Turn finished",
      "Price alerts",
      "Wallet activity",
    ]);
    expect(names("data-vex-prefs-studio")).toEqual(["Multi-line paste warning"]);
    // Nothing is boxed: the retired framed list is gone from this page.
    expect(document.querySelector(".vex-prefs__list")).toBeNull();
  });

  it("holds the five notification switches as one group named Notifications", () => {
    renderGroup(<SettingsPreferences />);
    const group = screen.getByRole("group", { name: "Notifications" });
    expect(within(group).getAllByRole("switch").map((node) => node.getAttribute("aria-label"))).toEqual([
      "When Vex needs you",
      "Count on the app icon",
      "Turn finished",
      "Price alerts",
      "Wallet activity",
    ]);
  });

  it("each switch is described by its one line", () => {
    renderGroup(<SettingsPreferences />);
    const toggle = screen.getByRole("switch", { name: "Price alerts" });
    const hint = document.getElementById(toggle.getAttribute("aria-describedby") ?? "");
    expect(hint?.textContent).toBe("When a price alert fires and Vex is in the background.");
  });

  it("a press on a switch's name flips it (Cloud's built row)", () => {
    renderGroup(<SettingsPreferences />);
    const toggle = screen.getByRole("switch", { name: "Turn finished" });
    const label = element(`label[for="${toggle.id}"]`);
    expect(label.hasAttribute("data-vex-pref-row-press")).toBe(true);
    fireEvent.click(label);
    expect(useUiStore.getState().notificationsEnabled).toBe(false);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
  });
});

describe("the Enter key", () => {
  it("is a radio group: the chosen one is checked, ticked and the one tab stop", () => {
    renderGroup(<SettingsPreferences />);
    const group = screen.getByRole("radiogroup", { name: "Enter key behavior" });
    const enter = within(group).getByRole("radio", { name: "Enter sends" });
    const modEnter = within(group).getByRole("radio", { name: "Ctrl/Cmd+Enter sends" });
    expect(enter.getAttribute("aria-checked")).toBe("true");
    expect(modEnter.getAttribute("aria-checked")).toBe("false");
    expect(enter.tabIndex).toBe(0);
    expect(modEnter.tabIndex).toBe(-1);
    expect(enter.querySelector(".vex-prf-choice__tick")).not.toBeNull();
    fireEvent.click(modEnter);
    expect(modEnter.getAttribute("aria-checked")).toBe("true");
    expect(enter.getAttribute("aria-checked")).toBe("false");
    expect(modEnter.tabIndex).toBe(0);
    expect(enter.tabIndex).toBe(-1);
  });

  it("moves the choice with the arrow keys, and its focus with it", () => {
    renderGroup(<SettingsPreferences />);
    const group = screen.getByRole("radiogroup", { name: "Enter key behavior" });
    const enter = within(group).getByRole("radio", { name: "Enter sends" });
    const modEnter = within(group).getByRole("radio", { name: "Ctrl/Cmd+Enter sends" });
    enter.focus();
    fireEvent.keyDown(enter, { key: "ArrowRight" });
    expect(getSubmitKeyBehavior()).toBe("mod-enter");
    expect(document.activeElement).toBe(modEnter);
    fireEvent.keyDown(modEnter, { key: "ArrowRight" });
    expect(getSubmitKeyBehavior()).toBe("enter");
    fireEvent.keyDown(enter, { key: "ArrowLeft" });
    expect(getSubmitKeyBehavior()).toBe("mod-enter");
  });

  it("says Shift+Enter always adds a new line", () => {
    renderGroup(<SettingsPreferences />);
    expect(element("[data-vex-settings-enter] .vex-prf-row__hint").textContent).toBe(
      "Shift+Enter always adds a new line.",
    );
  });
});

describe("SettingsPreferences", () => {
  it("offers no theme choice: no Appearance theme row, no theme cube, the room stays dark", () => {
    renderGroup(<SettingsPreferences />);
    expect(document.querySelector("[data-vex-settings-appearance]")).toBeNull();
    expect(document.querySelector("[data-vex-theme-cube]")).toBeNull();
    for (const word of [/Chronos/, /Celeris/, /Match OS/]) {
      expect(screen.queryByText(word)).toBeNull();
    }
    expect(useUiStore.getState().theme).toBe("chronos");
  });

  it("offers no Background row (owner decision, 2026-11-08)", () => {
    renderGroup(<SettingsPreferences />);
    expect(document.querySelector("[data-vex-settings-backdrop]")).toBeNull();
    expect(screen.queryByText("Background")).toBeNull();
    expect(screen.queryByText(/print window of Vex's sidebar/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose image" })).toBeNull();
  });

  it("lets a user re-enable the persisted terminal paste warning after Don't ask again", () => {
    useUiStore.getState().setTerminalPasteWarning(false);
    const view = renderGroup(<SettingsPreferences />);
    const toggle = screen.getByRole("switch", { name: "Multi-line paste warning" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    expect(useUiStore.getState().terminalPasteWarning).toBe(true);
    view.unmount();
    renderGroup(<SettingsPreferences />);
    expect(screen.getByRole("switch", { name: "Multi-line paste warning" }).getAttribute("aria-checked")).toBe("true");
  });

  it("Show Vex writes her one choice, vexOpenChat, never the table pages' slot or the welcome's", () => {
    useUiStore.setState({ vexOpenPages: false, bookOpen: true, welcomeVexShown: true });
    renderGroup(<SettingsPreferences />);
    expect(screen.queryByRole("switch", { name: "Show avatar" })).toBeNull();
    const toggle = screen.getByRole("switch", { name: "Show Vex" });
    fireEvent.click(toggle);
    const off = useUiStore.getState();
    expect(off.vexOpenChat).toBe(false);
    expect(off.vexOpenPages).toBe(false);
    expect(off.bookOpen).toBe(true);
    expect(off.welcomeVexShown).toBe(true);
    expect(off.showAvatar).toBe(true);
    fireEvent.click(toggle);
    expect(useUiStore.getState().vexOpenChat).toBe(true);
    expect(useUiStore.getState().vexOpenPages).toBe(false);
  });

  it("Show Vex's line names the chord this platform binds: ⇧⌘B on a Mac, Ctrl+Shift+B elsewhere", () => {
    expect(showVexHint("darwin")).toBe("Her panel beside chats, approvals and Studio. ⇧⌘B toggles it.");
    expect(showVexHint("win32")).toBe("Her panel beside chats, approvals and Studio. Ctrl+Shift+B toggles it.");
    expect(showVexHint("linux")).toBe("Her panel beside chats, approvals and Studio. Ctrl+Shift+B toggles it.");
    renderGroup(<SettingsPreferences />);
    expect(element("[data-vex-settings-vex-open-chat] .vex-prf-row__hint").textContent).toBe(
      showVexHint(studioPlatform),
    );
  });

  it("the session permission is one line with no control", () => {
    renderGroup(<SettingsPreferences />);
    const line = element("[data-vex-settings-permission]");
    expect(line.querySelector(".vex-prf-row__hint")?.textContent).toBe(
      "Each chat picks Restricted or Full access when it starts.",
    );
    expect(line.querySelector("[role='switch'], [role='radio'], input")).toBeNull();
    // Its one key is its More.
    expect(Array.from(line.querySelectorAll("button")).map((b) => b.getAttribute("aria-label"))).toEqual([
      "More about session permission",
    ]);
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

  it("reads main's setting and writes only its own switch", async () => {
    const setNotificationPreferences = vi.fn(async () => prefs(true));
    Object.defineProperty(window, "vex", {
      value: { settings: { getPreferences: vi.fn(async () => prefs(false)), setNotificationPreferences } },
      configurable: true,
      writable: true,
    });
    renderGroup(<SettingsPreferences />);
    const toggle = screen.getByRole("switch", { name: "Wallet activity" });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("false"));
    fireEvent.click(toggle);
    expect(setNotificationPreferences).toHaveBeenCalledWith({ walletActivityOs: true });
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
  });
});

describe("Vex needs you switches", () => {
  function install(settings: Record<string, unknown>): void {
    Object.defineProperty(window, "vex", { value: { settings }, configurable: true, writable: true });
  }

  it("shows both on by default, first in the notification group", () => {
    renderGroup(<SettingsPreferences />);
    const notify = screen.getByRole("switch", { name: "When Vex needs you" });
    const badge = screen.getByRole("switch", { name: "Count on the app icon" });
    expect(notify.getAttribute("aria-checked")).toBe("true");
    expect(badge.getAttribute("aria-checked")).toBe("true");
    const order = [...document.querySelectorAll('[role="switch"]')].map((node) => node.getAttribute("aria-label"));
    expect(order.indexOf("Count on the app icon")).toBe(order.indexOf("When Vex needs you") + 1);
    expect(order.indexOf("Turn finished")).toBe(order.indexOf("When Vex needs you") + 2);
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
    const notify = screen.getByRole("switch", { name: "When Vex needs you" });
    await waitFor(() => expect(notify.getAttribute("aria-checked")).toBe("false"));
    fireEvent.click(notify);
    expect(setNotificationPreferences).toHaveBeenCalledWith({ needsYouOs: true });
    await waitFor(() => expect(notify.getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(screen.getByRole("switch", { name: "Count on the app icon" }));
    expect(setNotificationPreferences).toHaveBeenLastCalledWith({ needsYouBadge: false });
  });

  it("says when the OS blocks them, and where to allow them, under When Vex needs you", async () => {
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
    expect(line.closest("[data-vex-settings-needs-you-notifications]")).not.toBeNull();
    // It stands in view, not behind More.
    expect(line.closest("[data-vex-pref-more-panel]")).toBeNull();
  });

  it("says nothing while the OS reports no refusal, and on a Mac a line under the group names where to look", async () => {
    install({
      getPreferences: vi.fn(async () => ({ ok: true, data: { notifications: ALL_ON } })),
      getNotificationStatus: vi.fn(async () => ({ ok: true, data: { os: "available", platform: "mac" } })),
    });
    renderGroup(<SettingsPreferences />);
    const where = await screen.findByText(/If none appear, allow Vex in System Settings > Notifications\./);
    // In view under the group, not behind More.
    expect(where.closest("[data-vex-pref-more-panel]")).toBeNull();
    expect(where.closest("[data-vex-settings-notify-mac-hint]")).not.toBeNull();
    expect(document.querySelector("[data-vex-settings-notify-os]")).toBeNull();
  });

  it("shows the Mac line on a Mac only", async () => {
    install({
      getPreferences: vi.fn(async () => ({ ok: true, data: { notifications: ALL_ON } })),
      getNotificationStatus: vi.fn(async () => ({ ok: true, data: { os: "available", platform: "windows" } })),
    });
    renderGroup(<SettingsPreferences />);
    await screen.findByText("When Vex needs you");
    await Promise.resolve();
    expect(document.querySelector("[data-vex-settings-notify-mac-hint]")).toBeNull();
    expect(screen.queryByText(/If none appear/)).toBeNull();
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
