/**
 * CLOUD'S EDGES IN THE SHEETS (SYSTEM.md part 1, B1 of the desktop UI
 * update): where each of the four levels is drawn. A chosen place in a list
 * is the flat 10% fill with a 2px ink bar on its left edge, a hovered row the
 * 6% fill; a highlighted menu row the chosen fill alone. The token values
 * themselves are pinned by `surface-steps.test.ts` and measured by
 * `status-contrast.test.ts`.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));

function sheet(name: string): string {
  return readFileSync(path.join(here, "..", name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
}

/** The body of the first rule whose selector list is exactly `selector`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  const match = new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (match === null) throw new Error(`no rule for ${selector}`);
  return match[1] ?? "";
}

describe("a chosen row: the flat fill and the 2px ink bar", () => {
  const left = sheet("left-sidebar.css");
  const settings = sheet("settings.css");

  it.each([
    [left, ".vex-ls-nrow[data-selected]"],
    [left, ".vex-ls-nrow--nav[data-selected]"],
    [left, ".vex-ls-row[data-selected]"],
    [left, ".vex-st-proj[data-selected]"],
  ])("%#: %s wears the ink bar", (css, selector) => {
    expect(rule(css, selector)).toContain("box-shadow: var(--vex-alias-chosen-bar);");
  });

  it("the chosen settings row draws its bar as a 2px ink mark (settings.css draws no shadow)", () => {
    const bar = rule(settings, '.vex-set__item[aria-current="page"]::before');
    expect(bar).toContain("width: 2px;");
    expect(bar).toContain("left: 0;");
    expect(bar).toContain("background: var(--vex-alias-label-primary);");
  });

  it("a hovered row takes the 6% hover fill, never the chosen fill", () => {
    expect(rule(left, ".vex-ls-nrow:hover")).toContain("background: var(--vex-alias-interactive-hover);");
    expect(rule(left, ".vex-ls-nrow--nav:hover")).toContain("background: var(--vex-alias-interactive-hover);");
    expect(rule(left, ".vex-ls-row:hover,\n.vex-ls-row:has(:focus-visible)")).toContain(
      "background: var(--vex-alias-interactive-hover);",
    );
    expect(rule(settings, ".vex-set__item:hover")).toContain("background: var(--vex-alias-interactive-hover);");
  });

  it("a highlighted menu row is the chosen fill alone", () => {
    const body = rule(sheet("ui-primitives/menu.css"), ".vex-menu-item[data-selected]");
    expect(body).toContain("background: var(--vex-alias-fill-chosen);");
    expect(body).not.toContain("box-shadow");
  });
});
