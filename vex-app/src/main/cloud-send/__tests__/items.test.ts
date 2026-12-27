import { describe, expect, it } from "vitest";
import type { FollowedWalletRow } from "@vex-agent/db/repos/followed-wallets.js";
import type { PriceAlertRow, WatchlistItemRow } from "@vex-agent/db/repos/price-alerts.js";
import type { UserMcpServer } from "@vex-agent/db/repos/user-mcp.js";
import { checkEndpoint } from "@vex-agent/user-mcp/egress.js";
import {
  alertDraft,
  chatDraft,
  type Draft,
  memoryDraft,
  missionDraft,
  profileDrafts,
  toolDraft,
  walletDraft,
  watchlistDraft,
} from "../items.js";
import { cloudImportRequestSchema } from "../wire.js";
import { REASONS } from "../words.js";

const AT = "2026-12-01T00:00:00.000Z";
const KEY = `sk-ant-${"a1B2".repeat(8)}`;
const token = { assetKind: "token", chain: "base", address: "0x00000000000000000000000000000000000000bb", assetKey: "k", label: "TEST", quoteAsset: null, createdAt: AT } as const;
const watch = (over: Partial<WatchlistItemRow> = {}): WatchlistItemRow => ({ id: "w", ...token, ...over });
const alert = (over: Partial<PriceAlertRow> = {}): PriceAlertRow => ({
  id: "a", ...token, condition: "above", value: "4000.5", referencePrice: "1", triggerPrice: "4000.5", direction: "above",
  note: null, origin: "app", sessionId: null, status: "active", triggeredAt: null, triggeredPrice: null, acknowledgedAt: null, ...over,
});
const wallet = (over: Partial<FollowedWalletRow> = {}): FollowedWalletRow => ({
  id: "f", chain: "base", chainId: 8453, address: token.address, label: null, cursor: "0xcursor", checkedAt: AT,
  readStatus: "ok", readReason: null, origin: "app", sessionId: "s", createdAt: AT, ...over,
});
const server = (over: Partial<UserMcpServer> = {}): UserMcpServer => ({
  id: "t", name: "Docs", endpoint: "https://mcp.example.com/sse", networkScope: "public", hasToken: true, status: "active",
  failures: 0, lastCheckedAt: null, lastError: null, createdAt: new Date(AT), ...over,
});
const tool = (over: Partial<UserMcpServer> = {}) => toolDraft(server(over), checkEndpoint);

function blockedFor(draft: Draft, reason: string): void {
  expect(draft.option).toMatchObject({ state: "blocked", reason });
  expect(draft.build()).toEqual({ reason });
  // Edited words never open a blocked item.
  expect(draft.build("Fine words")).toEqual({ reason });
}

describe("markets", () => {
  it("shows a long name exactly as it is sent", () => {
    for (const draft of [watchlistDraft(watch({ label: "L".repeat(120) })), alertDraft(alert({ label: "L".repeat(120) }))]) {
      const built = draft.build();
      expect(draft.option.label).toBe("L".repeat(80));
      expect("item" in built && "label" in built.item && built.item.label).toBe(draft.option.label);
    }
  });

  it("sends a token by chain and address, and a Lighter market by its symbol", () => {
    expect(watchlistDraft(watch()).build()).toEqual({
      item: { kind: "watchlist", asset: { type: "token", chain: "base", address: token.address }, label: "TEST" },
    });
    expect(watchlistDraft(watch({ assetKind: "lighter_spot", chain: "rhc", address: "2048", label: "ETH/USDG", quoteAsset: "USDG" })).build()).toEqual({
      item: { kind: "watchlist", asset: { type: "lighter", environment: "rhc", product: "spot", symbol: "ETH/USDG" }, label: "ETH/USDG" },
    });
  });

  it("sends an alert's own condition and value, not its history", () => {
    expect(alertDraft(alert({ note: "take\na look" })).build()).toEqual({
      item: {
        kind: "alert", asset: { type: "token", chain: "base", address: token.address }, label: "TEST",
        condition: "above", value: "4000.5", note: "take a look",
      },
    });
    blockedFor(alertDraft(alert({ status: "triggered" })), REASONS.alertFired);
    blockedFor(alertDraft(alert({ status: "cancelled" })), REASONS.alertCancelled);
    blockedFor(alertDraft(alert({ note: KEY })), REASONS.secret);
  });

  it("sends a followed address and its label, and nothing that says whose it is", () => {
    expect(walletDraft(wallet({ label: "Main" })).build()).toEqual({
      item: { kind: "wallet", chain: "base", address: token.address, label: "Main" },
    });
    blockedFor(walletDraft(wallet({ label: "password: hunter22" })), REASONS.secret);
  });
});

describe("memories", () => {
  const memory = (summary: string, active = true) => memoryDraft({ id: 7, title: "Style", summary, active });

  it("sends the summary, or the words the user made of it", () => {
    const draft = memory("Prefers\nsmall positions.");
    expect(draft.option).toMatchObject({ id: "7", state: "ready", text: "Prefers small positions.", maxText: 280 });
    expect(draft.build()).toEqual({ item: { kind: "memory", text: "Prefers small positions." } });
    expect(draft.build("Small positions.")).toEqual({ item: { kind: "memory", text: "Small positions." } });
  });

  it("asks for a shorter one when it is too long", () => {
    const draft = memory("x ".repeat(200));
    expect(draft.option).toMatchObject({ state: "edit", reason: REASONS.tooLong(280) });
    expect(draft.build()).toEqual({ reason: REASONS.tooLong(280) });
    expect(draft.build("Short.")).toEqual({ item: { kind: "memory", text: "Short." } });
  });

  it("refuses a secret, stored or typed, and does not repeat it", () => {
    blockedFor(memory(`Uses ${KEY}`), REASONS.secret);
    blockedFor(memory(`${"x ".repeat(200)} ${KEY}`), REASONS.secret);
    expect(JSON.stringify(memory(`Uses ${KEY}`).option)).not.toContain(KEY);
    expect(memory("Fine.").build(`Uses ${KEY}`)).toEqual({ reason: REASONS.secret });
    expect(memory("Fine.").build(" \n ")).toEqual({ reason: REASONS.empty });
  });

  it("refuses one that is no longer in use", () => blockedFor(memory("Old.", false), REASONS.memoryInactive));
});

describe("chats and missions", () => {
  it("a chat goes only with a summary the user has seen", () => {
    const draft = chatDraft({ id: "c", title: "Funding\nrates", startedAt: AT, hasSummary: true, hasText: true });
    expect(draft.option).toMatchObject({ state: "edit", hasSummary: true, reason: REASONS.chatReadSummary });
    expect(draft.build()).toEqual({ reason: REASONS.chatReadSummary });
    expect(draft.build("One.\r\nTwo.")).toEqual({ item: { kind: "chat", title: "Funding rates", summary: "One.\nTwo." } });
    expect(draft.build(KEY)).toEqual({ reason: REASONS.secret });
    expect(draft.build("x".repeat(4_001))).toEqual({ reason: REASONS.tooLong(4_000) });
  });

  it("an empty chat cannot go, and a title with a secret is left out", () => {
    blockedFor(chatDraft({ id: "c", title: null, startedAt: AT, hasSummary: false, hasText: false }), REASONS.chatEmpty);
    expect(chatDraft({ id: "c", title: KEY, startedAt: AT, hasSummary: false, hasText: true }).option.label).toBe("Untitled chat");
  });

  it("a mission sends its goal only, and says when it still runs", () => {
    const draft = missionDraft({ id: "m", title: null, goal: "Watch ETH.\nTell me.", running: true });
    expect(draft.option).toMatchObject({ state: "ready", warning: REASONS.missionRunning, text: "Watch ETH.\nTell me." });
    expect(draft.build()).toEqual({ item: { kind: "mission", title: null, goal: "Watch ETH.\nTell me." } });
    expect(missionDraft({ id: "m", title: "A", goal: "B", running: false }).option.warning).toBeNull();
  });
});

describe("profile", () => {
  it("offers only the three values, and only those that are set", () => {
    const all = { displayName: "Ada", timezone: "Europe/Warsaw", stylePreset: "concise", riskAppetite: "aggressive", instructionsMd: "Be bold" };
    expect(profileDrafts(all).map((draft) => draft.build())).toEqual([
      { item: { kind: "profile", field: "display_name", value: "Ada" } },
      { item: { kind: "profile", field: "timezone", value: "Europe/Warsaw" } },
      { item: { kind: "profile", field: "response_style", value: "concise" } },
    ]);
    expect(profileDrafts({ displayName: null, timezone: null, stylePreset: "default" })).toEqual([]);
  });

  it("refuses a style with no match, an unknown zone and a name with a link", () => {
    const [name, zone, style] = profileDrafts({ displayName: "www.evil.test", timezone: "Mars/Base", stylePreset: "cynical" });
    blockedFor(name as Draft, REASONS.nameRule);
    blockedFor(zone as Draft, REASONS.timezoneRule);
    blockedFor(style as Draft, REASONS.noStyle);
  });
});

describe("a name that is cut to size", () => {
  it("may be cut inside a joined emoji and still goes", () => {
    const title = `${"x".repeat(116)}!\u{1F468}\u200D\u{1F469}\u200D\u{1F467}`;
    const sent = `${"x".repeat(116)}!\u{1F468}`;
    for (const built of [
      chatDraft({ id: "c", title, startedAt: AT, hasSummary: true, hasText: true }).build("Fine."),
      missionDraft({ id: "m", title, goal: "B", running: false }).build(),
    ]) {
      if (!("item" in built)) throw new Error("refused");
      expect(built.item).toMatchObject({ title: sent });
      const request = { requestKey: "3f0c9c1e-6a57-4a0e-9b1c-2f2b8c1d7e10", items: [built.item] };
      expect(cloudImportRequestSchema.safeParse(request).success).toBe(true);
    }
  });

  const half = (at: number): string => `${"x".repeat(at)} 0x${"ab12".repeat(16)}`;

  it("is searched whole, so no half of a key goes", () => {
    blockedFor(watchlistDraft(watch({ label: half(70) })), REASONS.secret);
    blockedFor(alertDraft(alert({ label: half(70) })), REASONS.secret);
    blockedFor(tool({ name: half(90) }), REASONS.secret);
    const chat = chatDraft({ id: "c", title: half(105), startedAt: AT, hasSummary: true, hasText: true });
    expect(chat.option.label).toBe("Untitled chat");
    expect(chat.build("Fine.")).toMatchObject({ item: { title: "Untitled chat" } });
    expect(missionDraft({ id: "m", title: half(105), goal: "B", running: false }).build()).toMatchObject({ item: { title: null } });
  });
});

describe("tools", () => {
  it("shows a long address whole, as it is sent", () => {
    const endpoint = `https://mcp.example.com/${"docs/".repeat(200)}mcp`;
    const draft = tool({ endpoint });
    expect(draft.option.detail).toBe(endpoint);
    expect(draft.build()).toMatchObject({ item: { endpoint } });
  });

  it("sends the name and the address, never that a token exists", () => {
    expect(tool().build()).toEqual({ item: { kind: "tool", name: "Docs", endpoint: "https://mcp.example.com/sse" } });
    expect(JSON.stringify(tool().option)).not.toMatch(/token/i);
  });

  it.each([
    ["http://localhost:8080/mcp", REASONS.toolLocal],
    ["https://127.0.0.1/mcp", REASONS.toolLocal],
    ["https://192.168.1.5/mcp", REASONS.toolAddress],
    ["http://mcp.example.com/", REASONS.toolAddress],
    ["https://user:pass@mcp.example.com/", REASONS.toolSignIn],
    ["https://mcp.example.com/?key=1", REASONS.toolSignIn],
    ["https://mcp.example.com/?", REASONS.toolSignIn],
    ["https://mcp.example.com/s/9f3b2c71-55aa-4a0e-9b1c-2f2b8c1d7e10/mcp", REASONS.toolSignIn],
  ])("refuses %s", (endpoint, reason) => blockedFor(tool({ endpoint }), reason));

  it("shows only the host of an address that may hold a sign-in", () => {
    expect(tool({ endpoint: "https://mcp.example.com/?key=abc" }).option.detail).toBe("mcp.example.com");
  });
});
