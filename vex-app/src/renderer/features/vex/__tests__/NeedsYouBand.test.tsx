/**
 * The Needs-you band (Phase B, B2; VEX Cloud's SYSTEM.md part 5): drawn only
 * while a decision waits somewhere not on screen. This suite pins:
 *
 *  - shown and hidden by each condition: the frame's (`shown`: from 1024,
 *    her panel hidden, the agent shell, not the Needs you page), nothing
 *    waiting, a count nobody verified, and a chat on screen that holds any
 *    waiting decision (never drawn there, so it cannot move a docked card);
 *  - its words: what waits, where, its kind and how many more;
 *  - Review routes to the Needs you page at that decision and never
 *    decides: the reveal and the decision paths are never reached.
 */

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NeedsYouItem } from "../needs-you.js";
import type { NeedsYouResult } from "../useVexPresence.js";

const model = vi.hoisted(() => ({ current: null as NeedsYouResult | null }));
const decide = vi.hoisted(() => ({ calls: 0 }));

vi.mock("../useVexPresence.js", () => ({
  useNeedsYou: () => {
    if (model.current === null) throw new Error("Needs you not arranged");
    return model.current;
  },
}));
// The decision path must never be reached from the band.
vi.mock("../../appShell/ApprovalCard/reveal-approval-card.js", () => ({
  revealApprovalCard: () => {
    decide.calls += 1;
  },
}));

const { NeedsYouBand, needsYouBandItems, needsYouBandStateText, NEEDS_YOU_BAND_GO } = await import("../NeedsYouBand.js");
const { useUiStore } = await import("../../../stores/uiStore.js");

function item(n: number, overrides: Partial<NeedsYouItem> = {}): NeedsYouItem {
  return {
    key: `approval:a${String(n)}`,
    kind: "approval",
    title: `Swap ${String(n)}00 USDC for ETH on Base.`,
    metaLead: "Swap chat · since",
    metaTime: "14:12 UTC",
    go: "Review",
    where: "Swap chat",
    groupKey: `session:s${String(n)}`,
    sessionId: `s${String(n)}`,
    projectId: null,
    approvalId: `a${String(n)}`,
    createdAt: null,
    expiresAt: null,
    ...overrides,
  };
}

function arrange(items: readonly NeedsYouItem[], overrides: Partial<NeedsYouResult> = {}): void {
  model.current = {
    status: "ready",
    unknownCopy: null,
    count: items.length,
    items,
    retry: () => undefined,
    retrying: false,
    ...overrides,
  };
}

function band(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-vex-area='needs-you-band']");
}

beforeEach(() => {
  decide.calls = 0;
  arrange([item(1)]);
  useUiStore.setState({ shellRoute: { kind: "none" } });
});

afterEach(() => {
  cleanup();
});

describe("the Needs-you band", () => {
  it("draws what waits elsewhere: what, where, its kind and Review", () => {
    render(<NeedsYouBand shown activeSessionId="s9" />);
    expect(band()?.getAttribute("aria-label")).toBe("Needs you");
    expect(band()?.querySelector(".vex-needs-band__item b")?.textContent).toBe("Swap 100 USDC for ETH on Base.");
    expect(band()?.querySelector(".vex-needs-band__item span")?.textContent).toBe("Swap chat · since 14:12 UTC");
    expect(band()?.querySelector(".vex-needs-band__state")?.textContent).toBe("Approval");
    const go = band()?.querySelector("button");
    expect(go?.textContent).toBe(NEEDS_YOU_BAND_GO);
    expect(band()?.querySelectorAll("button")).toHaveLength(1);
  });

  it("is drawn on the welcome, where no chat is on screen", () => {
    render(<NeedsYouBand shown activeSessionId={null} />);
    expect(band()).not.toBeNull();
  });

  it("is not drawn while the frame's conditions do not hold", () => {
    render(<NeedsYouBand shown={false} activeSessionId="s9" />);
    expect(band()).toBeNull();
  });

  it("is not drawn while nothing waits", () => {
    arrange([]);
    render(<NeedsYouBand shown activeSessionId="s9" />);
    expect(band()).toBeNull();
  });

  it("is not drawn on a count nobody verified", () => {
    arrange([item(1)], { status: "loading", count: null });
    const view = render(<NeedsYouBand shown activeSessionId="s9" />);
    expect(band()).toBeNull();
    arrange([item(1)], { status: "unknown", count: null });
    view.rerender(<NeedsYouBand shown activeSessionId="s9" />);
    expect(band()).toBeNull();
  });

  it("is never drawn in a chat that holds a waiting decision, whatever waits elsewhere", () => {
    arrange([item(2), item(1)]);
    const view = render(<NeedsYouBand shown activeSessionId="s1" />);
    expect(band()).toBeNull();
    // The decision in this chat clears: the band may now say the other one.
    arrange([item(2)]);
    view.rerender(<NeedsYouBand shown activeSessionId="s1" />);
    expect(band()).not.toBeNull();
  });

  it("says how many more wait beside the first", () => {
    expect(needsYouBandStateText([item(1), item(2), item(3)])).toBe("Approval · 2 more");
    expect(needsYouBandStateText([item(1, { kind: "question" })])).toBe("Question");
    expect(needsYouBandStateText([])).toBe("");
    expect(needsYouBandItems({ status: "ready", items: [item(1)] }, { activeSessionId: "s1" })).toEqual([]);
    expect(needsYouBandItems({ status: "ready", items: [item(1)] }, { activeSessionId: null })).toHaveLength(1);
  });

  it("Review opens the Needs you page at that decision and never decides", () => {
    render(<NeedsYouBand shown activeSessionId="s9" />);
    const go = band()?.querySelector<HTMLButtonElement>("button");
    if (!go) throw new Error("Review is missing");
    fireEvent.click(go);
    expect(useUiStore.getState().shellRoute).toEqual({ kind: "needsYou", origin: null, approvalId: "a1" });
    expect(decide.calls).toBe(0);
  });

  it("Review opens the page at its top for a wait that is not an approval", () => {
    arrange([item(1, { kind: "recover", approvalId: null })]);
    render(<NeedsYouBand shown activeSessionId="s9" />);
    const go = band()?.querySelector<HTMLButtonElement>("button");
    if (!go) throw new Error("Review is missing");
    fireEvent.click(go);
    expect(useUiStore.getState().shellRoute).toEqual({ kind: "needsYou", origin: null, approvalId: null });
  });
});
