/**
 * D2's VEX cell as her circle key (docs/design/H3-DESKTOP.md section 6.2;
 * Phase B, B2): the header's cell over Vex's panel at the right edge, one
 * key that is the whole cell, her face in a 46 circle and her short state
 * word, which hides or shows her panel. The presence is mocked (its wiring is
 * `useVexPresence.test.tsx`); this suite pins:
 *
 *  - the one key, her circle in her mood and her short word, the word VEX
 *    and the panel glyph gone, and H3's portrait, state line, keycaps and
 *    chevron gone;
 *  - one control named for what it does ("Hide Vex", "Show Vex"), naming
 *    her column in `aria-controls`, with no `aria-expanded` or
 *    `aria-pressed` (EC-01), its tooltip and `aria-keyshortcuts` carrying
 *    the chord, her state word as its description;
 *  - every press said once, politely, "Vex shown." or "Vex hidden." (EC-24),
 *    and the announcer of her state word beside the key;
 *  - while a decision waits anywhere, her ring turns ink and her word reads
 *    "Needs you" on the ink plate, with no count (the NEEDS YOU cell keeps
 *    it), and a press still only shows or hides her;
 *  - "Needs you" joins the key's description while a decision waits, so the
 *    circle carries the state where the plate is not drawn; under 1024 the
 *    sheet hides her word and the plate, and the key keeps its name;
 *  - under 1024, while her band rests, a press acts on nothing and says why.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VexPresence } from "../useVexPresence.js";
import { NO_BACKGROUND_WORK } from "../background-work.js";

const presence = vi.hoisted(() => ({ current: null as VexPresence | null }));

vi.mock("../useVexPresence.js", () => ({
  useVexPresence: () => {
    if (presence.current === null) throw new Error("presence not arranged");
    return presence.current;
  },
}));

const { VexHeadCell, VEX_HEAD_NEEDS_WORD } = await import("../VexHeadCell.js");
const { VEX_SECTION_ID } = await import("../vex-section-a11y.js");
const { setVexClosing } = await import("../vex-hide.js");

function arrange(overrides: Partial<VexPresence> = {}): void {
  presence.current = {
    state: "ready",
    word: "Ready",
    fill: "idle",
    scope: "This chat:",
    timerStartedAt: null,
    live: false,
    narration: null,
    background: NO_BACKGROUND_WORK,
    needsYou: { status: "ready", unknownCopy: null, count: 0, items: [], retry: () => undefined, retrying: false },
    ...overrides,
  };
}

function key(): HTMLElement {
  const el = document.querySelector<HTMLElement>("[data-vex-area='vex-key']");
  if (el === null) throw new Error("the key is missing");
  return el;
}

/** What the polite announcer of her shown or hidden press holds now. */
function said(): string {
  return Array.from(document.querySelectorAll("[data-vex-area='vex-section-announcer'] [role='status']"))
    .map((el) => el.textContent ?? "")
    .join("");
}

beforeEach(() => {
  arrange();
});

afterEach(() => {
  cleanup();
  setVexClosing(false);
});

describe("the VEX cell", () => {
  it("is one key holding her circle and her short word, and nothing of the old cell or H3's key", () => {
    render(<VexHeadCell open onToggle={() => undefined} />);
    const cell = document.querySelector<HTMLElement>("[data-vex-area='vex-head-cell']");
    expect(cell?.querySelectorAll("button")).toHaveLength(1);
    expect(key().classList.contains("vex-head-vex__key")).toBe(true);
    const circle = key().querySelector<HTMLElement>("[data-vex-area='kimm-circle']");
    expect(circle?.getAttribute("data-kimm-mood")).toBe("hi");
    expect(key().querySelector(".vex-head-vex__word")?.textContent).toBe("Ready");
    // The word VEX and the panel glyph gave way to her circle.
    expect(cell?.textContent).not.toMatch(/^Vex/);
    expect(key().querySelector(":scope > svg")).toBeNull();
    for (const part of ["portrait", "state", "chevron"]) {
      expect(cell?.querySelector(`.vex-key__${part}`), part).toBeNull();
    }
    expect(cell?.querySelector(".vex-keycaps")).toBeNull();
  });

  it.each([
    ["ready", "Ready", "Ready", "hi"],
    ["thinking", "Thinking", "Thinking", "think"],
    ["working", "Working", "Working", "think"],
    ["awaiting", "Waiting for approval", "Waiting", "offer"],
    ["done", "Done", "Done", "rest"],
    ["error", "Error", "Error", "rest"],
  ] as const)("in %s shows the short word %s and her mood", (state, word, short, mood) => {
    arrange({ state, word });
    render(<VexHeadCell open onToggle={() => undefined} />);
    expect(key().querySelector(".vex-head-vex__word")?.textContent).toBe(short);
    expect(key().querySelector("[data-vex-area='kimm-circle']")?.getAttribute("data-kimm-mood")).toBe(mood);
    // The full word still describes the key.
    const ids = (key().getAttribute("aria-describedby") ?? "").split(" ");
    expect(document.getElementById(ids[0] ?? "")?.textContent).toBe(word);
  });

  it("marks the key open while she shows, and not while she is hidden", () => {
    const view = render(<VexHeadCell open onToggle={() => undefined} />);
    expect(key().getAttribute("data-vex-key-open")).toBe("true");
    view.rerender(<VexHeadCell open={false} onToggle={() => undefined} />);
    expect(key().getAttribute("data-vex-key-open")).toBe("false");
  });

  it("is named for what it does, controls her column, and carries the chord", () => {
    const view = render(<VexHeadCell open onToggle={() => undefined} />);
    expect(key().getAttribute("aria-label")).toBe("Hide Vex");
    expect(key().getAttribute("aria-controls")).toBe(VEX_SECTION_ID);
    expect(key().hasAttribute("aria-expanded")).toBe(false);
    expect(key().hasAttribute("aria-pressed")).toBe(false);
    expect(key().getAttribute("aria-keyshortcuts")).toMatch(/Shift\+B$/);
    view.rerender(<VexHeadCell open={false} onToggle={() => undefined} />);
    expect(key().getAttribute("aria-label")).toBe("Show Vex");
    expect(key().getAttribute("data-vex-key-open")).toBe("false");
  });

  it("is described by her state word, which her column's state row shows", () => {
    arrange({ state: "thinking", word: "Thinking", live: true });
    render(<VexHeadCell open onToggle={() => undefined} />);
    const ids = (key().getAttribute("aria-describedby") ?? "").split(" ");
    expect(ids).toHaveLength(1);
    expect(document.getElementById(ids[0] ?? "")?.textContent).toBe("Thinking");
  });

  it("presses the frame's toggle and says the press once, politely", () => {
    const onToggle = vi.fn();
    const view = render(<VexHeadCell open onToggle={onToggle} />);
    act(() => {
      fireEvent.click(key());
    });
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(said()).toBe("Vex hidden.");
    view.rerender(<VexHeadCell open={false} onToggle={onToggle} />);
    act(() => {
      fireEvent.click(key());
    });
    expect(onToggle).toHaveBeenCalledTimes(2);
    expect(said()).toBe("Vex shown.");
  });

  it("keeps the announcer of her state word beside the key, never in it", () => {
    render(<VexHeadCell open onToggle={() => undefined} />);
    expect(key().querySelector("[role='status']")).toBeNull();
    expect(document.querySelector("[data-vex-area='vex-head-cell'] [role='status']")).not.toBeNull();
  });

  it("reads Needs you, reversed, with an ink ring while a decision waits, and never decides", () => {
    const waiting = (count: number | null) => ({
      status: count === null ? ("unknown" as const) : ("ready" as const),
      unknownCopy: null,
      count,
      items: [],
      retry: () => undefined,
      retrying: false,
    });
    arrange({ state: "thinking", word: "Thinking", needsYou: waiting(2) });
    const onToggle = vi.fn();
    const view = render(<VexHeadCell open onToggle={onToggle} />);
    expect(VEX_HEAD_NEEDS_WORD).toBe("Needs you");
    expect(key().hasAttribute("data-vex-needs")).toBe(true);
    expect(key().querySelector(".vex-head-vex__word")?.textContent).toBe("Needs you");
    expect(key().querySelector("[data-vex-area='kimm-circle']")?.getAttribute("data-kimm-ring")).toBe("needs");
    // No count beside it: the NEEDS YOU cell carries the count.
    expect(key().textContent).toBe("Needs you");
    // A press shows or hides her, and that is all.
    act(() => {
      fireEvent.click(key());
    });
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(key().getAttribute("aria-label")).toBe("Hide Vex");
    // Nothing waits, or nobody could check: her own word and ring.
    arrange({ state: "thinking", word: "Thinking", needsYou: waiting(0) });
    view.rerender(<VexHeadCell open onToggle={onToggle} />);
    expect(key().hasAttribute("data-vex-needs")).toBe(false);
    expect(key().querySelector(".vex-head-vex__word")?.textContent).toBe("Thinking");
    expect(key().querySelector("[data-vex-area='kimm-circle']")?.getAttribute("data-kimm-ring")).toBe("think");
    arrange({ state: "ready", word: "Ready", needsYou: waiting(null) });
    view.rerender(<VexHeadCell open onToggle={onToggle} />);
    expect(key().hasAttribute("data-vex-needs")).toBe(false);
  });

  it("says Needs you in its description while a decision waits, after her state word", () => {
    const waiting = (count: number) => ({
      status: "ready" as const,
      unknownCopy: null,
      count,
      items: [],
      retry: () => undefined,
      retrying: false,
    });
    arrange({ state: "ready", word: "Ready", needsYou: waiting(1) });
    const view = render(<VexHeadCell open={false} onToggle={() => undefined} />);
    const described = (): (string | null | undefined)[] =>
      (key().getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(described()).toEqual(["Ready", VEX_HEAD_NEEDS_WORD]);
    // Its name stays what a press does.
    expect(key().getAttribute("aria-label")).toBe("Show Vex");
    // Held under 1024: her word, Needs you, then the reason.
    const reason = "Vex shows her section after this turn.";
    view.rerender(<VexHeadCell open={false} onToggle={() => undefined} held={reason} />);
    expect(described()).toEqual(["Ready", VEX_HEAD_NEEDS_WORD, reason]);
    // Nothing waits: her state word alone.
    arrange({ state: "ready", word: "Ready", needsYou: waiting(0) });
    view.rerender(<VexHeadCell open={false} onToggle={() => undefined} />);
    expect(described()).toEqual(["Ready"]);
  });

  it("under 1024 stands as her circle alone: the sheet hides her word and the plate, the key keeps its padding", () => {
    const sheet = readFileSync(join(process.cwd(), "src/renderer/styles/global-css/title-bar.css"), "utf8").replace(
      /\/\*[\s\S]*?\*\//g,
      "",
    );
    const body = (selector: string): string => {
      const at = sheet.indexOf(`${selector} {`);
      expect(at, `no rule for ${selector}`).toBeGreaterThan(-1);
      const open = sheet.indexOf("{", at);
      return sheet.slice(open + 1, sheet.indexOf("}", open)).replace(/\s+/g, " ").trim();
    };
    // The word and the plate are the same span's: both leave with it.
    expect(body('.vex-shell-frame[data-vex-tier="band"] .vex-head-vex__mood')).toBe("display: none;");
    expect(body('.vex-shell-frame[data-vex-tier="band"] .vex-head-vex__key')).toBe("padding: 0 20px;");
    // The circle is not the sheet's to hide there.
    expect(sheet).not.toMatch(/\[data-vex-tier="band"\][^{]*\.vex-kimm-circle[^{]*\{[^}]*display:\s*none/);
    render(<VexHeadCell open={false} onToggle={() => undefined} held="Vex shows her section after this turn." />);
    expect(key().querySelector(".vex-head-vex__mood .vex-head-vex__word")).not.toBeNull();
    expect(key().querySelector("[data-vex-area='kimm-circle']")).not.toBeNull();
  });

  it("under 1024, while her band rests, acts on nothing and says why", () => {
    const onToggle = vi.fn();
    const reason = "Vex shows her section after this turn.";
    render(<VexHeadCell open={false} onToggle={onToggle} held={reason} />);
    expect(key().getAttribute("aria-disabled")).toBe("true");
    const ids = (key().getAttribute("aria-describedby") ?? "").split(" ");
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toEqual(["Ready", reason]);
    act(() => {
      fireEvent.click(key());
    });
    expect(onToggle).not.toHaveBeenCalled();
    expect(said()).toBe(reason);
  });
});
