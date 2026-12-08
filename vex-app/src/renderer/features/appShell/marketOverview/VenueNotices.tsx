/**
 * One notice for each venue that did not answer, so a list never reads as
 * covering an exchange it could not see.
 */

import type { JSX } from "react";
import type { MarketVenue, UnavailableReason } from "@vex-lib/market-overview/ticker.js";
import { unavailableWords, venueName } from "./overview-format.js";

/** What a notice needs of a venue's status; the movers, heatmap and lookup answers all carry it. */
export interface VenueNoticeStatus {
  readonly venue: MarketVenue;
  readonly status: "ok" | "unavailable";
  readonly reason?: UnavailableReason;
  readonly retryAfterSeconds?: number;
}

export function VenueNotices({ venues }: { readonly venues: readonly VenueNoticeStatus[] }): JSX.Element | null {
  const down = venues.filter((v) => v.status === "unavailable");
  if (down.length === 0) return null;
  return (
    <ul className="vex-mk__notices" aria-label="Venues not included" data-testid="overview-venue-notices">
      {down.map((v) => (
        <li key={v.venue} className="vex-mk__note" data-testid="overview-venue-notice" data-venue={v.venue}>
          {`${venueName(v.venue)} ${unavailableWords(v.reason, v.retryAfterSeconds)}, so it is not in this list.`}
        </li>
      ))}
    </ul>
  );
}
