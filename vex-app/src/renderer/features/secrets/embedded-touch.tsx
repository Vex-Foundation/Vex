/**
 * THE SILENT TOUCH ID CELL, shared by the lock screen (`UnlockScreen`) and
 * "Confirm it's you" (`features/spend/SpendReauthDialog`).
 *
 * On a Mac main draws the system's own Touch ID glyph (Apple's embedded
 * LAAuthenticationView) over a fingerprint cell in the password's field, and
 * the sensor listens with no system sheet. These are the renderer's halves:
 * the fingerprint mark the cell holds when it is a key, where the cell is
 * (in the page's CSS pixels; main scales them by the zoom), whether this
 * bridge can do it at all, and the glyph following its cell through a
 * resize, a zoom or a layout change. Each surface names its purpose
 * (`unlock` or `reauth`) so a move or a stop for one never touches the
 * other's glyph. Nothing secret is here or passes through here.
 */

import { useCallback, useEffect, type JSX, type RefObject } from "react";
import type { BiometricEmbeddedPurpose, BiometricEmbeddedRect } from "@shared/schemas/biometric-unlock.js";
import { LineSvg } from "../../components/icons/line/LineSvg.js";

/** The retry key's mark: a fingerprint on the line icons' 16 grid. Decorative. */
export function FingerprintMark(): JSX.Element {
  return (
    <LineSvg size={20}>
      <path d="M3.5 12.5A6.5 6.5 0 0 1 2.5 9V7a5.5 5.5 0 0 1 11 0v1" />
      <path d="M6 14a6 6 0 0 1-1-3.5V7a3 3 0 0 1 6 0v3.5a8 8 0 0 1-.5 3" />
      <path d="M8 7v3.5a6 6 0 0 0 .5 2.5" />
      <path d="M13.5 10.5v.5a8 8 0 0 1-.5 2.5" />
    </LineSvg>
  );
}

/** Where the fingerprint cell is, in the page's CSS pixels; main scales it by the zoom. */
export function embeddedCellRect(cell: Element): BiometricEmbeddedRect | null {
  const box = cell.getBoundingClientRect();
  if (!(box.width > 0 && box.height > 0)) return null;
  return { x: box.left, y: box.top, width: box.width, height: box.height };
}

/** The silent Touch ID, when this bridge has it (macOS builds with the embedded view). */
export function hasSilentTouchBridge(): boolean {
  return typeof window.vex?.biometricUnlock?.unlockEmbedded === "function";
}

/**
 * THE GLYPH FOLLOWS ITS CELL while it listens: a resize or a zoom (both fire
 * `resize`), or the page's own layout moving.
 */
export function useGlyphFollowsCell(
  listening: boolean,
  cellRef: RefObject<HTMLElement | null>,
  purpose: BiometricEmbeddedPurpose,
): () => void {
  const moveGlyph = useCallback((): void => {
    const cell = cellRef.current;
    const rect = cell === null ? null : embeddedCellRect(cell);
    if (rect !== null) void window.vex.biometricUnlock.moveEmbedded({ rect, purpose }).catch(() => undefined);
  }, [cellRef, purpose]);
  useEffect(() => {
    if (!listening) return;
    let frame = 0;
    const schedule = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(moveGlyph);
    };
    window.addEventListener("resize", schedule);
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    observer?.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
    };
  }, [listening, moveGlyph]);
  return moveGlyph;
}
