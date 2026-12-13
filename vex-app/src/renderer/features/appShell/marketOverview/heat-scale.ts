/**
 * The heatmap's colour scale: a fixed diverging scale capped at 5%, in steps.
 *
 * A move of 0.1% or less reads as flat. Past it, each side has six steps,
 * starting at 0.1, 0.5, 1, 2, 3 and 5%; 5% and over is the brightest. The
 * scale never depends on the session's biggest mover, so the same move wears
 * the same colour every minute and on every venue.
 *
 * A step names a pair of tokens in tokens.css (`--vex-alias-heat-<step>`)
 * and the ink its type takes (`HEAT_STEP_INK`), chosen by the fill's
 * luminance and measured by `heat-scale-contrast.test.ts`. The page sets the
 * step as a `data-heat` attribute; the stylesheet does the painting, so no
 * colour is ever written inline.
 */

export type HeatSide = "up" | "down";
export type HeatLevel = 1 | 2 | 3 | 4 | 5 | 6;
export type HeatStep = "flat" | `${HeatSide}-${HeatLevel}`;

/** At or under this size (in percent) a move reads as flat. */
export const HEAT_FLAT_MAX_PCT = 0.1;

/** Where each level starts, in percent: level 1 is past the flat band. */
export const HEAT_LEVEL_STARTS: readonly [number, number, number, number, number, number] = [
  HEAT_FLAT_MAX_PCT,
  0.5,
  1,
  2,
  3,
  5,
];

/** The cap: a move this size or larger takes the brightest step. */
export const HEAT_CAP_PCT = 5;

/** The step a 24 hour change in percent takes. Not a number reads flat. */
export function heatStep(changePct: number): HeatStep {
  if (!Number.isFinite(changePct)) return "flat";
  const size = Math.abs(changePct);
  if (size <= HEAT_FLAT_MAX_PCT) return "flat";
  const side: HeatSide = changePct > 0 ? "up" : "down";
  let level: HeatLevel = 1;
  if (size >= 5) level = 6;
  else if (size >= 3) level = 5;
  else if (size >= 2) level = 4;
  else if (size >= 1) level = 3;
  else if (size >= 0.5) level = 2;
  return `${side}-${String(level)}` as HeatStep;
}

/** The legend's order, the deepest loss to the brightest gain. */
export const HEAT_STEPS: readonly HeatStep[] = [
  "down-6",
  "down-5",
  "down-4",
  "down-3",
  "down-2",
  "down-1",
  "flat",
  "up-1",
  "up-2",
  "up-3",
  "up-4",
  "up-5",
  "up-6",
];

export type HeatInk = "light" | "dark";

/**
 * The ink on each step: white on the deep fills, the ground's near-black on
 * the bright ones, whichever reads better. Measured, not guessed: the
 * contrast test computes both inks on every fill and fails when this table
 * names the weaker one or the chosen one is under 4.5:1.
 */
export const HEAT_STEP_INK: Readonly<Record<HeatStep, HeatInk>> = {
  flat: "light",
  "up-1": "light",
  "up-2": "light",
  "up-3": "dark",
  "up-4": "dark",
  "up-5": "dark",
  "up-6": "dark",
  "down-1": "light",
  "down-2": "light",
  "down-3": "light",
  "down-4": "light",
  "down-5": "dark",
  "down-6": "dark",
};

/** The words a step stands for, for the legend's screen-reader line. */
export function heatStepWords(step: HeatStep): string {
  if (step === "flat") return `flat, within ${String(HEAT_FLAT_MAX_PCT)}%`;
  const [side, levelText] = step.split("-");
  const index = Number(levelText) - 1;
  const from = HEAT_LEVEL_STARTS[index] ?? HEAT_CAP_PCT;
  const to = HEAT_LEVEL_STARTS[index + 1];
  const range = to === undefined ? `${String(from)}% or more` : `${String(from)} to ${String(to)}%`;
  return `${side === "up" ? "up" : "down"} ${range}`;
}

/**
 * How large a tile draws its words, from its share of the volume shown: a
 * large tile makes the change its biggest figure, a small one keeps what
 * fits.
 */
export type HeatTileSize = "l" | "m" | "s";

export function heatTileSize(weight: number): HeatTileSize {
  if (weight >= 0.12) return "l";
  if (weight >= 0.03) return "m";
  return "s";
}
