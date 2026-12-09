/**
 * Her circle (`KimmCircle`; Phase B, B2; VEX Cloud's SYSTEM.md part 3): her
 * mood's chip on the field of letters inside a 2px ring, at any size with
 * the same art and crop; the ring at rest, at work (G1: ink 2 with a still
 * light arc) and while a decision waits; display only, so the circle has no
 * name and her chip's `alt` is empty (the key that mounts it is named); and
 * with no art, the field alone, never a placeholder face. Every Vex state
 * reaches a mood the circle draws.
 */

import { cleanup, render } from "@testing-library/react";
import type { JSX, ReactNode } from "react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { kimmMoodOf } from "../../../../features/vex/kimm-mood.js";
import { VEX_STATES } from "../../../../features/vex/vex-state.js";
import { KimmArtProvider } from "../kimm-art-context.js";
import { KIMM_ART_MOOD, KIMM_FILES, KIMM_MOODS, KIMM_SHIPPED_ART, type KimmArtSet, type KimmMood } from "../kimm-assets.js";
import { KIMM_CHIP_SHARE, KIMM_FACE_PX, KimmCircle, kimmCircleRingOf } from "../KimmCircle.js";

const NO_ART: KimmArtSet = {
  ...KIMM_SHIPPED_ART,
  portraits: {
    hi: { state: "missing", file: "art/kimm/absent.webp" },
    think: { state: "missing", file: "art/kimm/absent.webp" },
    offer: { state: "missing", file: "art/kimm/absent.webp" },
    held: { state: "missing", file: "art/kimm/absent.webp" },
    signed: { state: "missing", file: "art/kimm/absent.webp" },
    refused: { state: "missing", file: "art/kimm/absent.webp" },
    rest: { state: "missing", file: "art/kimm/absent.webp" },
  },
  field: { still: { state: "missing", file: "art/kimm/absent.webp" }, wide: KIMM_SHIPPED_ART.field.wide },
};

function withArt(art: KimmArtSet, node: ReactNode): JSX.Element {
  return <KimmArtProvider art={art}>{node}</KimmArtProvider>;
}

function circle(): HTMLElement {
  const el = document.querySelector<HTMLElement>("[data-vex-area='kimm-circle']");
  if (el === null) throw new Error("the circle is missing");
  return el;
}

afterEach(() => {
  cleanup();
});

describe("her circle", () => {
  it.each(KIMM_MOODS)("draws the %s mood with her chip for it", (mood: KimmMood) => {
    render(<KimmCircle mood={mood} />);
    const img = circle().querySelector("img");
    expect(circle().getAttribute("data-kimm-mood")).toBe(mood);
    expect(circle().getAttribute("data-kimm-art")).toBe("ready");
    expect(img?.getAttribute("src")).toBe(`/${KIMM_FILES.chips[KIMM_ART_MOOD[mood]]}`);
  });

  it("has no name of its own: the circle is hidden and her chip's alt is empty", () => {
    render(<KimmCircle mood="hi" />);
    expect(circle().getAttribute("aria-hidden")).toBe("true");
    expect(circle().getAttribute("aria-label")).toBeNull();
    expect(circle().querySelector("img")?.getAttribute("alt")).toBe("");
    expect(circle().querySelector("button")).toBeNull();
  });

  it("is 46 across by default with a 2px ring, and the same crop at any size", () => {
    const view = render(<KimmCircle mood="rest" />);
    expect(KIMM_FACE_PX).toBe(46);
    expect(circle().style.getPropertyValue("--vex-kimm-face")).toBe("46px");
    const ring = circle().querySelector(".vex-kimm-circle__ring");
    expect(ring?.getAttribute("stroke-width")).toBe("2");
    expect(ring?.getAttribute("r")).toBe("22");
    // The chip is 70% of the seat (the circle less its ring and gap), the
    // 150 chip scaled to fill it.
    const width = (size: number): number => Number.parseFloat(circle().querySelector("img")?.style.width ?? "0") / (size - 10);
    expect(width(46)).toBeCloseTo(KIMM_CHIP_SHARE, 5);
    view.rerender(<KimmCircle mood="rest" size={60} />);
    expect(circle().style.getPropertyValue("--vex-kimm-face")).toBe("60px");
    expect(width(60)).toBeCloseTo(KIMM_CHIP_SHARE, 5);
  });

  it("sets the field of letters as the seat's ground", () => {
    render(<KimmCircle mood="rest" />);
    expect(circle().style.getPropertyValue("--vex-kimm-circle-field")).toBe(`url("/${KIMM_FILES.field.still}")`);
  });

  it("rings at rest, at work with a still light arc, and in ink while a decision waits", () => {
    const view = render(<KimmCircle mood="rest" />);
    expect(circle().getAttribute("data-kimm-ring")).toBe("rest");
    expect(circle().querySelector(".vex-kimm-circle__arc")).toBeNull();
    view.rerender(<KimmCircle mood="think" />);
    expect(circle().getAttribute("data-kimm-ring")).toBe("think");
    expect(circle().querySelector(".vex-kimm-circle__arc")).not.toBeNull();
    view.rerender(<KimmCircle mood="think" needs />);
    expect(circle().getAttribute("data-kimm-ring")).toBe("needs");
    expect(circle().querySelector(".vex-kimm-circle__arc")).toBeNull();
    view.rerender(<KimmCircle mood="offer" needs />);
    expect(circle().getAttribute("data-kimm-ring")).toBe("needs");
  });

  it("maps every mood and the needs state to one ring", () => {
    for (const mood of KIMM_MOODS) {
      expect(kimmCircleRingOf(mood, true)).toBe("needs");
      expect(kimmCircleRingOf(mood, false)).toBe(mood === "think" ? "think" : "rest");
    }
  });

  it("draws the field alone where her art is missing, never a placeholder face", () => {
    render(withArt(NO_ART, <KimmCircle mood="hi" />));
    expect(circle().getAttribute("data-kimm-art")).toBe("missing");
    expect(circle().querySelector("img")).toBeNull();
    expect(circle().style.getPropertyValue("--vex-kimm-circle-field")).toBe("");
  });

  it("reaches a drawn mood from every Vex state", () => {
    for (const state of VEX_STATES) {
      const mood = kimmMoodOf(state);
      expect(KIMM_MOODS).toContain(mood);
    }
  });

  it("keeps the shape law: the ring is SVG and the seat is clipped, never rounded", () => {
    const css = readFileSync(resolve(__dirname, "../../../../styles/global-css/kimm.css"), "utf8");
    const rules = css.slice(css.indexOf("---- her circle"), css.indexOf("/* ---- held"));
    expect(rules).not.toMatch(/border-radius/);
    expect(rules).toMatch(/\.vex-kimm-circle__seat \{[^}]*clip-path: circle\(50%\);/);
    expect(rules).toMatch(/--vex-kimm-ring-work: var\(--vex-alias-label-secondary\);/);
  });
});
