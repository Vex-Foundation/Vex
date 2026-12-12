/**
 * THE NEEDS YOU COUNT ON THE APP ICON.
 *
 * Per platform, by what Electron offers:
 *
 *   - macOS: the Dock badge, `app.setBadgeCount(n)`; 0 clears it. macOS shows
 *     it only while Vex may show notifications (System Settings >
 *     Notifications > Vex > Badge app icon).
 *   - Linux: the same call, which works where the launcher supports it
 *     (Unity's launcher API); elsewhere it does nothing.
 *   - Windows: `setBadgeCount` is not available, so the main window's taskbar
 *     button carries an OVERLAY icon: a blue square (H3's one blue, radius 0)
 *     with the count in white, "9+" past nine, and the count in words for
 *     screen readers. `null` clears it. The overlay belongs to a window, so
 *     a recreated window is given it again on the next set.
 *
 * The overlay is drawn here pixel by pixel into a 32 x 32 bitmap at scale 2
 * (16 x 16 on screen), so no image file ships and no canvas is needed.
 */

/** The part of a window the overlay needs; a real `BrowserWindow` satisfies it. */
export interface OverlayWindow {
  setOverlayIcon(overlay: OverlayImage | null, description: string): void;
  isDestroyed(): boolean;
}

/** Opaque to this module: whatever `makeOverlay` returns, handed to `setOverlayIcon`. */
export type OverlayImage = object;

export interface AppBadgeDeps {
  readonly platform: NodeJS.Platform;
  /** `app.setBadgeCount`. */
  readonly setBadgeCount: (count: number) => boolean;
  readonly getWindow: () => OverlayWindow | null;
  /** `nativeImage.createFromBitmap` over the drawn pixels. */
  readonly makeOverlay: (bitmap: Buffer, size: { width: number; height: number; scaleFactor: number }) => OverlayImage;
}

export interface AppBadge {
  /** Show `count` (0 clears). Repeating the same count on the same window does nothing. */
  readonly set: (count: number) => void;
}

/** The overlay's words for screen readers: generic, the count alone. */
export function badgeDescription(count: number): string {
  return count === 1 ? "1 thing needs you" : `${String(count)} things need you`;
}

/** The overlay's label: the count, or "9+" past nine. */
export function badgeLabel(count: number): string {
  return count > 9 ? "9+" : String(count);
}

// 3 x 5 glyphs, one string per row, "#" a lit cell.
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  "0": ["###", "#.#", "#.#", "#.#", "###"],
  "1": [".#.", "##.", ".#.", ".#.", "###"],
  "2": ["###", "..#", "###", "#..", "###"],
  "3": ["###", "..#", "###", "..#", "###"],
  "4": ["#.#", "#.#", "###", "..#", "..#"],
  "5": ["###", "#..", "###", "..#", "###"],
  "6": ["###", "#..", "###", "#.#", "###"],
  "7": ["###", "..#", ".#.", ".#.", ".#."],
  "8": ["###", "#.#", "###", "#.#", "###"],
  "9": ["###", "#.#", "###", "..#", "###"],
  "+": ["...", ".#.", "###", ".#.", "..."],
};

const SIDE = 32;
/** H3's blue, #0000FF, as BGRA. */
const BLUE = [0xff, 0x00, 0x00, 0xff] as const;
const WHITE = [0xff, 0xff, 0xff, 0xff] as const;

/** The overlay's pixels: BGRA, 32 x 32, the label centred in white on blue. */
export function drawBadgeBitmap(label: string): Buffer {
  const bitmap = Buffer.alloc(SIDE * SIDE * 4);
  const paint = (x: number, y: number, colour: readonly number[]): void => {
    if (x < 0 || y < 0 || x >= SIDE || y >= SIDE) return;
    const at = (y * SIDE + x) * 4;
    for (let i = 0; i < 4; i += 1) bitmap[at + i] = colour[i] ?? 0;
  };
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) paint(x, y, BLUE);
  const chars = [...label];
  // One glyph at 4 px a cell; two at 3, so "9+" still fits inside.
  const scale = chars.length > 1 ? 3 : 4;
  const gap = scale;
  const width = chars.length * 3 * scale + (chars.length - 1) * gap;
  const left = Math.floor((SIDE - width) / 2);
  const top = Math.floor((SIDE - 5 * scale) / 2);
  chars.forEach((char, index) => {
    const rows = GLYPHS[char] ?? [];
    const x0 = left + index * (3 * scale + gap);
    rows.forEach((row, gy) => {
      [...row].forEach((cell, gx) => {
        if (cell !== "#") return;
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) paint(x0 + gx * scale + dx, top + gy * scale + dy, WHITE);
        }
      });
    });
  });
  return bitmap;
}

export function createAppBadge(deps: AppBadgeDeps): AppBadge {
  let shownCount: number | null = null;
  let shownOn: OverlayWindow | null = null;
  return {
    set: (raw) => {
      const count = Math.max(0, Math.floor(raw));
      if (deps.platform !== "win32") {
        if (count === shownCount) return;
        deps.setBadgeCount(count);
        shownCount = count;
        return;
      }
      const window = deps.getWindow();
      if (window === null || window.isDestroyed()) {
        shownOn = null;
        return;
      }
      if (count === shownCount && window === shownOn) return;
      const overlay =
        count === 0
          ? null
          : deps.makeOverlay(drawBadgeBitmap(badgeLabel(count)), { width: SIDE, height: SIDE, scaleFactor: 2 });
      window.setOverlayIcon(overlay, count === 0 ? "" : badgeDescription(count));
      shownCount = count;
      shownOn = window;
    },
  };
}
