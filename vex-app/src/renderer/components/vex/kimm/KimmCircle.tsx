/**
 * HER CIRCLE (VEX Cloud's `kimm-face.tsx` and SYSTEM.md part 3; Phase B, B2):
 * Kimm's face in a ring, on the field of letters, as the header's VEX cell
 * draws it and as any later circle will (46 here, 60 for a greeting).
 *
 *   span.vex-kimm-circle[data-vex-area="kimm-circle"]
 *     svg.vex-kimm-circle__rings        the 2px ring, and the still light arc
 *                                       while she works (G1: on the ink 2
 *                                       ring, never Cloud's blue)
 *     span.vex-kimm-circle__seat        the circle inside the ring and its
 *                                       3px gap, the field of letters as its
 *                                       ground
 *       span.vex-kimm-circle__chip      her chip at about 70% of the circle,
 *                                       on its foot, its top and side edges
 *                                       faded into the field (kimm.css)
 *       canvas.vex-kimm-circle__mirror  her live frame (Phase B, B4), drawn
 *                                       from the one model while it is live
 *                                       and seen, framed hair to chin; it
 *                                       fades in over her chip in 900ms
 *                                       (`--vex-duration-kimm-in`, opacity)
 *
 * HER LIVE FRAME (B4; Cloud's D26, D39, D48): `live` lets the circle mirror
 * her model (`useKimmMirror`, gated by `kimmMirrorView`). Her chip stands
 * until she is live there, and for good where she cannot load (a refused
 * gate, a lost GPU, reduced motion, Save-Data) or cannot be seen.
 *
 * THE SHAPE LAW. Desktop draws radius 0 on every element (base.css), so the
 * ring is SVG geometry, as the avatar circle is, and the seat is clipped to
 * a circle (`clip-path`), never rounded.
 *
 * DISPLAY ONLY. The circle owns no press, no name and no word: the key that
 * mounts it is the control and says her state in words (`VexHeadCell`), so
 * the circle is `aria-hidden` and her chip's `alt` is empty. It sits below
 * the features it serves: the key passes her mood (`useKimmShellMood`) and
 * whether a decision waits, and the art comes from the nearest
 * `KimmArtProvider`. No motion here: a change of mood is a change of picture.
 * A chip whose file is missing draws no face at all, never a placeholder: the
 * field stands alone.
 */

import { useRef, type CSSProperties, type JSX } from "react";
import { cn } from "../../../lib/utils.js";
import { isKimmArtReady, type KimmMood } from "./kimm-assets.js";
import { useKimmArt } from "./kimm-art-context.js";
import { useKimmMirror } from "./use-kimm-live.js";

/** Her circle in the header (Cloud's `--vx-face`). */
export const KIMM_FACE_PX = 46;

/** The ring's stroke and the gap inside it (SYSTEM.md part 3: a 2px ring, a 3px gap). */
export const KIMM_RING_PX = 2;
export const KIMM_RING_GAP_PX = 3;

/** Her chip's share of the seat (SYSTEM.md part 3: "her head at about 70% of the circle"). */
export const KIMM_CHIP_SHARE = 0.7;

/** The light arc while she works: 60 degrees, starting 20 degrees past the top (Cloud's header.css). */
export const KIMM_ARC_DEGREES = 60;
export const KIMM_ARC_FROM_DEGREES = 20;

/** What the ring says: at rest, at work (her think mood), or a decision waits. */
export type KimmCircleRing = "rest" | "think" | "needs";

/** The ring for a mood: a waiting decision outranks her working ring. Pure. */
export function kimmCircleRingOf(mood: KimmMood, needs: boolean): KimmCircleRing {
  if (needs) return "needs";
  return mood === "think" ? "think" : "rest";
}

export interface KimmCircleProps {
  /** Her mood: `kimmMoodOf` of Vex's presence state, read by the key. */
  readonly mood: KimmMood;
  /** A decision waits somewhere: the ring turns ink. */
  readonly needs?: boolean;
  /** The circle may mirror her live figure (B4); her chip alone by default. */
  readonly live?: boolean;
  /** The circle's edge in CSS px; the header's 46 by default. */
  readonly size?: number;
  readonly className?: string;
}

/** The ring's circle and the arc's dash, on a `size` box. */
function ringGeometry(size: number): { readonly c: number; readonly r: number; readonly arc: number; readonly round: number } {
  const c = size / 2;
  const r = c - KIMM_RING_PX / 2;
  const round = 2 * Math.PI * r;
  return { c, r, round, arc: (round * KIMM_ARC_DEGREES) / 360 };
}

export function KimmCircle({ mood, needs = false, live = false, size = KIMM_FACE_PX, className }: KimmCircleProps): JSX.Element {
  const art = useKimmArt();
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const view = useKimmMirror(canvasRef, rootRef, { mood, enabled: live });
  const portrait = art.portraits[mood];
  const field = art.field.still;
  const ring = kimmCircleRingOf(mood, needs);
  const { c, r, round, arc } = ringGeometry(size);
  const seat = size - 2 * (KIMM_RING_PX + KIMM_RING_GAP_PX);
  const chip = seat * KIMM_CHIP_SHARE;
  // Sizes and the field reach the element as CSSOM properties (React's
  // `style`), which the strict CSP allows (MOTION-POLICY.md, "CSP precise
  // semantics"); a missing field sets nothing and the seat keeps its ground.
  const style: CSSProperties & Partial<Record<"--vex-kimm-face" | "--vex-kimm-circle-field", string>> = {
    "--vex-kimm-face": `${String(size)}px`,
    ...(isKimmArtReady(field) ? { "--vex-kimm-circle-field": `url("${field.src}")` } : {}),
  };
  let face: JSX.Element | null = null;
  if (isKimmArtReady(portrait)) {
    // The cell fills the chip's box, as `KimmPortraitKey` scales it.
    const [left, top, right, bottom] = portrait.cell;
    const scaleX = chip / (right - left);
    const scaleY = chip / (bottom - top);
    face = (
      <span className="vex-kimm-circle__chip">
        <img
          src={portrait.sheet.src}
          alt=""
          draggable={false}
          decoding="async"
          className="vex-kimm-circle__sheet"
          style={{
            width: portrait.sheet.width * scaleX,
            height: portrait.sheet.height * scaleY,
            left: -left * scaleX,
            top: -top * scaleY,
          }}
        />
      </span>
    );
  }
  return (
    <span
      ref={rootRef}
      aria-hidden="true"
      data-vex-area="kimm-circle"
      data-kimm-live={view}
      data-kimm-mood={mood}
      data-kimm-ring={ring}
      data-kimm-art={isKimmArtReady(portrait) ? "ready" : "missing"}
      className={cn("vex-kimm-circle", className)}
      style={style}
    >
      <svg
        className="vex-kimm-circle__rings"
        width={size}
        height={size}
        viewBox={`0 0 ${String(size)} ${String(size)}`}
        focusable="false"
      >
        <circle className="vex-kimm-circle__ring" cx={c} cy={c} r={r} strokeWidth={KIMM_RING_PX} fill="none" />
        {ring === "think" ? (
          <circle
            className="vex-kimm-circle__arc"
            cx={c}
            cy={c}
            r={r}
            strokeWidth={KIMM_RING_PX}
            fill="none"
            strokeDasharray={`${arc.toFixed(3)} ${round.toFixed(3)}`}
            transform={`rotate(${String(KIMM_ARC_FROM_DEGREES - 90)} ${String(c)} ${String(c)})`}
          />
        ) : null}
      </svg>
      <span className="vex-kimm-circle__seat">
        {face}
        {live ? <canvas ref={canvasRef} className="vex-kimm-circle__mirror" /> : null}
      </span>
    </span>
  );
}
