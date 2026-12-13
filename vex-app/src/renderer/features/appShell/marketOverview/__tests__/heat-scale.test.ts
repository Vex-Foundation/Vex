/**
 * The heatmap's scale: fixed steps, capped at 5%, the same colour for the
 * same move whatever else moved.
 */

import { describe, expect, it } from "vitest";
import { HEAT_STEP_INK, HEAT_STEPS, heatStep, heatStepWords, heatTileSize } from "../heat-scale.js";

describe("heatStep", () => {
  it("reads a move of 0.1% or less as flat, either way", () => {
    for (const move of [0, 0.04, -0.05, 0.1, -0.1]) expect(heatStep(move)).toBe("flat");
    expect(heatStep(Number.NaN)).toBe("flat");
    expect(heatStep(Number.POSITIVE_INFINITY)).toBe("flat");
  });

  it("gives each band its own step, starting at 0.1, 0.5, 1, 2, 3 and 5%", () => {
    const cases: ReadonlyArray<readonly [number, string]> = [
      [0.11, "up-1"],
      [0.49, "up-1"],
      [0.5, "up-2"],
      [0.99, "up-2"],
      [1, "up-3"],
      [1.99, "up-3"],
      [2, "up-4"],
      [3, "up-5"],
      [4.99, "up-5"],
      [5, "up-6"],
      [-0.2, "down-1"],
      [-0.5, "down-2"],
      [-1, "down-3"],
      [-2.5, "down-4"],
      [-3, "down-5"],
      [-5, "down-6"],
    ];
    for (const [move, step] of cases) expect(heatStep(move), String(move)).toBe(step);
  });

  it("caps at 5%: a 27% and an 8% move wear the brightest step", () => {
    expect(heatStep(27)).toBe("up-6");
    expect(heatStep(-8)).toBe("down-6");
    expect(heatStep(5)).toBe(heatStep(500));
  });

  it("maps the owner's spread to steps that never depend on one another", () => {
    const spread = [-8, -3, -1, -0.05, 0.5, 1, 2, 5, 27];
    expect(spread.map(heatStep)).toEqual(["down-6", "down-5", "down-3", "flat", "up-2", "up-3", "up-4", "up-6", "up-6"]);
    // The same move alone gives the same step: no session maximum.
    expect(heatStep(1)).toBe("up-3");
  });

  it("lists thirteen steps for the legend, deepest loss to brightest gain, each with an ink", () => {
    expect(HEAT_STEPS).toHaveLength(13);
    expect(HEAT_STEPS[0]).toBe("down-6");
    expect(HEAT_STEPS[6]).toBe("flat");
    expect(HEAT_STEPS[12]).toBe("up-6");
    for (const step of HEAT_STEPS) expect(["light", "dark"]).toContain(HEAT_STEP_INK[step]);
  });

  it("says what each step means", () => {
    expect(heatStepWords("flat")).toBe("flat, within 0.1%");
    expect(heatStepWords("up-3")).toBe("up 1 to 2%");
    expect(heatStepWords("down-6")).toBe("down 5% or more");
  });
});

describe("heatTileSize", () => {
  it("is large from 12% of the volume, medium from 3%, small under", () => {
    expect(heatTileSize(0.48)).toBe("l");
    expect(heatTileSize(0.12)).toBe("l");
    expect(heatTileSize(0.05)).toBe("m");
    expect(heatTileSize(0.008)).toBe("s");
  });
});
