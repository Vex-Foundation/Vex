/**
 * What the user picked to send, and the words they changed. Pure, and kept in
 * memory only.
 *
 * `pickedGroups` is the one list both the preview and the sending are made
 * from, so what is shown is what goes. It is read against main's latest
 * options: an item that is gone or blocked by then is no longer picked.
 */

import { cleanLine, cleanText } from "@shared/plain-text.js";
import type { CloudSendKind, CloudSendOption, CloudSendOptionsResult, CloudSendPick, CloudSendRefusedItem } from "@shared/schemas/cloud-send.js";

export type OptionGroup = Extract<CloudSendOptionsResult, { status: "ready" }>["groups"][number];

/** Kinds holding the user's own words: each item is picked by hand. */
const ONE_BY_ONE: ReadonlySet<CloudSendKind> = new Set(["memory", "chat", "mission"]);
export const isOneByOne = (kind: CloudSendKind): boolean => ONE_BY_ONE.has(kind);

export interface Choices {
  readonly on: ReadonlySet<CloudSendKind>;
  readonly picked: ReadonlySet<string>;
  /** Words typed or accepted, by item. */
  readonly texts: ReadonlyMap<string, string>;
  /** Why main refused an item, until the user changes it. */
  readonly refused: ReadonlyMap<string, string>;
}

export const NO_CHOICES: Choices = { on: new Set(), picked: new Set(), texts: new Map(), refused: new Map() };

export const keyOf = (kind: CloudSendKind, id: string): string => `${kind}:${id}`;

function without(from: ReadonlyMap<string, string>, key: string): ReadonlyMap<string, string> {
  if (!from.has(key)) return from;
  const next = new Map(from);
  next.delete(key);
  return next;
}

const pickedIn = (choices: Choices, group: OptionGroup): CloudSendOption[] =>
  group.items.filter((item) => item.state !== "blocked" && choices.picked.has(keyOf(group.kind, item.id)));

export function switchKind(choices: Choices, group: OptionGroup, on: boolean): Choices {
  const { kind } = group;
  const kinds = new Set(choices.on);
  const picked = new Set([...choices.picked].filter((key) => !key.startsWith(`${kind}:`)));
  if (!on) kinds.delete(kind);
  else {
    kinds.add(kind);
    if (!isOneByOne(kind))
      for (const item of group.items.filter(({ state }) => state === "ready").slice(0, group.max)) picked.add(keyOf(kind, item.id));
  }
  return { ...choices, on: kinds, picked };
}

export function tick(choices: Choices, group: OptionGroup, id: string, on: boolean): Choices {
  const key = keyOf(group.kind, id);
  const item = group.items.find((one) => one.id === id);
  if (on && (item === undefined || item.state === "blocked" || pickedIn(choices, group).length >= group.max)) return choices;
  const picked = new Set(choices.picked);
  if (on) picked.add(key);
  else picked.delete(key);
  return { ...choices, picked, refused: without(choices.refused, key) };
}

export function write(choices: Choices, kind: CloudSendKind, id: string, text: string): Choices {
  const key = keyOf(kind, id);
  return { ...choices, texts: new Map(choices.texts).set(key, text), refused: without(choices.refused, key) };
}

export function mark(choices: Choices, items: readonly CloudSendRefusedItem[]): Choices {
  return { ...choices, refused: new Map(items.map(({ kind, id, reason }) => [keyOf(kind, id), reason])) };
}

/** The words exactly as they are sent: a memory is one line, the rest keep their lines. */
export function sentWords(kind: CloudSendKind, text: string): string {
  return kind === "memory" ? cleanLine(text) : cleanText(text);
}

/** What an item still needs before it can go. */
export type Need = "summary" | "long" | "empty";

export interface PickedItem {
  readonly option: CloudSendOption;
  /** The words that go, or null for a kind without any. */
  readonly words: string | null;
  readonly need: Need | null;
}

export interface PickedGroup {
  readonly kind: CloudSendKind;
  readonly items: readonly PickedItem[];
}

function pickedItem(choices: Choices, kind: CloudSendKind, option: CloudSendOption): PickedItem {
  if (option.maxText === null) return { option, words: null, need: null };
  const raw = choices.texts.get(keyOf(kind, option.id)) ?? option.text;
  if (raw === null) return { option, words: null, need: "summary" };
  const words = sentWords(kind, raw);
  return { option, words, need: words === "" ? "empty" : words.length > option.maxText ? "long" : null };
}

export function pickedGroups(choices: Choices, groups: readonly OptionGroup[]): PickedGroup[] {
  return groups.flatMap((group) => {
    const items = pickedIn(choices, group).map((option) => pickedItem(choices, group.kind, option));
    return items.length === 0 ? [] : [{ kind: group.kind, items }];
  });
}

/** The words always go along, so a text that changed since cannot replace the one shown. */
export function picksOf(groups: readonly PickedGroup[]): CloudSendPick[] {
  return groups.flatMap(({ kind, items }) =>
    items.map(({ option: { id, seal }, words }): CloudSendPick => {
      if (kind === "chat" || kind === "memory" || kind === "mission") return { kind, id, seal: seal ?? "", text: words ?? "" };
      return { kind, id, seal: seal ?? "" };
    }),
  );
}
