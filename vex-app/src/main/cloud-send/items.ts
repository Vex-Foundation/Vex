/**
 * From a saved row to what the user sees and what would be sent.
 *
 * One function per kind makes both, so the list never offers what a sending
 * would refuse. Pure: no store, no network. A followed address goes as an
 * address and a label and nothing else, whoever owns it.
 */

import { CLOUD_SEND_TEXT_LIMITS, type CloudSendOption } from "@shared/schemas/cloud-send.js";
import { cleanLine, cleanText, clip } from "@shared/plain-text.js";
import { isKnownTimezone, isPlainDisplayName } from "@shared/schemas/user-profile.js";
import type { FollowedWalletRow } from "@vex-agent/db/repos/followed-wallets.js";
import type { PriceAlertRow, WatchlistItemRow } from "@vex-agent/db/repos/price-alerts.js";
import type { UserProfile } from "@vex-agent/db/repos/soul.js";
import type { UserMcpServer } from "@vex-agent/db/repos/user-mcp.js";
import type { EndpointCheck } from "@vex-agent/user-mcp/egress.js";
import type { ChatRow, MemoryRow, MissionRow } from "../database/cloud-send-db.js";
import { addressHoldsSecret } from "./endpoint.js";
import { holdsSecret } from "./secrets.js";
import type { CloudImportAsset, CloudImportItem } from "./wire.js";
import { REASONS } from "./words.js";

export type Built = { readonly item: CloudImportItem } | { readonly reason: string };

/** An option before its seal is made. */
export type DraftOption = Omit<CloudSendOption, "seal">;

export interface Draft {
  readonly option: DraftOption;
  /** What would go besides the words the user edits, or null when the item cannot go. */
  readonly fixed: object | null;
  /** What to send, with the words the user edited where the kind allows it. */
  readonly build: (text?: string) => Built;
}

interface Shown {
  readonly id: string;
  readonly label: string;
  readonly detail: string | null;
}

/** An item without words of its own to edit: it goes as it is, or not at all. */
function fixed(shown: Shown, built: Built): Draft {
  const reason = "reason" in built ? built.reason : null;
  return {
    option: option(shown, { state: reason === null ? "ready" : "blocked", reason }),
    fixed: "item" in built ? built.item : null,
    build: () => built,
  };
}

function option(shown: Shown, over: Partial<DraftOption>): DraftOption {
  return {
    id: shown.id,
    label: clip(cleanLine(shown.label), 200) || "Unnamed",
    detail: shown.detail === null ? null : clip(cleanLine(shown.detail), 2_000),
    state: "ready",
    reason: null,
    warning: null,
    text: null,
    maxText: null,
    hasSummary: null,
    ...over,
  };
}

/** The item, unless one of its words, whole and not yet cut to size, looks like a secret. */
function unlessSecret(item: CloudImportItem, words: readonly (string | null)[]): Built {
  return words.some((word) => word !== null && holdsSecret(word)) ? { reason: REASONS.secret } : { item };
}

// Markets

type MarketRow = Pick<WatchlistItemRow, "assetKind" | "chain" | "address" | "label">;

/** The market in Cloud's words. A Lighter row is always labelled by its market's own symbol. */
function assetOf(row: MarketRow): CloudImportAsset | null {
  if (row.assetKind === "token") return { type: "token", chain: row.chain, address: row.address };
  const symbol = cleanLine(row.label);
  if ((row.chain !== "core" && row.chain !== "rhc") || symbol.length === 0 || symbol.length > 32) return null;
  return {
    type: "lighter",
    environment: row.chain,
    product: row.assetKind === "lighter_spot" ? "spot" : "perp",
    symbol,
  };
}

function placeOf(row: MarketRow): string {
  if (row.assetKind === "token") return `${row.chain}, ${row.address}`;
  return `Lighter ${row.chain === "rhc" ? "RHC" : "Core"} ${row.assetKind === "lighter_spot" ? "spot" : "perp"}`;
}

export function watchlistDraft(row: WatchlistItemRow): Draft {
  const asset = assetOf(row);
  const label = clip(cleanLine(row.label), 80);
  return fixed(
    { id: row.id, label: label || row.label, detail: placeOf(row) },
    asset === null || label === "" ? { reason: REASONS.unusual } : unlessSecret({ kind: "watchlist", asset, label }, [row.label]),
  );
}

const CONDITIONS = { above: "Above", below: "Below", rises_pct: "Rises", falls_pct: "Falls" } as const;

export function alertDraft(row: PriceAlertRow): Draft {
  const asset = assetOf(row);
  const label = clip(cleanLine(row.label), 80);
  const note = row.note === null ? null : cleanLine(row.note) || null;
  const moves = row.condition === "rises_pct" || row.condition === "falls_pct";
  const amount = moves ? `${row.value}%` : `${row.value} ${row.quoteAsset ?? "USD"}`;
  const built = ((): Built => {
    if (row.status === "triggered") return { reason: REASONS.alertFired };
    if (row.status === "cancelled") return { reason: REASONS.alertCancelled };
    if (asset === null || label === "" || row.value.length > 40 || (note?.length ?? 0) > 140) return { reason: REASONS.unusual };
    return unlessSecret({ kind: "alert", asset, label, condition: row.condition, value: row.value, note }, [row.label, row.note]);
  })();
  const words = `${CONDITIONS[row.condition]} ${amount}, ${placeOf(row)}${note === null ? "" : `. Note: ${note}`}`;
  return fixed({ id: row.id, label: label || row.label, detail: words }, built);
}

export function walletDraft(row: FollowedWalletRow): Draft {
  const label = row.label === null ? null : cleanLine(row.label) || null;
  return fixed(
    { id: row.id, label: label ?? row.address, detail: `${row.chain}, ${row.address}` },
    (label?.length ?? 0) > 40
      ? { reason: REASONS.unusual }
      : unlessSecret({ kind: "wallet", chain: row.chain, address: row.address, label }, [label]),
  );
}

// Memories and missions: words the user may edit

function edited(
  shown: Shown,
  stored: string,
  max: number,
  clean: (value: string) => string,
  /** What goes with the words. */
  fixed: object,
  build: (text: string) => Built,
  over: Partial<DraftOption> = {},
): Draft {
  const check = (text: string): Built => {
    if (text === "") return { reason: REASONS.empty };
    if (text.length > max) return { reason: REASONS.tooLong(max) };
    return holdsSecret(text) ? { reason: REASONS.secret } : build(text);
  };
  const text = clean(stored);
  const asStored = check(text);
  const reason = "reason" in asStored ? asStored.reason : null;
  // Too long can be mended by the user; anything else cannot.
  const blocked = reason !== null && (text.length <= max || holdsSecret(text));
  if (blocked) {
    const why = holdsSecret(text) ? REASONS.secret : reason;
    return {
      // A secret is not repeated on the screen either.
      option: option(why === REASONS.secret ? { ...shown, detail: null } : shown, { ...over, state: "blocked", reason: why }),
      fixed: null,
      build: () => ({ reason: why }),
    };
  }
  return {
    option: option(shown, {
      ...over,
      state: reason === null ? "ready" : "edit",
      reason,
      text: clip(text, 20_000),
      maxText: max,
    }),
    fixed,
    build: (words) => (words === undefined ? asStored : check(clean(words))),
  };
}

function refusedDraft(shown: Shown, reason: string): Draft {
  return fixed(shown, { reason });
}

export function memoryDraft(row: MemoryRow): Draft {
  const shown = { id: String(row.id), label: holdsSecret(row.title) ? "Memory" : row.title, detail: null };
  if (!row.active) return refusedDraft(shown, REASONS.memoryInactive);
  return edited(shown, row.summary, CLOUD_SEND_TEXT_LIMITS.memory, cleanLine, {}, (text) => ({ item: { kind: "memory", text } }));
}

export function missionDraft(row: MissionRow): Draft {
  const name = row.title === null ? null : clip(cleanLine(row.title), 120) || null;
  const title = holdsSecret(row.title ?? "") ? null : name;
  const shown = { id: row.id, label: title ?? "Untitled mission", detail: null };
  return edited(
    shown,
    row.goal ?? "",
    CLOUD_SEND_TEXT_LIMITS.mission,
    cleanText,
    { title },
    (goal) => ({ item: { kind: "mission", title, goal } }),
    row.running ? { warning: REASONS.missionRunning } : {},
  );
}

export function chatDraft(row: ChatRow): Draft {
  const name = clip(cleanLine(row.title ?? ""), 120) || "Untitled chat";
  const title = holdsSecret(row.title ?? "") ? "Untitled chat" : name;
  const shown = { id: row.id, label: title, detail: `Started ${row.startedAt.slice(0, 10)}` };
  if (!row.hasSummary && !row.hasText) return refusedDraft(shown, REASONS.chatEmpty);
  const max = CLOUD_SEND_TEXT_LIMITS.chat;
  const reason = row.hasSummary ? REASONS.chatReadSummary : REASONS.chatNeedsSummary;
  return {
    option: option(shown, { state: "edit", reason, maxText: max, hasSummary: row.hasSummary }),
    fixed: { title },
    build: (words) => {
      if (words === undefined) return { reason };
      const summary = cleanText(words);
      if (summary === "") return { reason: REASONS.empty };
      if (summary.length > max) return { reason: REASONS.tooLong(max) };
      return unlessSecret({ kind: "chat", title, summary }, [summary]);
    },
  };
}

// Profile and tools

/** The reply styles both apps have, in the words sent. */
const REPLY_STYLES: Readonly<Record<string, string>> = { concise: "concise" };

/** The three values that may go. Work, instructions, traits and risk appetite never do. */
export function profileDrafts(profile: Pick<UserProfile, "displayName" | "timezone" | "stylePreset">): Draft[] {
  const drafts: Draft[] = [];
  const { displayName, timezone, stylePreset } = profile;
  if (displayName !== null) {
    const value = displayName.trim();
    drafts.push(
      fixed(
        { id: "display_name", label: "Your name", detail: value },
        value === "" || value.length > 64 || !isPlainDisplayName(value) || cleanLine(value) !== value
          ? { reason: REASONS.nameRule }
          : unlessSecret({ kind: "profile", field: "display_name", value }, [value]),
      ),
    );
  }
  if (timezone !== null)
    drafts.push(
      fixed(
        { id: "timezone", label: "Time zone", detail: timezone },
        isKnownTimezone(timezone)
          ? { item: { kind: "profile", field: "timezone", value: timezone } }
          : { reason: REASONS.timezoneRule },
      ),
    );
  if (stylePreset !== null && stylePreset !== "default") {
    const value = Object.hasOwn(REPLY_STYLES, stylePreset) ? REPLY_STYLES[stylePreset] : undefined;
    drafts.push(
      fixed(
        { id: "response_style", label: "Reply style", detail: stylePreset },
        value === undefined ? { reason: REASONS.noStyle } : { item: { kind: "profile", field: "response_style", value } },
      ),
    );
  }
  return drafts;
}

/** `check` is the rule Vex itself uses before it connects to a server. */
export function toolDraft(server: UserMcpServer, check: (endpoint: string) => EndpointCheck): Draft {
  const name = clip(cleanLine(server.name), 100);
  const built = ((): Built => {
    const checked = check(server.endpoint);
    if (!checked.ok)
      return { reason: checked.code === "credentials_in_url" ? REASONS.toolSignIn : REASONS.toolAddress };
    if (checked.networkScope === "local" || server.networkScope === "local") return { reason: REASONS.toolLocal };
    if (server.endpoint.includes("?") || addressHoldsSecret(checked.endpoint)) return { reason: REASONS.toolSignIn };
    if (name === "" || checked.endpoint.length > 2_000) return { reason: REASONS.unusual };
    return unlessSecret({ kind: "tool", name, endpoint: checked.endpoint }, [server.name]);
  })();
  // An address that may hold a sign-in shows only its host.
  const detail = "item" in built && built.item.kind === "tool" ? built.item.endpoint : hostOf(server.endpoint);
  return fixed({ id: server.id, label: name, detail }, built);
}

function hostOf(endpoint: string): string | null {
  try {
    return new URL(endpoint).host;
  } catch {
    return null;
  }
}
