/**
 * THE LIGHTER ACCOUNT TABLES' COLUMN GRID, tested as CSS text (like
 * theme-matrix.test.ts): jsdom lays nothing out, and the defect lives in the
 * sheet.
 *
 * The positions head and each row used to declare their own tracks with an
 * `auto` actions column. The head sized it to the word "Actions", a row to
 * its three keys, so every `fr` column before it came out a different width
 * and the figures sat off their headers. The fix: each table declares its
 * columns once, on itself, and the head, the row group and every row span
 * them with `grid-template-columns: subgrid`.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.join(here, "..", "lighter-account.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

interface Rule {
  readonly selectors: readonly string[];
  readonly body: string;
  /** The `@container` prelude the rule sits in, or null at the top level. */
  readonly container: string | null;
}

/** A selector list split at its top-level commas (not those inside `:is()`). */
function splitSelectors(prelude: string): string[] {
  const parts: string[] = [];
  let level = 0;
  let current = "";
  for (const ch of prelude) {
    if (ch === "(") level += 1;
    if (ch === ")") level -= 1;
    if (ch === "," && level === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim().replace(/\s+/g, " "));
}

/** Every style rule in the sheet, one level of `@container` deep. */
function rules(source: string): Rule[] {
  const out: Rule[] = [];
  let depth = 0;
  let container: string | null = null;
  let start = 0;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") {
      const prelude = source.slice(start, i).trim();
      if (prelude.startsWith("@")) {
        container = prelude.startsWith("@container") ? prelude : null;
        depth += 1;
        start = i + 1;
        continue;
      }
      const close = source.indexOf("}", i);
      out.push({
        selectors: splitSelectors(prelude),
        body: source.slice(i + 1, close),
        container: depth > 0 ? container : null,
      });
      i = close;
      start = close + 1;
    } else if (ch === "}") {
      depth = Math.max(0, depth - 1);
      if (depth === 0) container = null;
      start = i + 1;
    }
  }
  return out;
}

const all = rules(css);

/** The value, or a thrown error naming what was missing (a typed stand-in for `!`). */
function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`missing: ${what}`);
  return value;
}

function decl(body: string, property: string): string | null {
  const match = new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+);`).exec(body);
  return match === null ? null : (match[1] as string).trim().replace(/\s+/g, " ");
}

/** Count the tracks of a `grid-template-columns` value, expanding `repeat(n, ...)`. */
function trackCount(value: string): number {
  let count = 0;
  let rest = value;
  for (const match of value.matchAll(/repeat\((\d+),\s*((?:[^()]|\([^()]*\))+)\)/g)) {
    count += Number(match[1]) * trackCount(match[2] as string);
    rest = rest.replace(match[0], "");
  }
  let depthCount = 0;
  let inTrack = false;
  for (const ch of rest) {
    if (ch === "(") depthCount += 1;
    if (ch === ")") depthCount -= 1;
    if (/\s/.test(ch) && depthCount === 0) {
      inTrack = false;
    } else if (!inTrack) {
      inTrack = true;
      count += 1;
    }
  }
  return count;
}

const PARTS = [".lit-account-columns", ".lit-account-rows", ".lit-account-row"] as const;

describe("the Lighter account tables share one column grid", () => {
  it("the head, the row group and every row are subgrids spanning the table", () => {
    for (const part of PARTS) {
      const rule = all.find((r) => r.container === null && r.selectors.includes(part) && decl(r.body, "grid-template-columns") !== null);
      expect(rule, `${part} declares its columns`).toBeDefined();
      const { body } = must(rule, `${part} declares its columns`);
      expect(decl(body, "grid-template-columns")).toBe("subgrid");
      expect(decl(body, "grid-column")).toBe("1 / -1");
      expect(decl(body, "display")).toBe("grid");
    }
  });

  it("no rule gives a head, row group or row tracks of its own", () => {
    const own = all.filter((r) =>
      decl(r.body, "grid-template-columns") !== null
      && decl(r.body, "grid-template-columns") !== "subgrid"
      && r.selectors.some((s) => PARTS.some((part) => s.endsWith(part))));
    expect(own.map((r) => r.selectors.join(", "))).toEqual([]);
  });

  it("each table declares its columns on itself", () => {
    const table = all.find((r) => r.container === null && r.selectors.includes(".lit-account-table") && decl(r.body, "display") !== null);
    expect(decl(must(table, ".lit-account-table display rule").body, "display")).toBe("grid");
    for (const [name, tracks] of [[".lit-positions", 9], [".lit-open-orders", 7], [".lit-fills", 7]] as const) {
      const declared = all.filter((r) => r.container === null
        && r.selectors.includes(`.lit-account-table${name}`)
        && decl(r.body, "grid-template-columns") !== null);
      expect(declared.length, `${name} declares columns`).toBeGreaterThan(0);
      // The last declaration wins in the cascade: it is the one the desk draws.
      const last = must(declared.at(-1), `${name} last column declaration`);
      expect(trackCount(must(decl(last.body, "grid-template-columns"), `${name} columns`)), name).toBe(tracks);
    }
  });

  it("the H3 positions table keeps nine columns, the content-sized actions column last", () => {
    const positions = must(all.filter((r) => r.container === null
      && r.selectors.includes(".lit-account-table.lit-positions")
      && decl(r.body, "grid-template-columns") !== null).at(-1), "the positions column declaration");
    const value = must(decl(positions.body, "grid-template-columns"), "the positions columns");
    expect(value.endsWith(" auto")).toBe(true);
    expect(decl(positions.body, "column-gap")).toBe("8px");
  });

  it("under a 760 dock the table declares seven columns and sheds Margin and TP / SL from head and rows alike", () => {
    const tier = all.filter((r) => r.container?.includes("max-width: 760px"));
    const table = tier.find((r) => r.selectors.includes(".lit-account-table.lit-positions") && decl(r.body, "grid-template-columns") !== null);
    expect(table).toBeDefined();
    const tierTable = must(table, "the 760 tier positions columns rule");
    expect(trackCount(must(decl(tierTable.body, "grid-template-columns"), "the 760 tier columns"))).toBe(7);
    const shed = tier.find((r) => decl(r.body, "display") === "none" && r.selectors.some((s) => s.includes(":nth-child(6)") && s.includes(":nth-child(8)")));
    expect(shed?.selectors.join(" ")).toContain(":is(.lit-account-columns, .lit-account-row)");
  });

  it("the head spans both table rows so it stays stuck while the rows scroll", () => {
    const table = all.find((r) => r.container === null && r.selectors.includes(".lit-account-table") && decl(r.body, "grid-template-rows") !== null);
    expect(decl(must(table, ".lit-account-table rows rule").body, "grid-template-rows")).toBe("var(--lit-head-h) auto");
    const head = all.find((r) => r.container === null && r.selectors.length === 1 && r.selectors[0] === ".lit-account-columns" && decl(r.body, "grid-row") !== null);
    const headBody = must(head, ".lit-account-columns grid-row rule").body;
    expect(decl(headBody, "grid-row")).toBe("1 / -1");
    expect(decl(headBody, "align-self")).toBe("start");
    expect(decl(headBody, "height")).toBe("var(--lit-head-h)");
    const group = all.find((r) => r.container === null && r.selectors.length === 1 && r.selectors[0] === ".lit-account-rows" && decl(r.body, "grid-row") !== null);
    expect(decl(must(group, ".lit-account-rows grid-row rule").body, "grid-row")).toBe("2");
  });

  it("TP / SL keeps a floor that holds one whole leg, \"SL 62,800.0\" (11 mono figures at 12px, about 78px)", () => {
    const positions = must(all.filter((r) => r.container === null
      && r.selectors.includes(".lit-account-table.lit-positions")
      && decl(r.body, "grid-template-columns") !== null).at(-1), "the positions column declaration");
    const value = must(decl(positions.body, "grid-template-columns"), "the positions columns");
    const tpSl = /minmax\((\d+)px, 1fr\) auto$/.exec(value);
    expect(tpSl, value).not.toBeNull();
    expect(Number(must(tpSl, "the TP / SL minmax floor")[1])).toBeGreaterThanOrEqual(85);
  });

  it("under a 900 dock the margin's \"of\" line goes, under 820 the PROTECT word, never a cut figure", () => {
    const at = (width: number): Rule[] => all.filter((r) => r.container?.includes(`max-width: ${String(width)}px`));
    expect(at(900).some((r) => r.selectors.includes(".lit-positions .lit-position-margin > small") && decl(r.body, "display") === "none")).toBe(true);
    expect(at(820).some((r) => r.selectors.includes(".lit-positions .lit-row-key__word") && decl(r.body, "display") === "none")).toBe(true);
  });

  it("the summary strip sheds whole items: Margin's percentage, then Margin, then Equity", () => {
    const at = (width: number): Rule[] => all.filter((r) => r.container?.includes(`max-width: ${String(width)}px`));
    expect(at(1000).some((r) => r.selectors.includes(".lit-risk-strip > div:last-child dd > i") && decl(r.body, "display") === "none")).toBe(true);
    expect(at(880).some((r) => r.selectors.includes(".lit-risk-strip > div:last-child") && decl(r.body, "display") === "none")).toBe(true);
    expect(at(680).some((r) => r.selectors.includes(".lit-risk-strip > div:first-child") && decl(r.body, "display") === "none")).toBe(true);
  });
});
