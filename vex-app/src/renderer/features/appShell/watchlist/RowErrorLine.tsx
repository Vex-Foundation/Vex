/**
 * The line under a Watchlist row (or a form) that says why its key failed:
 * the error swatch beside the sentence, in ink, never red. It is an alert, so
 * the refusal is read out when it appears.
 *
 * Styles: `.vex-mk__err` in `book.css`.
 */

import type { JSX } from "react";
import { Swatch } from "../../../components/ui/swatch.js";

export function RowErrorLine({
  words,
  testId,
}: {
  /** The failure's sentence, or null for no line. */
  readonly words: string | null;
  readonly testId?: string;
}): JSX.Element | null {
  if (words === null) return null;
  return (
    <p role="alert" className="vex-mk__err" data-testid={testId}>
      <Swatch state="error" size={10} className="vex-mk__err-mark" />
      <span className="min-w-0">{words}</span>
    </p>
  );
}
