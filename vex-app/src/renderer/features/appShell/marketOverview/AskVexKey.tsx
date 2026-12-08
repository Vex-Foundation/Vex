/**
 * "Ask Vex" on an overview row: opens a new chat with a question about that
 * row already written, through the same hand-off Agent Scan's rows use
 * (`openCreateSession`). Nothing is sent until the user creates the session.
 */

import type { JSX } from "react";
import type { MarketVenue } from "@vex-lib/market-overview/ticker.js";
import { useUiStore } from "../../../stores/uiStore.js";
import { changeText, venueName } from "./overview-format.js";

/**
 * A ticker as it may appear in a drafted question. The text comes from an
 * exchange or a pool, so anything but a plain ticker is replaced rather than
 * written into the user's message.
 */
export function tickerForPrompt(raw: string | null): string | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  return /^[A-Za-z0-9][A-Za-z0-9._:-]{0,31}$/.test(trimmed) ? trimmed : null;
}

export function moverQuestion(row: {
  readonly base: string;
  readonly venue: MarketVenue;
  readonly symbol: string;
  readonly changePct24h: number;
}): string {
  const base = tickerForPrompt(row.base);
  const market = tickerForPrompt(row.symbol);
  const subject = base ?? "this asset";
  const where = market === null ? venueName(row.venue) : `${venueName(row.venue)} ${market}`;
  return `${subject} is ${changeText(row.changePct24h)} over 24 hours on ${where}. What is moving it, and where does it trade?`;
}

export function lookupQuestion(symbol: string | null, marketName: string): string {
  const subject = tickerForPrompt(symbol) ?? "this coin";
  return `Tell me about ${subject} on ${marketName}: how deep is it, and is it the best place to trade ${subject}?`;
}

export function AskVexKey({ message, label }: { readonly message: string; readonly label: string }): JSX.Element {
  const openCreateSession = useUiStore((s) => s.openCreateSession);
  return (
    <button
      type="button"
      className="vex-mk__key"
      aria-label={`Ask Vex about ${label}`}
      data-testid="overview-ask-vex"
      onClick={() => openCreateSession(message)}
    >
      Ask Vex
    </button>
  );
}
