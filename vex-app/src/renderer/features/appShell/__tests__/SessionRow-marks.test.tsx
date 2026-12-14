/**
 * A chat's mark in the chats column (docs/design/H3-DESKTOP.md section 1.4,
 * "A chat's mark"): what each mark draws in the time's slot, what the row's
 * name says, that a mission's tag stands instead of it, and the sheet's
 * rules: the dots pulse only with motion allowed, the mark leaves with the
 * time under the row's keys, and New reply sets the title in ink.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { SessionListItem } from "@shared/schemas/sessions.js";
import { SessionRow } from "../SessionRows/SessionRow.js";
import type { ChatRowMark } from "../chat-marks.js";

const TODAY_NOON = new Date();
TODAY_NOON.setHours(12, 41, 0, 0);

function session(over: Partial<SessionListItem> = {}): SessionListItem {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    mode: "agent",
    permission: "full",
    title: "Research TAO",
    initialGoal: null,
    startedAt: TODAY_NOON.toISOString(),
    endedAt: null,
    missionStatus: null,
    pinnedAt: null,
    ...over,
  };
}

function renderRow(mark: ChatRowMark, row: SessionListItem = session(), selected = false): HTMLElement {
  const view = render(
    <SessionRow
      row={row}
      selected={selected}
      variant="sidebar"
      mark={mark}
      onSelect={vi.fn()}
      onTogglePin={vi.fn()}
      onRequestRemove={vi.fn()}
      pinPending={false}
    />,
  );
  const element = view.container.querySelector<HTMLElement>("[data-vex-ls-item='row']");
  if (element === null) throw new Error("row missing");
  return element;
}

function select(row: HTMLElement): HTMLElement {
  const button = row.querySelector<HTMLElement>(".vex-ls-row__select");
  if (button === null) throw new Error("select button missing");
  return button;
}

describe("Working", () => {
  it("draws three dots where the time was, and the name says Working", () => {
    const row = renderRow("working");
    expect(row.getAttribute("data-chat-mark")).toBe("working");
    const mark = row.querySelector("[data-mark='working']");
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(mark?.querySelectorAll(".vex-ls-row__dot")).toHaveLength(3);
    expect(row.querySelector(".vex-ls-row__time")).toBeNull();
    expect(screen.getByRole("button", { name: "Research TAO Working" })).toBe(select(row));
  });

  it("shows on the open chat too", () => {
    const row = renderRow("working", session(), true);
    expect(row.getAttribute("data-selected")).toBe("true");
    expect(row.querySelector("[data-mark='working']")).not.toBeNull();
  });

  it("is never a live region, so the pulse says nothing to a screen reader", () => {
    const row = renderRow("working");
    expect(row.querySelector("[aria-live], [role='status'], [role='alert']")).toBeNull();
  });
});

describe("Needs you", () => {
  it("draws the still target where the time was, and the name says Needs you", () => {
    const row = renderRow("needs-you");
    expect(row.getAttribute("data-chat-mark")).toBe("needs-you");
    const square = row.querySelector("[data-mark='needs-you'] .vex-sq");
    expect(square?.getAttribute("data-state")).toBe("warning");
    expect(row.querySelector(".vex-ls-row__dot")).toBeNull();
    expect(row.querySelector(".vex-ls-row__time")).toBeNull();
    expect(screen.getByRole("button", { name: "Research TAO Needs you" })).toBe(select(row));
  });
});

describe("New reply", () => {
  it("keeps the time and says new reply after it", () => {
    const row = renderRow("new-reply");
    expect(row.getAttribute("data-chat-mark")).toBe("new-reply");
    expect(row.querySelector(".vex-ls-row__time")?.textContent).toBe("12:41");
    expect(row.querySelector(".vex-ls-row__mark")).toBeNull();
    expect(screen.getByRole("button", { name: "Research TAO 12:41, new reply" })).toBe(select(row));
  });
});

describe("idle", () => {
  it("is the row as before: the time, no mark", () => {
    const row = renderRow("idle");
    expect(row.hasAttribute("data-chat-mark")).toBe(false);
    expect(row.querySelector(".vex-ls-row__mark")).toBeNull();
    expect(screen.getByRole("button", { name: "Research TAO 12:41" })).toBe(select(row));
  });
});

describe("a mission row keeps its tag", () => {
  it("says RUNNING with its square, and no chat mark, whatever the mark", () => {
    const row = renderRow("working", session({ mode: "mission", missionStatus: "running" }));
    expect(row.hasAttribute("data-chat-mark")).toBe(false);
    expect(row.querySelector(".vex-ls-row__mark")).toBeNull();
    expect(row.querySelector(".vex-ls-row__state")?.textContent).toBe("Running");
  });

  it("wears the chat's mark once it has no tag (set up, or finished)", () => {
    const row = renderRow("working", session({ mode: "mission", missionStatus: null }));
    expect(row.getAttribute("data-chat-mark")).toBe("working");
  });
});

describe("the sheet (left-sidebar.css)", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const css = readFileSync(path.join(here, "..", "..", "..", "styles", "global-css", "left-sidebar.css"), "utf8");
  const block = (selector: string, from = 0): string => {
    const at = css.indexOf(`${selector} {`, from);
    expect(at, `${selector} has a rule`).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf("}", at));
  };

  it("pulses the dots on the loading hatch's cycle and the standard curve, staggered", () => {
    expect(block(".vex-ls-row__dot")).toMatch(
      /animation: vex-ls-dot-pulse var\(--vex-duration-blink-hatch\) var\(--vex-ease-standard\) infinite;/,
    );
    expect(block(".vex-ls-row__dot:nth-child(2)")).toMatch(/animation-delay: calc\(var\(--vex-duration-blink-hatch\) \/ 6\);/);
    expect(block(".vex-ls-row__dot:nth-child(3)")).toMatch(/animation-delay: calc\(var\(--vex-duration-blink-hatch\) \/ 3\);/);
  });

  it("holds the dots still under reduced motion and Save-Data", () => {
    const reduced = css.indexOf("@media (prefers-reduced-motion: reduce)", css.indexOf("@keyframes vex-ls-dot-pulse"));
    expect(reduced).toBeGreaterThan(-1);
    expect(block(".vex-ls-row__dot", reduced)).toMatch(/animation: none;/);
    expect(block("html[data-still] .vex-ls-row__dot")).toMatch(/animation: none;/);
  });

  it("draws the dots in the hud, the running square's ink", () => {
    expect(block('.vex-ls-row__mark[data-mark="working"]')).toMatch(/color: var\(--vex-alias-state-running-mark\);/);
  });

  it("takes the mark out of the row with the time when the keys come", () => {
    const rule = css.slice(css.indexOf(".vex-ls-row:hover .vex-ls-row__time,"));
    const head = rule.slice(0, rule.indexOf("{"));
    expect(head).toContain(".vex-ls-row:hover .vex-ls-row__mark");
    expect(head).toContain(".vex-ls-row:has(:focus-visible) .vex-ls-row__mark");
    expect(rule.slice(rule.indexOf("{"), rule.indexOf("}"))).toMatch(/display: none;/);
  });

  it("sets a new reply's title in ink", () => {
    expect(block('.vex-ls-row[data-chat-mark="new-reply"] .vex-ls-row__t')).toMatch(
      /color: var\(--vex-alias-label-primary\);/,
    );
  });
});
