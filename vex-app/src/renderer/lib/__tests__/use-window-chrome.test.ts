import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyWindowChrome,
  applyZoomFactor,
  detectChrome,
  detectOs,
  useWindowChrome,
} from "../use-window-chrome.js";

describe("window chrome detection", () => {
  it("maps user agents to an OS", () => {
    expect(detectOs({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)" })).toBe("mac");
    expect(detectOs({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64)" })).toBe("win");
    expect(detectOs({ userAgent: "Mozilla/5.0 (X11; Linux x86_64)" })).toBe("linux");
  });

  it("falls back to the native frame when the overlay is not visible off macOS", () => {
    expect(detectChrome("mac", undefined)).toBe("mac");
    expect(detectChrome("win", { visible: true })).toBe("overlay");
    expect(detectChrome("linux", { visible: false })).toBe("native");
    expect(detectChrome("linux", undefined)).toBe("native");
  });

  it("stamps data-os and data-chrome on the root", () => {
    const root = document.createElement("html");
    applyWindowChrome(root, "linux", "overlay");
    expect(root.dataset["os"]).toBe("linux");
    expect(root.dataset["chrome"]).toBe("overlay");
  });
});

describe("the page's zoom on the head row", () => {
  afterEach(() => {
    Reflect.deleteProperty(window, "vex");
    document.documentElement.style.removeProperty("--vex-page-zoom");
  });

  it("writes a finite positive factor to --vex-page-zoom and leaves the stylesheet's 1 otherwise", () => {
    const root = document.createElement("html");
    applyZoomFactor(root, 0.8333);
    expect(root.style.getPropertyValue("--vex-page-zoom")).toBe("0.8333");
    for (const factor of [undefined, 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      applyZoomFactor(root, 0.8333);
      applyZoomFactor(root, factor);
      expect(root.style.getPropertyValue("--vex-page-zoom")).toBe("");
    }
  });

  // View > Zoom Out and Cmd 0 never reach main's `zoom-changed`; they resize
  // the page's CSS viewport, so the hook reads the factor again on resize.
  it("reads the factor from the bridge at mount and again on every resize", () => {
    let factor = 1;
    const zoomFactor = vi.fn(() => factor);
    Object.defineProperty(window, "vex", {
      configurable: true,
      value: { system: { zoomFactor } },
    });
    const { unmount } = renderHook(() => useWindowChrome());
    expect(document.documentElement.style.getPropertyValue("--vex-page-zoom")).toBe("1");
    factor = 0.8;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(document.documentElement.style.getPropertyValue("--vex-page-zoom")).toBe("0.8");
    unmount();
    factor = 0.5;
    window.dispatchEvent(new Event("resize"));
    expect(document.documentElement.style.getPropertyValue("--vex-page-zoom")).toBe("0.8");
  });

  it("leaves --vex-page-zoom alone without a bridge", () => {
    renderHook(() => useWindowChrome());
    expect(document.documentElement.style.getPropertyValue("--vex-page-zoom")).toBe("");
  });
});
