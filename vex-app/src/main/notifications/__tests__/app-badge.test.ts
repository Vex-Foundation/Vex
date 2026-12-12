/**
 * The Needs you count on the app icon: the Dock badge on macOS (and Linux's
 * launcher), the taskbar overlay on Windows. It follows the count, clears at
 * 0 and is given again to a recreated window. Fakes stand in for `app` and
 * the window: no OS call.
 */

import { describe, expect, it, vi } from "vitest";
import {
  badgeDescription,
  badgeLabel,
  createAppBadge,
  drawBadgeBitmap,
  type OverlayImage,
  type OverlayWindow,
} from "../app-badge.js";

function fakeWindow(): OverlayWindow & { readonly calls: { overlay: OverlayImage | null; description: string }[] } {
  const calls: { overlay: OverlayImage | null; description: string }[] = [];
  return {
    calls,
    setOverlayIcon: (overlay, description) => {
      calls.push({ overlay, description });
    },
    isDestroyed: () => false,
  };
}

describe("the app icon count", () => {
  it("macOS: the Dock badge follows the count and clears at 0, without repeating", () => {
    const setBadgeCount = vi.fn(() => true);
    const badge = createAppBadge({ platform: "darwin", setBadgeCount, getWindow: () => null, makeOverlay: () => ({}) });
    badge.set(2);
    badge.set(2);
    badge.set(3);
    badge.set(0);
    expect(setBadgeCount.mock.calls).toEqual([[2], [3], [0]]);
  });

  it("Linux uses the same launcher badge", () => {
    const setBadgeCount = vi.fn(() => true);
    createAppBadge({ platform: "linux", setBadgeCount, getWindow: () => null, makeOverlay: () => ({}) }).set(1);
    expect(setBadgeCount).toHaveBeenCalledWith(1);
  });

  it("Windows: an overlay with the count in words, cleared with null at 0", () => {
    const window = fakeWindow();
    const made: string[] = [];
    const setBadgeCount = vi.fn(() => true);
    const badge = createAppBadge({
      platform: "win32",
      setBadgeCount,
      getWindow: () => window,
      makeOverlay: (_bitmap, size) => {
        made.push(`${String(size.width)}x${String(size.height)}@${String(size.scaleFactor)}`);
        return { drawn: true };
      },
    });
    badge.set(1);
    badge.set(1);
    badge.set(12);
    badge.set(0);
    expect(setBadgeCount).not.toHaveBeenCalled();
    expect(window.calls.map((call) => [call.overlay === null, call.description])).toEqual([
      [false, "1 thing needs you"],
      [false, "12 things need you"],
      [true, ""],
    ]);
    expect(made).toEqual(["32x32@2", "32x32@2"]);
  });

  it("Windows: a recreated window is given the overlay again", () => {
    let window = fakeWindow();
    const badge = createAppBadge({ platform: "win32", setBadgeCount: () => true, getWindow: () => window, makeOverlay: () => ({}) });
    badge.set(2);
    const first = window;
    window = fakeWindow();
    badge.set(2);
    expect(first.calls).toHaveLength(1);
    expect(window.calls).toHaveLength(1);
  });

  it("labels past nine as 9+, and draws white on blue", () => {
    expect(badgeLabel(3)).toBe("3");
    expect(badgeLabel(10)).toBe("9+");
    expect(badgeDescription(4)).toBe("4 things need you");
    const bitmap = drawBadgeBitmap("9+");
    expect(bitmap.length).toBe(32 * 32 * 4);
    // A corner is H3's blue (BGRA), and the label lights some pixels white.
    expect([...bitmap.subarray(0, 4)]).toEqual([0xff, 0x00, 0x00, 0xff]);
    let white = 0;
    for (let i = 0; i < bitmap.length; i += 4) if (bitmap[i + 1] === 0xff) white += 1;
    expect(white).toBeGreaterThan(20);
  });
});
