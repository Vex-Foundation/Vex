/**
 * `wallet-activity-bridge`: a followed wallet's notice reaches every window,
 * and an OS notification only when no window is focused, the user has not
 * turned them off, with a generic body while the vault is locked. Driven
 * through the REAL bus emitter; the focus case through the REAL notice helper.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({
  focused: null as object | null,
  shown: [] as Array<{ title: string; body: string }>,
}));

vi.mock("electron", () => ({
  BrowserWindow: { getFocusedWindow: () => electron.focused },
  Notification: class {
    static isSupported(): boolean {
      return true;
    }
    private readonly notice: { title: string; body: string };
    constructor(notice: { title: string; body: string }) {
      this.notice = notice;
    }
    on(): void {}
    show(): void {
      electron.shown.push(this.notice);
    }
  },
}));
vi.mock("../../logger/index.js", () => ({
  log: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../preferences/store.js", () => ({ preferencesStore: { load: vi.fn() } }));
vi.mock("../../secrets/session.js", () => ({ isSecretSessionUnlocked: () => false }));
vi.mock("../../windows/main-window-ref.js", () => ({ getMainWindow: () => null, openMainWindow: async () => null }));
vi.mock("../../lifecycle/broadcast.js", () => ({ broadcastToAllWindows: vi.fn() }));

const { EV } = await import("@shared/ipc/channels.js");
const { LOCKED_WALLET_ACTIVITY_BODY, WALLET_ACTIVITY_TITLE } = await import("@shared/alerts-copy.js");
const { emitWalletActivity, onWalletActivity } = await import("@vex-agent/followed-wallets/wallet-activity-bus.js");
const { showBackgroundNotice } = await import("../../notifications/background-notice.js");
const { setupWalletActivityBridge } = await import("../wallet-activity-bridge.js");
type Deps = import("../wallet-activity-bridge.js").WalletActivityBridgeDeps;
type Window = import("../price-alert-bridge.js").WatchlistWindow;

const EVM = "0xd8da6bf26964af9d7eed9e03e53415d37aa96045";
const ACTIVITY = {
  activityId: "22222222-2222-4222-8222-222222222222",
  walletId: "11111111-1111-4111-8111-111111111111",
  chain: "base",
  chainId: 8453,
  address: EVM,
  label: "Vitalik",
  latest: "0x" + "b".repeat(64),
  count: 3,
  capped: false,
  direction: "received",
  detectedAt: "2026-12-07T12:05:00.000Z",
} as const;

function fakeWindow(): Window & { readonly sent: string[] } {
  const sent: string[] = [];
  return {
    sent,
    isMinimized: () => false,
    restore: () => undefined,
    show: () => undefined,
    focus: () => undefined,
    isDestroyed: () => false,
    webContents: { send: (channel: string) => sent.push(channel) },
  };
}

function deps(over: Partial<Deps> = {}) {
  const broadcast = vi.fn();
  const showNotice = vi.fn((_notice: { title: string; body: string; onClick?: () => void }) => true);
  const base: Deps = {
    subscribe: onWalletActivity,
    broadcast,
    showNotice,
    osNoticesEnabled: async () => true,
    isUnlocked: () => true,
    getWindow: () => null,
    createWindow: async () => fakeWindow(),
  };
  return { deps: { ...base, ...over }, broadcast, showNotice };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

let teardown: (() => void) | null = null;

beforeEach(() => {
  teardown?.();
  teardown = null;
  electron.focused = null;
  electron.shown.length = 0;
});

describe("wallet activity bridge", () => {
  it("broadcasts the validated event and shows the sentence while unlocked", async () => {
    const { deps: d, broadcast, showNotice } = deps();
    teardown = setupWalletActivityBridge(d);
    emitWalletActivity(ACTIVITY);
    await settle();
    expect(broadcast).toHaveBeenCalledWith(EV.followedWallets.activity, { type: "engine.followed_wallets.activity", ...ACTIVITY });
    expect(showNotice).toHaveBeenCalledWith(
      expect.objectContaining({ title: WALLET_ACTIVITY_TITLE, body: "Vitalik on Base: 3 new transactions, the newest received." }),
    );
  });

  it("hides the address, label and count while the vault is locked", async () => {
    const { deps: d, showNotice } = deps({ isUnlocked: () => false });
    teardown = setupWalletActivityBridge(d);
    emitWalletActivity(ACTIVITY);
    await settle();
    expect(showNotice).toHaveBeenCalledWith(expect.objectContaining({ body: LOCKED_WALLET_ACTIVITY_BODY }));
    expect(JSON.stringify(showNotice.mock.calls)).not.toContain("Vitalik");
  });

  it("shows no OS notification when the setting is off, but still broadcasts", async () => {
    const { deps: d, broadcast, showNotice } = deps({ osNoticesEnabled: async () => false });
    teardown = setupWalletActivityBridge(d);
    emitWalletActivity(ACTIVITY);
    await settle();
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(showNotice).not.toHaveBeenCalled();
  });

  it("shows no OS notification while a Vex window is focused, and one when none is", async () => {
    const { deps: d, broadcast } = deps({ showNotice: showBackgroundNotice });
    teardown = setupWalletActivityBridge(d);
    electron.focused = {};
    emitWalletActivity(ACTIVITY);
    await settle();
    expect(broadcast).toHaveBeenCalledTimes(1);
    expect(electron.shown).toEqual([]);
    electron.focused = null;
    emitWalletActivity(ACTIVITY);
    await settle();
    expect(electron.shown).toEqual([{ title: WALLET_ACTIVITY_TITLE, body: "Vitalik on Base: 3 new transactions, the newest received." }]);
  });

  it("opens the Watchlist on a click", async () => {
    const win = fakeWindow();
    const { deps: d, showNotice } = deps({ getWindow: () => win });
    teardown = setupWalletActivityBridge(d);
    emitWalletActivity(ACTIVITY);
    await settle();
    const [notice] = showNotice.mock.calls[0] ?? [];
    notice?.onClick?.();
    await settle();
    expect(win.sent).toEqual([EV.alerts.openWatchlist]);
  });

  it("drops an event that does not match the shared contract", async () => {
    const { deps: d, broadcast } = deps();
    teardown = setupWalletActivityBridge(d);
    emitWalletActivity({ ...ACTIVITY, count: 0 });
    await settle();
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("stops listening after teardown", async () => {
    const { deps: d, broadcast } = deps();
    setupWalletActivityBridge(d)();
    emitWalletActivity(ACTIVITY);
    await settle();
    expect(broadcast).not.toHaveBeenCalled();
  });
});
