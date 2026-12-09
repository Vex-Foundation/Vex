/**
 * The H3 page frame's sheet, read as text (docs/design/H3-DESKTOP.md sections
 * 1.9 and 1.11; VEX Cloud's page kit, `apps/web/src/styles/page.css`): jsdom
 * does not lay out CSS, so the values the design fixes are pinned where they
 * are written in `book.css`.
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const book = readFileSync(resolve(here, "../../../../styles/global-css/book.css"), "utf8");

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (match === null) throw new Error(`no rule for ${selector}`);
  return match[1] ?? "";
}

describe("the page frame: one centred column (VEX Cloud's page kit)", () => {
  it("centres the body in the room, at most 1440 wide and at least 40 in", () => {
    const body = rule(book, '.vex-ov[data-frame="h3"][data-width] .vex-ov__body');
    expect(body).toContain("width: auto;");
    expect(body).toContain("max-width: 1440px;");
    expect(body).toContain("margin-inline: max(40px, calc((100% - 1440px) / 2));");
    expect(body).toContain("padding-inline: 0;");
    // The old left-standing column and the reading-line inset are gone.
    expect(book).not.toContain("1136px + var(--vex-ov-pad)");
    expect(book).not.toContain("--vex-ov-in");
  });

  it("starts the tabs row's cells on the page column's edge, zoom included", () => {
    expect(rule(book, '.vex-ov[data-frame="h3"] > .vex-pg-bar')).toMatch(
      /padding-inline: max\(\s*calc\(40px \* var\(--vex-zoom, 1\)\),\s*calc\(\(100% - 1440px \* var\(--vex-zoom, 1\)\) \/ 2\)\s*\);/,
    );
  });

  it("measures the room clear of her panel, shown or hidden (the money rule's first leg)", () => {
    const overlay = readFileSync(resolve(here, "../../../../styles/global-css/overlay.css"), "utf8");
    expect(
      rule(overlay, '.vex-shell-frame[data-vex-frame="h3"][data-vex-seat="column"] .vex-shell-centre .vex-ov'),
    ).toContain("padding-right: var(--vex-panel-w);");
  });
});

describe("the page's head (VEX Cloud's `.vx-pgtitle` and `.vx-pglead`)", () => {
  it("sets the title 28 / 1.2, 500, -0.012em in ink, 40 under the top and 22 under a tabs row", () => {
    const title = rule(book, ".vex-pg-title");
    expect(title).toContain("margin: 40px 0 0;");
    expect(title).toContain("font-size: 28px;");
    expect(title).toContain("font-weight: 500;");
    expect(title).toContain("line-height: 1.2;");
    expect(title).toContain("letter-spacing: -0.012em;");
    expect(title).toContain("color: var(--vex-alias-label-primary);");
    expect(rule(book, '.vex-ov[data-frame="h3"]:has(> .vex-pg-bar) .vex-pg-title')).toContain(
      "margin-top: 22px;",
    );
    expect(rule(book, '.vex-ov[data-frame="h3"][data-width][data-head="title"]')).toContain(
      "--vex-ov-top: 0px;",
    );
  });
  it("sets the lead 15 / 1.5 in ink 2, at most 760, 12 under the title, and the key 44 high", () => {
    const lead = rule(book, ".vex-pg-lead");
    expect(lead).toMatch(/max-width: 760px;[\s\S]*font-size: 15px;\s*line-height: 1.5;/);
    expect(lead).toContain("color: var(--vex-alias-label-secondary);");
    expect(rule(book, ".vex-pg-top")).toMatch(/align-items: flex-start;[\s\S]*margin-top: 12px;/);
    expect(rule(book, ".vex-pg-act > :is(button, a)")).toMatch(/height: 44px;\s*padding: 0 22px;/);
  });
});

describe("the Board keeps the whole column (section 4.9)", () => {
  it("lifts the cap and keeps 24 each side for the board's grid", () => {
    expect(rule(book, '.vex-ov[data-frame="h3"][data-width] .vex-ov__body:has(> .vex-bd)')).toMatch(
      /max-width: none;\s*margin-inline: 24px;/,
    );
  });
});

const memory = readFileSync(resolve(here, "../../../../styles/global-css/memory.css"), "utf8");

describe("page leads (C3-E-05, VEX Cloud's `.vx-pglead`)", () => {
  it("set every lead at most 760 wide", () => {
    expect(rule(book, ".vex-pf-lead")).toContain("max-width: 760px;");
    expect(rule(book, '.vex-ov[data-frame="h3"] .vex-scan-lead')).toContain("max-width: 760px;");
    expect(rule(book, ".vex-mk__lead")).toContain("max-width: 760px;");
    // Memory's, Watchlist's, Needs you's and Agent Scan's leads are the page head's.
    expect(rule(book, ".vex-pg-lead")).toContain("max-width: 760px;");
    expect(memory).not.toContain(".vex-mem-lead {");
  });

  it("on Portfolio, the sentence in ink 2 and what the total includes muted", () => {
    expect(rule(book, ".vex-pf-lead__ink")).toContain("color: var(--vex-alias-label-secondary);");
    expect(rule(book, ".vex-pf-lead .vex-pf-top__line")).toContain(
      "color: var(--vex-alias-label-tertiary);",
    );
  });
});

describe("Balances and All assets tables (C3-E-06, VEX Cloud's data table)", () => {
  const t = ".vex-pf-t:is(.vex-pf-t--balances, .vex-pf-t--register)";
  it("frame the table on the card ground", () => {
    expect(rule(book, t)).toMatch(/border: 1px solid var\(--vex-alias-rule\);\s*background: var\(--vex-alias-card\);/);
  });
  it("draw a 34 head, 48 rows, cells 12 in and the first 16 in", () => {
    expect(rule(book, `${t} th`)).toMatch(/height: 34px;\s*padding: 0 12px;/);
    expect(rule(book, `${t} td`)).toMatch(/height: 48px;\s*padding: 0 12px;/);
    expect(rule(book, `${t} :is(th, td):first-child`)).toContain("padding-left: 16px;");
  });
  it("wash a row under a hovering pointer", () => {
    expect(book).toMatch(
      /@media \(hover: hover\) \{\s*\.vex-pf-t:is\(\.vex-pf-t--balances, \.vex-pf-t--register\) tbody tr:hover > td \{\s*background: var\(--vex-alias-interactive-hover\);/,
    );
  });
});

describe("Agent Scan's feed (C3-E-07, VEX Cloud's `.vx-rows`)", () => {
  it("frames the rows on the card ground without changing their measured heights", () => {
    expect(rule(book, '.vex-ov[data-frame="h3"] .vex-scan-rows')).toMatch(
      /outline: 1px solid var\(--vex-alias-rule\);\s*outline-offset: -1px;\s*background: var\(--vex-alias-card\);/,
    );
  });
  it("sets each row at least 56 high and 20 in, and the day heads on that inset", () => {
    expect(rule(book, '.vex-ov[data-frame="h3"] .vex-scan-rows .vex-scan-row')).toMatch(
      /min-height: 56px;\s*padding: 10px 20px;/,
    );
    expect(rule(book, '.vex-ov[data-frame="h3"] .vex-scan-rows .vex-scan-day')).toContain(
      "padding-inline: 20px;",
    );
  });
});

describe("the tab cells (C3-E-10)", () => {
  it("pad each cell 22 each side, Cloud's tab cell", () => {
    expect(rule(book, ".vex-pg-tab")).toContain("padding: 0 22px;");
  });
  it("draw the chosen tab on the chosen fill with a 2px ink foot, never blue", () => {
    const chosen = rule(book, '.vex-pg-tab[aria-pressed="true"]');
    expect(chosen).toContain(
      "background: var(--vex-alias-fill-chosen, var(--vex-alias-interactive-active));",
    );
    expect(chosen).toContain("box-shadow: inset 0 -2px 0 var(--vex-alias-label-primary);");
    expect(chosen).toContain("color: var(--vex-alias-label-primary);");
    expect(chosen).not.toMatch(/accent|blue/);
  });
  it("run the row's rule edge to edge and close its last key on the column's edge", () => {
    expect(rule(book, ".vex-pg-bar")).toContain("border-bottom: 1px solid var(--vex-alias-rule);");
    const key = rule(book, '.vex-ov[data-frame="h3"] > .vex-pg-bar .vex-pg-key');
    expect(key).toContain("margin-right: 0;");
    expect(key).toContain("border-right: 1px solid var(--vex-alias-rule);");
  });
});

describe("the figure strip (C3-E-11, VEX Cloud's `.vx-fstrip`)", () => {
  it("gives the wallet total's track 1.3 to the others' 1", () => {
    expect(rule(book, '.vex-pf-tiles[data-count="2"]')).toContain(
      "grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);",
    );
    expect(rule(book, '.vex-pf-tiles[data-count="3"]')).toContain(
      "grid-template-columns: minmax(0, 1.3fr) repeat(2, minmax(0, 1fr));",
    );
    expect(rule(book, '.vex-pf-tiles[data-count="4"]')).toContain(
      "grid-template-columns: minmax(0, 1.3fr) repeat(3, minmax(0, 1fr));",
    );
  });
  it("wraps four tiles two by two under 900, with equal tracks and no hole", () => {
    expect(book).toMatch(
      /@container vex-pf \(width < 900px\) \{\s*\.vex-pf-tiles\[data-count="4"\] \{\s*--vex-pf-tiles: 2;\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/,
    );
  });
});

describe("the equity box (C3-E-12)", () => {
  it("has a 44 head", () => {
    expect(rule(book, ".vex-pf-chart__h")).toContain("min-height: 44px;");
  });
  it("draws the range as Cloud's brand segments: the chosen one framed on the raised ground, never blue", () => {
    expect(rule(book, ".vex-pf-range__item")).toMatch(/min-height: 32px;[\s\S]*padding: 0 14px;/);
    const chosen = rule(book, '.vex-pf-range__item[aria-checked="true"]');
    expect(chosen).toContain("border-color: var(--vex-alias-rule-chosen);");
    expect(chosen).toContain("background: var(--vex-alias-interactive-solid);");
    expect(chosen).not.toMatch(/accent|blue/);
    expect(book).not.toContain(".vex-pf-chart__h .vex-pg-tab");
  });
});

describe("section head rhythm (C3-E-13, VEX Cloud's `.vx-psec-h`)", () => {
  it("keeps 12 under a Portfolio section head", () => {
    expect(rule(book, ".vex-pf-sec__h")).toContain("margin: 0 0 12px;");
  });
  it("keeps 6 to Memory's lead and 12 under it, with the count 12 muted tabular", () => {
    expect(rule(memory, ".vex-mem-sec__head")).toContain("margin: 0 0 6px;");
    expect(rule(memory, ".vex-mem-sec__lead")).toContain("margin: 0 0 12px;");
    expect(rule(memory, ".vex-mem-sec__count")).toMatch(
      /font-size: 12px;\s*font-variant-numeric: tabular-nums;\s*color: var\(--vex-alias-label-tertiary\);/,
    );
  });
});

describe("Memory takes Cloud's built page as its plate (owner decision 2026-11-09)", () => {
  it("goes to two columns from a 760 page, the side 300 wide", () => {
    expect(rule(memory, ".vex-mem-page")).toContain("container: vex-mem-page / inline-size;");
    expect(memory).toMatch(
      /@container vex-mem-page \(width >= 760px\) \{\s*\.vex-mem-g \{\s*grid-template-columns: minmax\(0, 1fr\) 300px;/,
    );
  });
  it("stands the guarantee box and the register lists on the card ground, rows 16 in, heads at 12", () => {
    expect(rule(memory, ".vex-mem-card")).toMatch(/padding: 12px 16px;[\s\S]*background: var\(--vex-alias-card\);/);
    expect(rule(memory, ".vex-mem-list")).toContain("background: var(--vex-alias-card);");
    expect(rule(memory, ".vex-mem-row")).toContain("padding: 12px 16px;");
    expect(rule(memory, ".vex-mem-sec__title")).toContain("font-size: 12px;");
  });
});

describe("Vex Inference funds take Cloud's built page as the plate (owner decision 2026-11-09)", () => {
  it("frames the Balance box on the card ground with a 44 head and 20 mono figures", () => {
    expect(rule(book, ".vex-inf-bal")).toContain("background: var(--vex-alias-card);");
    expect(rule(book, ".vex-inf-bal__h")).toContain("min-height: 44px;");
    expect(rule(book, ".vex-inf-fig__v")).toMatch(/font-family: var\(--font-mono\);\s*font-size: 20px;/);
    expect(rule(book, ".vex-inf-figs")).toContain("grid-template-columns: repeat(2, minmax(0, 1fr)) auto;");
  });
  it("keeps the box's keys off the blue, and frames the forms at most 760 wide", () => {
    expect(rule(book, ".vex-inf-key")).not.toMatch(/accent|blue/);
    expect(rule(book, ".vex-inf-forms")).toContain("max-width: 760px;");
    expect(rule(book, ".vex-inf-panel")).toContain("background: var(--vex-alias-card);");
  });
});
