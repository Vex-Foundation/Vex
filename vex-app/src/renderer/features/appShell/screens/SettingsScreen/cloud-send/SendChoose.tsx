/**
 * The eight switches, all off at first, and the items under each one that is
 * on. An item that cannot go is listed with its reason and cannot be ticked.
 */

import { useId, type Dispatch, type JSX, type SetStateAction } from "react";
import type { CloudSendOption, CloudSendProblem } from "@shared/schemas/cloud-send.js";
import { ExpandRegion } from "../../../../../components/ui/expand-region.js";
import { Swatch } from "../../../../../components/ui/swatch.js";
import { CONSENT_CHECKBOX_CLASS } from "../../../studio/projects/FullAccessConsent.js";
import { type Choices, isOneByOne, keyOf, type OptionGroup, pickedGroups, switchKind, tick, write } from "./choices.js";
import { countLine, KIND_LABELS, limitLine } from "./copy.js";
import { ChatSummary, WordsBox } from "./SendWords.js";

interface Shared {
  readonly choices: Choices;
  readonly setChoices: Dispatch<SetStateAction<Choices>>;
  readonly onSummary: (severity: "info" | "error", message: string) => void;
  readonly onLinkProblem: (problem: CloudSendProblem) => void;
}

export function SendChoose({ groups, ...shared }: Shared & { readonly groups: readonly OptionGroup[] }): JSX.Element {
  return (
    <div className="vex-prefs__list">
      {groups.map((group) => (
        <Kind key={group.kind} group={group} {...shared} />
      ))}
    </div>
  );
}

function Kind({ group, ...shared }: Shared & { readonly group: OptionGroup }): JSX.Element {
  const { choices, setChoices } = shared;
  const id = useId();
  const { kind } = group;
  const on = choices.on.has(kind);
  const picked = pickedGroups(choices, [group])[0]?.items.length ?? 0;
  const sendable = group.items.filter((item) => item.state !== "blocked").length;
  const limit = limitLine(group, isOneByOne(kind), sendable, picked);
  return (
    <div className="vex-send__kind" data-vex-send-kind={kind}>
      <div className="vex-pref">
        <div>
          <label htmlFor={id} className="vex-pref__title" data-vex-pref-row-press>
            {KIND_LABELS[kind]}
          </label>
          <p id={`${id}-count`} className="vex-pref__help">
            {countLine(group, on, picked)}
          </p>
        </div>
        <div className="vex-pref__control">
          <button
            type="button"
            role="switch"
            id={id}
            className="vex-switch"
            aria-checked={on}
            aria-describedby={`${id}-count`}
            aria-controls={`${id}-items`}
            disabled={group.items.length === 0}
            onClick={() => setChoices((now) => switchKind(now, group, !now.on.has(kind)))}
          />
        </div>
      </div>
      <ExpandRegion id={`${id}-items`} open={on} className="vex-send__open">
        {limit === null ? null : <p className="vex-send__limit">{limit}</p>}
        <ul className="vex-send__items" aria-label={KIND_LABELS[kind]}>
          {group.items.map((option) => (
            <Item key={option.id} group={group} option={option} full={picked >= group.max} {...shared} />
          ))}
        </ul>
      </ExpandRegion>
    </div>
  );
}

function Item({
  group,
  option,
  full,
  choices,
  setChoices,
  onSummary,
  onLinkProblem,
}: Shared & {
  readonly group: OptionGroup;
  readonly option: CloudSendOption;
  /** As many as may go are picked already. */
  readonly full: boolean;
}): JSX.Element {
  const id = useId();
  const { kind } = group;
  const key = keyOf(kind, option.id);
  const blocked = option.state === "blocked";
  const picked = !blocked && choices.picked.has(key);
  const typed = choices.texts.get(key);
  const refused = choices.refused.get(key) ?? null;
  const editing = picked && option.state === "edit";
  // A chat says what it needs beside its own keys, once it is picked.
  const reason = refused ?? (editing || (kind === "chat" && !blocked) ? null : option.reason);
  const onText = (text: string): void => setChoices((now) => write(now, kind, option.id, text));
  return (
    <li className="vex-send__item" data-vex-send-item={key} data-refused={refused === null ? undefined : ""}>
      <input
        type="checkbox"
        id={id}
        className={CONSENT_CHECKBOX_CLASS}
        checked={picked}
        disabled={blocked || (full && !picked)}
        aria-describedby={`${id}-about`}
        onChange={(event) => {
          const { checked } = event.target;
          setChoices((now) => tick(now, group, option.id, checked));
        }}
      />
      <div className="vex-send__item-body">
        <label htmlFor={id} className="vex-send__item-name" data-held={blocked ? "" : undefined}>
          {option.label}
        </label>
        <div id={`${id}-about`}>
          {option.detail === null ? null : <p className="vex-send__detail">{option.detail}</p>}
          {option.text === null || editing ? null : <p className="vex-send__glance">{option.text}</p>}
          {option.warning === null ? null : <Said state="warning" words={option.warning} />}
          {reason === null ? null : <Said state={refused === null ? "idle" : "error"} words={reason} />}
        </div>
        {!editing ? null : kind === "chat" ? (
          <ChatSummary option={option} text={typed} onText={onText} onReady={onSummary} onLinkProblem={onLinkProblem} />
        ) : kind === "memory" || kind === "mission" ? (
          <WordsBox kind={kind} option={option} text={typed ?? option.text ?? ""} onText={onText} />
        ) : null}
      </div>
    </li>
  );
}

function Said({ state, words }: { readonly state: "idle" | "warning" | "error"; readonly words: string }): JSX.Element {
  return (
    <p className="vex-send__said" data-state={state}>
      {state === "idle" ? null : <Swatch state={state} size={10} />}
      <span>{words}</span>
    </p>
  );
}
