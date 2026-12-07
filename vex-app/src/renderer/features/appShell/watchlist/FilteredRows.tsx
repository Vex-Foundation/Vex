/**
 * A list that grows a filter once it is long: past {@link FILTER_THRESHOLD}
 * rows a text field appears above the rows and narrows them by the words each
 * row is known by (its name, venue, chain, condition). Ten rows or fewer show
 * no filter at all. The filter only hides rows; it never reorders them, and a
 * filter that matches nothing says so.
 *
 * No inline styles (CSP `style-src 'self'`).
 */

import { useId, useState, type JSX, type ReactNode } from "react";

/** The filter appears when a list has MORE than this many rows. */
export const FILTER_THRESHOLD = 10;

/** True when every word of the filter appears in the row's text, any case. */
export function rowMatches(text: string, filter: string): boolean {
  const haystack = text.toLowerCase();
  return filter
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "")
    .every((word) => haystack.includes(word));
}

export function FilteredRows<T>({
  rows,
  label,
  textOf,
  children,
  testId,
}: {
  readonly rows: readonly T[];
  /** What the list holds, for the field's label: "followed assets", "active alerts". */
  readonly label: string;
  /** The words a row is found by. */
  readonly textOf: (row: T) => string;
  readonly children: (rows: readonly T[]) => ReactNode;
  readonly testId?: string;
}): JSX.Element {
  const inputId = useId();
  const [filter, setFilter] = useState("");
  if (rows.length <= FILTER_THRESHOLD) return <>{children(rows)}</>;

  const shown = filter.trim() === "" ? rows : rows.filter((row) => rowMatches(textOf(row), filter));
  return (
    <>
      <div className="mb-2">
        <label htmlFor={inputId} className="sr-only">
          {`Filter ${label}`}
        </label>
        <input
          id={inputId}
          type="search"
          autoComplete="off"
          spellCheck={false}
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder={`Filter ${rows.length} ${label}`}
          data-testid={testId === undefined ? undefined : `${testId}-filter`}
          className="h-9 w-full border border-rule bg-surface-field px-3 text-[13px] text-ink-primary outline-none focus:border-accent-primary"
        />
      </div>
      {shown.length === 0 ? (
        <p className="vex-mk__note" data-testid={testId === undefined ? undefined : `${testId}-filter-empty`}>
          {`No ${label} match "${filter.trim()}".`}
        </p>
      ) : (
        children(shown)
      )}
    </>
  );
}
