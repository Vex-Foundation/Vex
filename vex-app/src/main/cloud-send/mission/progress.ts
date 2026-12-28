/**
 * How far a mission came, in plain words, made from saved facts alone: no
 * model is asked. The user reads it and may change it before it is sent. A
 * line that looks like it holds a key is left out, and what the user makes of
 * the note is searched again when it is sent.
 */

import type { MissionHandoverFacts, RecentAction } from "@vex-agent/db/repos/mission-handover-facts.js";
import { CLOUD_MISSION_PROGRESS_MAX } from "@shared/schemas/cloud-mission.js";
import { cleanLine, cleanText, clip } from "@shared/plain-text.js";
import { holdsSecret } from "../secrets.js";

export interface Money {
  readonly startUsd: number | null;
  readonly nowUsd: number | null;
}

const when = (date: Date): string =>
  `${date.toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}, ${date.toISOString().slice(11, 16)} UTC`;
const usd = (value: number): string => `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function span(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const parts: readonly (readonly [number, string])[] = [
    [Math.floor(minutes / 1_440), "day"],
    [Math.floor((minutes % 1_440) / 60), "hour"],
    [minutes % 60, "minute"],
  ];
  return parts
    .filter(([n]) => n > 0)
    .slice(0, 2)
    .map(([n, unit]) => `${n} ${unit}${n === 1 ? "" : "s"}`)
    .join(" and ");
}

const amount = (value: string | null, symbol: string | null): string | null =>
  symbol === null ? null : `${value === null ? "" : `${clip(value, 24)} `}${symbol}`;

function action({ kind, protocol, at, amountIn, symbolIn, amountOut, symbolOut }: RecentAction): string {
  const from = amount(amountIn, symbolIn);
  const to = amount(amountOut, symbolOut);
  const what = from !== null && to !== null ? `${kind}, ${from} for ${to}` : (from ?? to) === null ? kind : `${kind}, ${from ?? to}`;
  return `${when(at)}: ${what}, on ${protocol}`;
}

export function progressNote(input: {
  readonly facts: Pick<MissionHandoverFacts, "mission" | "run" | "done" | "recent" | "failed">;
  readonly money: Money;
  readonly endsAt: Date | null;
  readonly staysBehind: readonly string[];
  readonly now: Date;
}): string {
  const { facts, money, endsAt, staysBehind, now } = input;
  const { run, mission } = facts;
  const lines: string[] = [];
  const add = (...more: string[]): void => {
    lines.push(...more.map(cleanLine).filter((line) => !holdsSecret(line)));
  };

  if (run.startedAt !== null) {
    const until = run.endedAt ?? now;
    add(`This mission ran in Vex Desktop for ${span(until.getTime() - run.startedAt.getTime())}, until ${when(until)}.`);
    if (endsAt !== null)
      add(
        endsAt > until
          ? `It was to end on ${when(endsAt)}, so ${span(endsAt.getTime() - until.getTime())} were left.`
          : `It was to end on ${when(endsAt)}.`,
      );
  }
  if (money.startUsd !== null) add(`Its wallets held about ${usd(money.startUsd)} at the start. This is an estimate.`);
  if (money.nowUsd !== null) add(`Its wallets hold about ${usd(money.nowUsd)} now. This is an estimate.`);
  if (mission.stopConditionsJson.length > 0) add("It was to stop when:", ...mission.stopConditionsJson.map((rule) => `* ${rule}`));

  if (facts.done.length === 0) add("Vex has no finished on-chain action of it.");
  else add("Finished so far:", ...facts.done.map(({ kind, protocol, count }) => `* ${count} ${kind} on ${protocol}`));
  if (facts.failed > 0) add(`${facts.failed} failed.`);
  if (facts.recent.length > 0) add("The latest:", ...facts.recent.map((one) => `* ${action(one)}`));
  if (staysBehind.length > 0) add("Still open in Vex Desktop:", ...staysBehind.map((line) => `* ${line}`));

  // Whole lines only, and it says so when some did not fit.
  const cut = "* More did not fit here.";
  let note = "";
  for (const line of lines) {
    const next = note === "" ? line : `${note}\n${line}`;
    if (next.length > CLOUD_MISSION_PROGRESS_MAX - cut.length - 1) return cleanText(`${note}\n${cut}`);
    note = next;
  }
  // Two harmless lines together may still read as a secret: then there is no note.
  return holdsSecret(note) ? "" : cleanText(note);
}
