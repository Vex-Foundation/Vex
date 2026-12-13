/**
 * THE TRAFFIC LIGHTS' ZONE STAYS CLEAR (docs/design/H3-DESKTOP.md section
 * 4.7), at every window width, with the chats column open, folded by the
 * user and forced to the rail, and at the page zooms a person can set.
 *
 * macOS draws its three lights at window points 20 to 72 across, 32 to 44
 * down (`src/shared/window-chrome.ts`), whatever the page's zoom; the head
 * row is laid out in CSS pixels, a point divided by the zoom factor. Zoomed
 * out to 0.83, a head cell 76 CSS pixels wide was 63 points and its rule ran
 * through the green light. The head's leftmost cell is held to the lights'
 * edge at the zoom (`--vex-lights-cell`, window-chrome.css); the rail below
 * keeps its 76.
 *
 * WHAT IS READ, in the H3 shell harness (the real shell and stylesheet, only
 * the preload bridge stood in for) on a mac window, with `?zoom=` telling the
 * head row the factor as `useWindowChrome` does in the app and the stand-in
 * lights drawn where that zoom puts them:
 *
 *   1. The head row's leftmost cell is at least the rail's 76 and ends at
 *      least 4 past the lights; at zoom 1 over the rail it is exactly 76,
 *      the rail's width.
 *   2. No visible mark (text, an icon, an image) meets the lights' box.
 *   3. No vertical rule in the head row stands inside the lights' span.
 *
 * Run: pnpm --dir vex-app exec playwright test --project h3-window-chrome
 * (VEX_H3_PORT=<port> to use or start a harness on another port).
 */

import { expect, test, type Page } from "@playwright/test";
import {
  TRAFFIC_LIGHT_POSITION,
  TRAFFIC_LIGHT_SIZE,
  TRAFFIC_LIGHTS_CELL_MARGIN,
  TRAFFIC_LIGHTS_END,
} from "../src/shared/window-chrome.js";
import { openHarness } from "./h3-harness-load.js";

const RAIL = 76;
const STATES = ["new-chat", "studio-project", "lighter-desk", "board", "settings"] as const;
/** 1, Cmd - once (0.833), twice (0.667), and Cmd + once (1.2). */
const ZOOMS = [1, 0.8333, 0.6667, 1.2] as const;
/** Forced to the rail under 1280; the user's fold from 1280 up. */
const WIDTHS = [1000, 1204, 1279, 1280, 1440, 2560] as const;
const FOLDABLE_FROM = 1280;

interface Zone {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
}

interface Reading {
  readonly cell: string | null;
  readonly cellWidth: number;
  readonly rail: boolean;
  readonly marks: readonly string[];
  readonly rules: readonly string[];
}

function zoneAt(zoom: number): Zone {
  return {
    x0: TRAFFIC_LIGHT_POSITION.x / zoom,
    x1: TRAFFIC_LIGHTS_END / zoom,
    y0: TRAFFIC_LIGHT_POSITION.y / zoom,
    y1: (TRAFFIC_LIGHT_POSITION.y + TRAFFIC_LIGHT_SIZE) / zoom,
  };
}

async function read(page: Page, zone: Zone): Promise<Reading> {
  return page.evaluate((z) => {
    const head = document.querySelector(".vex-shell-head");
    const first = head
      ? [...head.children].find((c) => {
          const b = c.getBoundingClientRect();
          return b.width > 0 && b.x < 1;
        })
      : undefined;
    const name = (el: Element): string =>
      `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className || "").slice(0, 48)}`;
    const marks: string[] = [];
    const rules: string[] = [];
    for (const el of document.querySelectorAll("body *")) {
      if (el.closest("[data-vex-h3-standin]")) continue;
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.opacity === "0" || cs.display === "none") continue;
      if (b.bottom > z.y0 && b.y < z.y1) {
        if (Number.parseFloat(cs.borderRightWidth) > 0 && b.right - 1 >= z.x0 && b.right - 1 < z.x1) {
          rules.push(`right rule at ${b.right.toFixed(1)}: ${name(el)}`);
        }
        if (Number.parseFloat(cs.borderLeftWidth) > 0 && b.x >= z.x0 && b.x < z.x1) {
          rules.push(`left rule at ${b.x.toFixed(1)}: ${name(el)}`);
        }
      }
      if (el.closest("svg") !== null && !(el instanceof SVGSVGElement)) continue;
      const leaf =
        el instanceof SVGSVGElement ||
        el.tagName === "IMG" ||
        [...el.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== "");
      if (!leaf) continue;
      if (b.right > z.x0 && b.x < z.x1 && b.bottom > z.y0 && b.y < z.y1) marks.push(name(el));
    }
    return {
      cell: first?.getAttribute("data-vex-head-cell") ?? null,
      cellWidth: first?.getBoundingClientRect().width ?? 0,
      // The chats column, or Studio's in Studio: never the account cell,
      // which carries the same mark in the bottom row.
      rail:
        document.querySelector(
          ':is([data-vex-area="sessions-sidebar"], [data-vex-area="studio-sidebar"])[data-rail]',
        ) !== null,
      marks,
      rules,
    };
  }, zone);
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)));
      }),
  );
}

function check(reading: Reading, zoom: number, label: string): void {
  const cellFloor = Math.max(RAIL, TRAFFIC_LIGHTS_END / zoom + TRAFFIC_LIGHTS_CELL_MARGIN);
  expect(reading.cell, `${label}: the head row has a leftmost cell`).not.toBeNull();
  expect(reading.cellWidth, `${label}: the leftmost head cell clears the lights`).toBeGreaterThanOrEqual(
    cellFloor - 0.5,
  );
  if (zoom === 1 && reading.rail) {
    expect(reading.cellWidth, `${label}: over the rail the head cell is the rail's 76`).toBeCloseTo(RAIL, 0);
  }
  expect(reading.marks, `${label}: nothing drawn under the lights`).toEqual([]);
  expect(reading.rules, `${label}: no rule through the lights`).toEqual([]);
}

test.describe.configure({ mode: "parallel" });

for (const state of STATES) {
  for (const zoom of ZOOMS) {
    test(`${state} at zoom ${String(zoom)}`, async ({ page }) => {
      const zone = zoneAt(zoom);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.setViewportSize({ width: 1440, height: 800 });
      await openHarness(page, `/?state=${state}&os=mac&zoom=${String(zoom)}`, 30_000);
      await page.evaluate(async () => document.fonts.ready);

      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        await settle(page);
        check(await read(page, zone), zoom, `${state} ${String(width)} as the state opens`);
      }

      // The user's fold, from 1280 up (under it the rail is forced anyway).
      await page.setViewportSize({ width: 1440, height: 800 });
      await settle(page);
      const collapse = page.getByRole("button", { name: /Collapse/ }).first();
      await expect(collapse, `${state}: the sidebar key folds the column`).toBeVisible();
      await collapse.click();
      for (const width of WIDTHS.filter((w) => w >= FOLDABLE_FROM)) {
        await page.setViewportSize({ width, height: 800 });
        await settle(page);
        const reading = await read(page, zone);
        expect(reading.rail, `${state} ${String(width)}: folded to the rail`).toBe(true);
        check(reading, zoom, `${state} ${String(width)} folded`);
      }
      expect(errors).toEqual([]);
    });
  }
}
