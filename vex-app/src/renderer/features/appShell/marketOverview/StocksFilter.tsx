/**
 * The stocks switch: stock, index, commodity and currency contracts join the
 * coins only when the user asks, and the switch says whether the US market
 * is open, because those contracts keep trading (and can move) while the
 * market they follow is shut.
 *
 * Regular US hours only: 09:30 to 16:00 New York time, Monday to Friday.
 * Exchange holidays and early closes are NOT known here, so the words say
 * "regular hours".
 */

import type { JSX } from "react";

const NEW_YORK = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** True inside regular US market hours at `nowMs`; holidays are not known. */
export function usMarketOpen(nowMs: number): boolean {
  const parts = NEW_YORK.formatToParts(new Date(nowMs));
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? "";
  const weekday = part("weekday");
  if (weekday === "Sat" || weekday === "Sun") return false;
  const minutes = Number(part("hour")) * 60 + Number(part("minute"));
  return minutes >= 9 * 60 + 30 && minutes < 16 * 60;
}

export function usMarketWords(nowMs: number): string {
  return usMarketOpen(nowMs)
    ? "US market open (regular hours)"
    : "US market closed (regular hours): stock contracts can move while it is shut";
}

export function StocksFilter({
  on,
  onChange,
  nowMs,
}: {
  readonly on: boolean;
  readonly onChange: (on: boolean) => void;
  readonly nowMs: number;
}): JSX.Element {
  return (
    <label className="vex-mk__filter" data-testid="overview-stocks-filter">
      <input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} aria-label="Include stocks" />
      <span className="vex-mk__sub">Stocks</span>
      {on ? (
        <span className="vex-mk__sub" data-testid="overview-us-market">
          {usMarketWords(nowMs)}
        </span>
      ) : null}
    </label>
  );
}
