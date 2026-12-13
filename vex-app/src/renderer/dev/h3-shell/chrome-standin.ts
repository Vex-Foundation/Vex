/**
 * THE WINDOW'S OWN CHROME, STOOD IN FOR - what the operating system draws over
 * the Electron window that a browser page does not have: the macOS traffic
 * lights and the Windows caption overlay.
 *
 * DEV SCAFFOLDING, like everything in this directory. The shell reserves room
 * for both (`window-chrome.css`, the header's logo and reserve cells), but in
 * a plain Chromium nothing is drawn there and `--overlay-w` resolves to 0, so a
 * capture could not show whether a cell clears them. The harness paints a
 * stand-in of each over the page at the place the main process puts the real
 * one (`src/main/windows/chrome-options.ts`), and on Windows it sets
 * `--overlay-w` to the overlay's width, as Window Controls Overlay does in
 * the app. The lights' place is the one both processes read
 * (`@shared/window-chrome.ts`); the overlay's height is copied (the renderer
 * never imports the main process) and
 * `src/main/windows/__tests__/main-window-chrome.test.ts` fails the moment
 * the two disagree.
 */

import {
  TRAFFIC_LIGHT_GAP,
  TRAFFIC_LIGHT_POSITION,
  TRAFFIC_LIGHT_SIZE,
} from "@shared/window-chrome.js";

/** The traffic lights' inset, in window points. */
export const STANDIN_TRAFFIC_LIGHTS = TRAFFIC_LIGHT_POSITION;

/** Each light's diameter, and the gap between two (section 4.7). */
export const STANDIN_LIGHT_SIZE = TRAFFIC_LIGHT_SIZE;
export const STANDIN_LIGHT_GAP = TRAFFIC_LIGHT_GAP;

/**
 * A light's box in this page's CSS pixels at a page zoom: the OS draws the
 * lights in window points whatever the zoom, a CSS pixel is a point divided
 * by the zoom factor.
 */
export function standinLightBox(
  index: number,
  zoom: number,
): { readonly left: number; readonly top: number; readonly size: number } {
  return {
    left: (STANDIN_TRAFFIC_LIGHTS.x + index * (STANDIN_LIGHT_SIZE + STANDIN_LIGHT_GAP)) / zoom,
    top: STANDIN_TRAFFIC_LIGHTS.y / zoom,
    size: STANDIN_LIGHT_SIZE / zoom,
  };
}

/**
 * The Windows caption overlay: 138 wide including its gap (the design value
 * `--overlay-w` stands for) and `TITLE_BAR_OVERLAY_HEIGHT` high.
 */
export const STANDIN_CAPTION_OVERLAY = { width: 138, height: 75 } as const;
