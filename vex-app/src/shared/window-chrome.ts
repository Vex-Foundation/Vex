/**
 * THE macOS TRAFFIC LIGHTS' PLACE (docs/design/H3-DESKTOP.md section 4.7),
 * in one place for both sides of the process boundary: the main process
 * puts the window's buttons there (`src/main/windows/chrome-options.ts`),
 * and the renderer's H3 harness paints its stand-in there and measures the
 * header's cells against it. The stylesheet cannot import a module, so it
 * carries the zone's right edge as `--vex-lights-end` (window-chrome.css);
 * `main-window-chrome.test.ts` fails the moment the two disagree.
 *
 * Three 12px lights 8 apart from x 20, so they span 20 to 72; y 32 centres
 * them on the 76px head row ((76 - 12) / 2). These are WINDOW POINTS: the OS
 * draws the lights there whatever the page's zoom, while the head row is laid
 * out in CSS pixels, a point divided by the zoom factor. At zoom 1 the two are
 * the same; zoomed out (View > Zoom Out, Cmd -) the lights reach further into
 * the page, so the renderer reads the zoom factor (`vex.system.zoomFactor`)
 * and the stylesheet divides by it (`--vex-page-zoom`).
 */

/** The first light's top-left corner, in window points. */
export const TRAFFIC_LIGHT_POSITION = { x: 20, y: 32 } as const;

/** Each light's diameter. */
export const TRAFFIC_LIGHT_SIZE = 12;

/** The gap between two lights. */
export const TRAFFIC_LIGHT_GAP = 8;

/** The x where the third light ends: nothing in the head row may start before it on a mac. */
export const TRAFFIC_LIGHTS_END = TRAFFIC_LIGHT_POSITION.x + 3 * TRAFFIC_LIGHT_SIZE + 2 * TRAFFIC_LIGHT_GAP;

/**
 * How far past the lights the head row's leftmost cell ends, its rule
 * included: 72 + 4 is the 76 rail's head cell at zoom 1. Written into the
 * stylesheet as `--vex-lights-cell`.
 */
export const TRAFFIC_LIGHTS_CELL_MARGIN = 4;
