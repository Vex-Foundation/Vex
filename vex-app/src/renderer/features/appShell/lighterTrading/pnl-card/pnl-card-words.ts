/**
 * Every word the PnL card (`PnlCardDialog`) and its saved picture
 * (`pnl-picture.ts`) show, and the helpers that format one position's facts
 * into them. VEX Cloud's card words (#107, `pnl-card-words.ts`) in English,
 * with desktop's honest additions: "Return on initial margin" for a cross
 * position, whose return is measured against the margin its leverage asks
 * for rather than an allocation, and the lines a card says where Lighter sent
 * no figure. Nothing here computes a figure: `pnl-card-facts.ts` carries
 * every one, and these only format it.
 *
 * Pure: no React, no IO.
 */

import { wholeLeverageDisplay } from "../leverage-display.js";

export const PNL_CARD_WORDS = {
  side: { long: "Long", short: "Short" },
  /** The key on a position's row, and the dialog's kicker. */
  key: "PnL card",
  mode: { isolated: "isolated", cross: "cross" },
  basis: {
    /** An isolated position: the return over the margin Lighter allocated to it. */
    margin: "Return on margin",
    /** A cross position: the return over its initial margin (value x its fraction). */
    initialMargin: "Return on initial margin",
  },
  entry: "Entry",
  mark: "Mark",
  funding: "Funding so far",
  open: "Open for",
  noMark: "No mark price right now.",
  /** The position left the account read while its card was open. */
  closed: "This position is closed.",
  noPnl: "No PnL from Lighter right now.",
  noReturn: "No margin figure, so no return.",
  /** Under the rows: what the figure is, and that funding is not inside it. */
  pnlNote: "PnL is Lighter's unrealized PnL. Funding is shown apart and is not in it.",
  includeAmount: "Include the amount",
  save: "Save picture",
  saving: "Saving…",
  saved: "Picture saved.",
  pictureFailed: "Could not draw the picture.",
  saveFailed: "Could not save the picture.",
  mainnet: "Mainnet",
  realFunds: "Real funds",
} as const;

/** The picture's own words: they leave the app (Cloud's `PNL_PICTURE_WORDS`). */
export const PNL_PICTURE_WORDS = {
  network: "Mainnet",
  funds: "Real funds",
  result: { up: "Open profit", down: "Open loss", flat: "Open result" },
  /** The cell of how long it has been open (the card's row says "Open for"). */
  open: "Open",
  product: "An AI trading agent, inside your limits.",
} as const;

/** The site the picture names in its foot. */
export const PICTURE_HOST = "projectvex.ai";

/** The direction a rendered signed figure shows. */
export type FigureSign = "up" | "down" | "flat";

/** Reads the sign the formatter rendered (after rounding), never the raw number. */
export function signOf(text: string): FigureSign {
  return /[-−]/.test(text) ? "down" : text.includes("+") ? "up" : "flat";
}

const EN = "en-US";

/** The return with one decimal and its sign: "+11.3%", "-6.1%", "0.0%". */
export function returnText(fraction: number): string {
  return new Intl.NumberFormat(EN, {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    signDisplay: "exceptZero",
  }).format(fraction);
}

/**
 * A decimal string with two decimals and its sign, grouped, without the
 * unit: "+1.77", "-0.05", "0.00". Formatted from the exact string's number;
 * money figures here are display only.
 */
export function signedAmount(decimal: string): string {
  return new Intl.NumberFormat(EN, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    signDisplay: "exceptZero",
  }).format(Number(decimal));
}

/**
 * A figure as Lighter sent it, two decimals, grouped, a minus where Lighter
 * sent one and NO plus: funding's sign is Lighter's own and is not read here
 * as a gain or a loss.
 */
export function plainAmount(decimal: string): string {
  return new Intl.NumberFormat(EN, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(decimal));
}

/** A price at most 8 significant digits, the whole part grouped: "64,000", "1,388.6123". */
export function priceText(value: number): string {
  const digits = Math.max(0, 8 - Math.max(1, Math.floor(Math.log10(Math.abs(value) || 1)) + 1));
  return new Intl.NumberFormat(EN, {
    minimumFractionDigits: value >= 1_000 ? 0 : Math.min(2, digits),
    maximumFractionDigits: Math.min(digits, 8),
  }).format(value);
}

/** The head's two facets: "Long BTC" and "10x isolated" (or "10x" with no mode read). */
export function headFacets(input: {
  readonly side: "long" | "short";
  readonly symbol: string;
  readonly leverage: number | null;
  readonly marginMode: "cross" | "isolated" | null;
}): [string, string | null] {
  const head = `${PNL_CARD_WORDS.side[input.side]} ${input.symbol}`;
  if (input.leverage === null) return [head, null];
  const leverage = `${wholeLeverageDisplay(input.leverage)}x`;
  return [head, input.marginMode === null ? leverage : `${leverage} ${PNL_CARD_WORDS.mode[input.marginMode]}`];
}

/** How long the position has been open at `asOf`: "6 h 20 min", "2 d 4 h", "12 min". */
export function openFor(openedAt: string, asOf: number): string | null {
  const opened = Date.parse(openedAt);
  if (!Number.isFinite(opened)) return null;
  const minutes = Math.max(0, Math.round((asOf - opened) / 60_000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
  if (hours > 0) return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`;
  return `${rest} min`;
}

/**
 * The time a figure was read, in `timeZone` (the reader's own when
 * undefined): "14:02 CET", with its day when it is not `now`'s day:
 * "21 Nov, 22:00 CET".
 */
export function readTimeText(at: number, now: number, timeZone?: string): string {
  const zone = timeZone === undefined ? {} : { timeZone };
  const day = (ms: number) => new Intl.DateTimeFormat("en-GB", { ...zone, dateStyle: "short" }).format(ms);
  const time = new Intl.DateTimeFormat("en-GB", {
    ...zone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
  }).format(at);
  if (day(at) === day(now)) return time;
  const markDay = new Intl.DateTimeFormat("en-GB", { ...zone, day: "numeric", month: "short" }).format(at);
  return `${markDay}, ${time}`;
}

/** "60,850 at 14:02 CET". */
export function markAtText(price: number, at: number, now: number, timeZone?: string): string {
  return `${priceText(price)} at ${readTimeText(at, now, timeZone)}`;
}

/** The saved file's name: "vex-btc-long-position.png". */
export function pictureFileName(symbol: string, side: "long" | "short"): string {
  const market = symbol.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "market";
  return `vex-${market}-${side}-position.png`;
}
