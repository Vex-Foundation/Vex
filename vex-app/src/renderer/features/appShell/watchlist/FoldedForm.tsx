/**
 * A form folded behind one quiet key at the foot of its list ("+ Follow a
 * token", "+ Follow a wallet"): the key opens the existing form in place,
 * on the ground, and closes it again. The form is unchanged; only whether it
 * stands on the page is decided here.
 */

import { useId, useState, type JSX, type ReactNode } from "react";
import { LinePlus } from "../../../components/icons/line/index.js";

export function FoldedForm({
  label,
  testId,
  children,
}: {
  /** The key's words: "Follow a token". */
  readonly label: string;
  readonly testId: string;
  readonly children: ReactNode;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  const regionId = useId();
  return (
    <div className="vex-wl__fold" data-open={open ? "true" : "false"} data-testid={testId}>
      <button
        type="button"
        className="vex-wl__add"
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => setOpen((was) => !was)}
        data-testid={`${testId}-key`}
      >
        <LinePlus size={14} className="vex-wl__add-i" />
        <span>{label}</span>
      </button>
      {open ? (
        <div id={regionId} className="vex-wl__form" role="group" aria-label={label}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
