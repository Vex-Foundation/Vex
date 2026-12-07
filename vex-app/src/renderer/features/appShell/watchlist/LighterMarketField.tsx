/**
 * The add form's Lighter market field: type a symbol and pick an ACTIVE
 * market from the chosen environment's catalogue ("BTC" perp, "ETH/USDC"
 * spot). The list is the desk's own market list (`useLighterTradingMarkets`),
 * the same query and cache the trading desk reads, so following a market adds
 * no second poll of Lighter's public catalogue. Inactive markets are not
 * offered; the engine refuses them by name anyway.
 *
 * Combobox and listbox ARIA, as `TokenSearchField`: focus stays in the input,
 * the active row is `aria-activedescendant`, ArrowUp/ArrowDown move, Enter
 * picks, Escape closes. No inline styles (CSP `style-src 'self'`).
 */

import { useEffect, useId, useState, type JSX, type KeyboardEvent } from "react";
import { lighterEnvironmentLabel } from "@shared/alerts-copy.js";
import { cn } from "../../../lib/utils.js";
import { useLighterAlertMarkets, type LighterAlertMarket } from "../../../lib/api/alerts.js";

/** At most this many matches are listed; typing narrows the rest. */
const MAX_OPTIONS = 12;

export interface LighterMarketFieldProps {
  readonly environment: "core" | "rhc";
  readonly text: string;
  readonly onTextChange: (text: string) => void;
  readonly picked: LighterAlertMarket | null;
  readonly onPick: (market: LighterAlertMarket | null) => void;
  readonly inputId: string;
}

/** Prefix matches first, then the rest that contain the text, each by 24 hour volume. */
export function matchLighterMarkets(markets: readonly LighterAlertMarket[], text: string): LighterAlertMarket[] {
  const needle = text.trim().toUpperCase();
  const hits = markets.filter((market) => needle === "" || market.symbol.toUpperCase().includes(needle));
  const rank = (market: LighterAlertMarket): number => (needle !== "" && market.symbol.toUpperCase().startsWith(needle) ? 0 : 1);
  return hits
    .sort((left, right) => rank(left) - rank(right) || (right.quoteVolume ?? 0) - (left.quoteVolume ?? 0))
    .slice(0, MAX_OPTIONS);
}

export function LighterMarketField({
  environment,
  text,
  onTextChange,
  picked,
  onPick,
  inputId,
}: LighterMarketFieldProps): JSX.Element {
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const read = useLighterAlertMarkets(environment, true);
  const hits = picked === null ? matchLighterMarkets(read.markets, text) : [];
  const showList = open && picked === null;
  const place = `Lighter ${lighterEnvironmentLabel(environment)}`;

  useEffect(() => setActiveIndex(0), [text, environment]);

  const choose = (market: LighterAlertMarket | undefined): void => {
    if (market === undefined) return;
    onPick(market);
    onTextChange(market.symbol);
    setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (!showList || hits.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(hits.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(hits[activeIndex]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
    }
  };

  const status = ((): string | null => {
    if (!showList) return null;
    if (read.error !== null) return read.error;
    if (read.loading) return `Reading ${place}'s markets…`;
    if (hits.length === 0) return `No active ${place} market matches "${text.trim()}".`;
    return null;
  })();

  return (
    <div className="relative flex flex-col gap-1.5">
      <input
        id={inputId}
        type="text"
        role="combobox"
        aria-expanded={showList && hits.length > 0}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={showList && hits.length > 0 ? `${listboxId}-${activeIndex}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(event) => {
          onTextChange(event.target.value);
          if (picked !== null) onPick(null);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        placeholder="Market, e.g. BTC or ETH/USDC"
        data-testid="watchlist-add-market"
        className="h-10 border border-rule bg-surface-field px-3 font-mono text-[13px] text-ink-primary outline-none focus:border-accent-primary"
      />

      {picked !== null ? (
        <p className="m-0 flex items-center gap-2 text-[12px] text-ink-secondary" data-testid="watchlist-add-picked">
          <span>
            {picked.symbol} {picked.kind === "perp" ? "perp" : "spot"} on {place}
          </span>
          <button
            type="button"
            className="text-accent-primary underline-offset-2 hover:underline"
            onClick={() => {
              onPick(null);
              onTextChange("");
            }}
          >
            Change
          </button>
        </p>
      ) : null}

      {showList && (hits.length > 0 || status !== null) ? (
        <div className="absolute left-0 right-0 top-[calc(100%+4px)] z-30 border border-rule-ink bg-surface-field text-ink-primary">
          {hits.length > 0 ? (
            <ul id={listboxId} role="listbox" aria-label={`Markets on ${place}`} className="vex-scroll-elevated m-0 max-h-80 list-none overflow-y-auto p-0 py-1">
              {hits.map((market, index) => (
                <li
                  key={market.marketId}
                  id={`${listboxId}-${index}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  data-testid="watchlist-market-option"
                  // mousedown, not click: the input's blur would close the list first.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    choose(market);
                  }}
                  onMouseEnter={() => setActiveIndex(index)}
                  className={cn("flex cursor-pointer items-baseline gap-2 px-3 py-2", index === activeIndex && "bg-interactive-hover")}
                >
                  <span className="text-[13.5px] font-medium text-ink-primary">{market.symbol}</span>
                  <span className="text-[12px] text-ink-tertiary">{market.kind === "perp" ? "Perp" : "Spot"}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {status !== null ? (
            <p role="status" className="m-0 px-3 py-2 text-[12.5px] text-ink-secondary" data-testid="watchlist-market-status">
              {status}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
