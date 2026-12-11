/**
 * THE PERSON'S AVATAR DISC (docs/design/H3-DESKTOP.md sections 1.4 and 4.18):
 * the account cell's 34 circle and Settings > Profile's 64 one (VEX Cloud's
 * `Avatar`, `.vx-avatar`: 34 in the account cell, 64 on Profile).
 *
 * Drawn as SVG, since every box is square (radius 0, section 2.4): the circle
 * on Cloud's avatar ground (`--vex-alias-avatar`) inside the chosen rule. With
 * no picture it holds the person glyph in ink, desktop's own fallback where
 * Cloud draws its mark. With the member's picture (a `data:` URL, PLAN D47)
 * the picture fills the circle, clipped to it, and the rule is drawn again
 * over its edge, Cloud's ring. A picture that fails to load is remembered
 * and the glyph shows; a different picture tries again (Cloud's `failedSrc`).
 *
 * Decorative: `aria-hidden`, since the name beside it, or the key around it,
 * says whose it is.
 */

import { useId, useState, type JSX } from "react";

export type PersonAvatarSize = 34 | 64;

/** The drawing's own units: a 36 box, the circle 17.5 round. */
const VIEW = 36;

export function PersonAvatar({
  size = 34,
  src = null,
}: {
  readonly size?: PersonAvatarSize;
  /** The member's picture as a `data:` URL, or null for the glyph. */
  readonly src?: string | null;
}): JSX.Element {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const clipId = `vex-avatar-clip-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const image = src !== null && src !== "" && src !== failedSrc ? src : null;
  // The rule is 1px at every size. The 34 cell keeps the drawing H3 was
  // measured on (1 unit of 36); the 64 circle draws the same 1px.
  const rule = size === 34 ? 1 : VIEW / size;
  return (
    <span
      aria-hidden
      data-vex-account-disc=""
      data-size={size}
      data-picture={image !== null ? "" : undefined}
      className="vex-prof__av"
    >
      <svg width={size} height={size} viewBox={`0 0 ${VIEW} ${VIEW}`} focusable="false">
        <circle className="vex-prof__disc" cx="18" cy="18" r="17.5" strokeWidth={rule} />
        {image !== null ? (
          <>
            <clipPath id={clipId}>
              <circle cx="18" cy="18" r="17.5" />
            </clipPath>
            <image
              className="vex-prof__picture"
              href={image}
              x="0"
              y="0"
              width={VIEW}
              height={VIEW}
              preserveAspectRatio="xMidYMid slice"
              clipPath={`url(#${clipId})`}
              onError={() => setFailedSrc(image)}
            />
            <circle className="vex-prof__ring" cx="18" cy="18" r="17.5" strokeWidth={rule} />
          </>
        ) : (
          <g className="vex-prof__glyph">
            <circle cx="18" cy="14.5" r="3.5" />
            <path d="M11 25c0-3.9 3.1-6.2 7-6.2s7 2.3 7 6.2z" />
          </g>
        )}
      </svg>
    </span>
  );
}
