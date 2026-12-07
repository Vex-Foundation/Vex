/**
 * Pieces the three market chat cards share: the fail-closed read of a tool
 * act, and the line naming venues that did not answer.
 *
 * READ FAIL-CLOSED, as `TechnicalAnalysisResult.tsx` does: only an act of the
 * named tool, only when the engine recorded `success === true`, only within
 * the act row's 20,000-character parse gate, and only when the output parses
 * with the shared contract (`@shared/schemas/market-overview.js`, which wraps
 * the engine's own `@vex-lib/market-overview/result-schema.js`). Anything else
 * renders no card and the step row stays.
 */

import type { JSX } from "react";
import type { z } from "zod";
import type { ToolCallActView } from "../transcriptRowModel/act-ledger.js";
import { unavailableWords, venueName } from "../marketOverview/overview-format.js";
import type { VenueNoticeStatus } from "../marketOverview/VenueNotices.js";

/** The act row's own parse gate (`ToolActRow.tsx`). */
const MAX_PARSE_CHARS = 20_000;

export function readMarketAct<T>(act: ToolCallActView, toolName: string, schema: z.ZodType<T>): T | null {
  if (act.toolName !== toolName || act.success !== true) return null;
  if (act.output === null || act.output.length === 0 || act.output.length > MAX_PARSE_CHARS) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(act.output);
  } catch {
    return null;
  }
  const result = schema.safeParse(parsed);
  return result.success ? result.data : null;
}

export function CardVenueLine({ venues }: { readonly venues: readonly VenueNoticeStatus[] }): JSX.Element | null {
  const down = venues.filter((v) => v.status === "unavailable");
  if (down.length === 0) return null;
  return (
    <ul data-vex-area="market-card-venues" className="mt-3 flex flex-col gap-0.5 text-[12px] leading-[1.45] text-ink-secondary">
      {down.map((v) => (
        <li key={v.venue}>{`${venueName(v.venue)} ${unavailableWords(v.reason, v.retryAfterSeconds)}; not included.`}</li>
      ))}
    </ul>
  );
}

export function cardClock(ms: number): string {
  return new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
}
