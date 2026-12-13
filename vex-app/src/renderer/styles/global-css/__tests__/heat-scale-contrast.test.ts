/**
 * THE HEATMAP'S TYPE IS READABLE ON EVERY STEP - measured, not pinned.
 *
 * Reads tokens.css, resolves each `--vex-alias-heat-*` fill and both inks
 * through the static tier, and computes the WCAG 2.x contrast ratio of each
 * ink on each fill. The ink a step names (`HEAT_STEP_INK`) must be the
 * better of the two and hold 4.5:1, the floor for the change and the share
 * line (12px type); 4.5 clears the 3:1 a large ticker owes as well.
 *
 * It also holds the scale's shape: on each side the fill grows lighter step
 * by step (bigger moves read brighter), and the 5% steps stand clear of the
 * ground so the brightest tiles read sharp, not lost in the dark.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { HEAT_STEP_INK, HEAT_STEPS, type HeatStep } from "../../../features/appShell/marketOverview/heat-scale.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const tokensCss = readFileSync(path.join(here, "..", "tokens.css"), "utf8");

function ruleBody(selector: string): string {
  const at = tokensCss.indexOf(`${selector} {`);
  if (at < 0) throw new Error(`selector "${selector}" not found`);
  const open = tokensCss.indexOf("{", at);
  const close = tokensCss.indexOf("\n}", open);
  return tokensCss.slice(open + 1, close);
}

const staticTier = ruleBody("@theme");
const room = ruleBody(":root");

function declared(body: string, token: string): string | undefined {
  return new RegExp(`(?:^|[\\s;])${token}:\\s*([^;]+);`).exec(body)?.[1]?.trim();
}

function resolveHex(token: string): string {
  const value = declared(room, token) ?? declared(staticTier, token);
  if (value === undefined) throw new Error(`${token} is not declared`);
  const hop = /^var\((--[a-z0-9-]+)\)$/.exec(value);
  if (hop?.[1] !== undefined) return resolveHex(hop[1]);
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`${token} resolved to "${value}", not a plain hex`);
  return value.toLowerCase();
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

const LIGHT = resolveHex("--vex-alias-heat-ink-light");
const DARK = resolveHex("--vex-alias-heat-ink-dark");
const GROUND = resolveHex("--vex-alias-bg-base");
const fill = (step: HeatStep): string => resolveHex(`--vex-alias-heat-${step}`);

describe("heatmap scale contrast", () => {
  it("resolves every step and both inks to a plain hex", () => {
    expect(LIGHT).toBe("#ffffff");
    expect(DARK).toBe(GROUND);
    for (const step of HEAT_STEPS) expect(fill(step)).toMatch(/^#[0-9a-f]{6}$/);
  });

  for (const step of HEAT_STEPS) {
    it(`${step}: the named ink is the better one and holds 4.5:1`, () => {
      const onLight = contrast(fill(step), LIGHT);
      const onDark = contrast(fill(step), DARK);
      const chosen = HEAT_STEP_INK[step] === "light" ? onLight : onDark;
      const other = HEAT_STEP_INK[step] === "light" ? onDark : onLight;
      expect(chosen, `${step} ${fill(step)}: white ${onLight.toFixed(2)}, dark ${onDark.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
      expect(chosen).toBeGreaterThanOrEqual(other);
      // Large tickers owe 3:1; the 4.5 above already clears it.
      expect(chosen).toBeGreaterThanOrEqual(3);
    });
  }

  it("grows lighter with the size of the move, on both sides", () => {
    for (const side of ["up", "down"] as const) {
      const ladder = [1, 2, 3, 4, 5, 6].map((level) => luminance(fill(`${side}-${String(level)}` as HeatStep)));
      for (let i = 1; i < ladder.length; i += 1) {
        expect(ladder[i], `${side}-${String(i + 1)}`).toBeGreaterThan(ladder[i - 1] ?? 0);
      }
    }
  });

  it("stands a +1% move and the 5% steps clear of the ground", () => {
    // +1% is a clearly visible green: well off the ground.
    expect(contrast(fill("up-3"), GROUND)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(fill("up-6"), GROUND)).toBeGreaterThanOrEqual(7);
    expect(contrast(fill("down-6"), GROUND)).toBeGreaterThanOrEqual(4.5);
    // The flat grey is a tile, not the ground.
    expect(contrast(fill("flat"), GROUND)).toBeGreaterThan(1.5);
  });
});
