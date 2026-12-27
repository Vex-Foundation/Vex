/**
 * What the user should know before pressing Send, then everything that will be
 * sent, in full. The Send key is always in sight, so what must be read is first.
 */

import type { JSX } from "react";
import { Swatch } from "../../../../../components/ui/swatch.js";
import type { PickedGroup, PickedItem } from "./choices.js";
import { KIND_LABELS, PREVIEW, readableLine } from "./copy.js";

export function SendPreview({ picked }: { readonly picked: readonly PickedGroup[] }): JSX.Element {
  const readable = readableLine(picked.map(({ kind }) => kind));
  return (
    <>
      {readable === null ? null : (
        <p className="vex-send__readable" data-vex-send-readable>
          <Swatch state="warning" size={10} />
          <span>{readable}</span>
        </p>
      )}
      <ul className="vex-send__facts">
        {PREVIEW.facts.map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
      {picked.map(({ kind, items }) => (
        <section key={kind} className="vex-send__group" aria-label={KIND_LABELS[kind]} data-vex-send-preview={kind}>
          <h3 className="vex-send__group-title">
            {KIND_LABELS[kind]} <span className="vex-num">{items.length}</span>
          </h3>
          <ul className="vex-send__items">
            {items.map((item) => (
              <Sent key={item.option.id} item={item} named={kind !== "memory"} dated={kind === "chat"} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function Sent({
  item: { option, words },
  named,
  dated,
}: {
  readonly item: PickedItem;
  /** A memory goes without its name, so none is shown. */
  readonly named: boolean;
  /** A chat's date stays here, so it is not shown. */
  readonly dated: boolean;
}): JSX.Element {
  return (
    <li className="vex-send__sent">
      {named ? <p className="vex-send__item-name">{option.label}</p> : null}
      {option.detail === null || dated ? null : <p className="vex-send__detail">{option.detail}</p>}
      {words === null ? null : <p className="vex-send__text">{words}</p>}
      {option.warning === null ? null : (
        <p className="vex-send__said" data-state="warning">
          <Swatch state="warning" size={10} />
          <span>{option.warning}</span>
        </p>
      )}
    </li>
  );
}
