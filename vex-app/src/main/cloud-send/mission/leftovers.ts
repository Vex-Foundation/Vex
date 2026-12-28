/**
 * What a mission leaves behind on this computer, one line each. It only
 * tells: no order, stop or position is touched. When there is more than fits,
 * the last line says how much more.
 */

import type { MissionHandoverFacts } from "@vex-agent/db/repos/mission-handover-facts.js";
import { cleanLine, clip } from "@shared/plain-text.js";

const LINES = 50;
const LINE = 200;

const lighter = (environment: "core" | "rhc"): string => (environment === "rhc" ? "Lighter on Robinhood Chain" : "Lighter");
const market = (symbol: string | null): string => symbol ?? "an unnamed market";
const named = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1).replaceAll("_", " ");

/** Kinds of on-chain action that may leave a position, not just tokens. */
const HOLDS: Readonly<Record<string, string>> = {
  lend: "Loans and deposits",
  yield: "Yield positions",
  prediction: "Prediction positions",
  launch: "Launched tokens",
};

type Left = Pick<MissionHandoverFacts, "orders" | "pairs" | "positions" | "positionsUnread" | "otherPositions" | "done" | "bought">;

export function leftBehind(facts: Left): string[] {
  const lines: string[] = [];
  for (const { environment, symbol, size } of facts.positions)
    lines.push(`Open position: ${market(symbol)}${size === null ? "" : `, size ${size}`}, on ${lighter(environment)}.`);
  if (facts.positionsUnread) lines.push("Vex has not read all your Lighter positions. Look on Lighter for open ones.");
  for (const { environment, symbol, side, amount, price, trigger } of facts.orders)
    lines.push(
      `Open ${trigger === null ? "order" : "stop order"}: ${side === "sell" ? "sell" : "buy"} ${amount ?? "an unknown amount of"} ${market(symbol)}` +
        `${trigger !== null ? `, starts at ${trigger}` : price === null ? "" : ` at ${price}`}, on ${lighter(environment)}.`,
    );
  for (const { environment, symbol } of facts.pairs)
    lines.push(`Open stop loss and take profit: ${market(symbol)}, on ${lighter(environment)}.`);
  for (const { namespace, type, chain } of facts.otherPositions)
    lines.push(`Open ${type.replaceAll("_", " ")}: ${named(namespace)}, on ${chain}.`);
  for (const { kind, protocol } of facts.done)
    if (Object.hasOwn(HOLDS, kind)) lines.push(`${HOLDS[kind]} on ${named(protocol)}, if they are still open.`);
  if (facts.bought.length > 0) lines.push(`Tokens it bought and still holds in your wallet here: ${facts.bought.join(", ")}.`);

  const clean = [...new Set(lines.map((line) => clip(cleanLine(line), LINE)))];
  if (clean.length <= LINES) return clean;
  return [...clean.slice(0, LINES - 1), `And ${clean.length - LINES + 1} more. Look in Vex for all of them.`];
}
