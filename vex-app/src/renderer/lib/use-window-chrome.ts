/**
 * Window chrome hook: stamps `data-os` / `data-chrome` on <html> for the CSS
 * in styles/global-css/window-chrome.css and, on Windows and Linux, paints
 * the native overlay in the room's colours (vex.system.setTitleBarOverlay).
 * The app is dark only, so the room never changes after the first call; the
 * call still runs once at mount so a window the main process opened before
 * the renderer loaded is painted by the renderer's own word. Mounted once at
 * the app root.
 *
 * It also writes the page's zoom factor to `--vex-page-zoom` on <html>. The macOS
 * traffic lights stand at window points 20 to 72 whatever the zoom; the head
 * row is laid out in CSS pixels, so zoomed out the lights reach further into
 * it and window-chrome.css divides their edge by the factor to clear them.
 * Main's `zoom-changed` only fires for a pinch or a wheel, never for the View
 * menu's Zoom In and Out or Cmd 0, so the renderer reads the factor itself:
 * every zoom change resizes the page's CSS viewport, which fires `resize`.
 */

import { useEffect } from "react";
import { useUiStore } from "../stores/uiStore.js";
import "../styles/global-css/window-chrome.css";

export type WindowOs = "mac" | "win" | "linux";
export type WindowChrome = "mac" | "overlay" | "native";

/** Sync platform read; UA is enough, the overlay call is a no-op on mac. */
export function detectOs(nav: Pick<Navigator, "userAgent"> = navigator): WindowOs {
  const ua = nav.userAgent;
  if (/Mac/i.test(ua)) return "mac";
  if (/Win/i.test(ua)) return "win";
  return "linux";
}

/** Overlay when Window Controls Overlay is live, native frame otherwise. */
export function detectChrome(
  os: WindowOs,
  wco: { readonly visible: boolean } | undefined,
): WindowChrome {
  if (os === "mac") return "mac";
  return wco?.visible === true ? "overlay" : "native";
}

export function applyWindowChrome(root: HTMLElement, os: WindowOs, chrome: WindowChrome): void {
  root.dataset["os"] = os;
  root.dataset["chrome"] = chrome;
}

/**
 * Write a zoom factor to `--vex-page-zoom`. Anything but a finite positive number
 * (no bridge, a harness, a test) leaves the stylesheet's 1.
 */
export function applyZoomFactor(root: HTMLElement, factor: number | undefined): void {
  if (factor === undefined || !Number.isFinite(factor) || factor <= 0) {
    root.style.removeProperty("--vex-page-zoom");
    return;
  }
  root.style.setProperty("--vex-page-zoom", String(factor));
}

type WcoNavigator = Navigator & {
  windowControlsOverlay?: EventTarget & { visible: boolean };
};

export function useWindowChrome(): void {
  const theme = useUiStore((s) => s.theme);

  useEffect(() => {
    const os = detectOs();
    const wco = (navigator as WcoNavigator).windowControlsOverlay;
    const sync = (): void =>
      applyWindowChrome(document.documentElement, os, detectChrome(os, wco));
    sync();
    wco?.addEventListener("geometrychange", sync);
    return () => wco?.removeEventListener("geometrychange", sync);
  }, []);

  useEffect(() => {
    const read = window.vex?.system?.zoomFactor;
    if (read === undefined) return;
    const sync = (): void => applyZoomFactor(document.documentElement, read());
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, []);

  useEffect(() => {
    if (detectOs() === "mac") return;
    void window.vex?.system?.setTitleBarOverlay?.({ theme })?.catch(() => undefined);
  }, [theme]);
}
