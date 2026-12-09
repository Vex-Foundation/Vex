/**
 * Whether the window is short: under 820 high, where the chats column's ten
 * nav rows leave the chat list too little room (docs/design/H3-DESKTOP.md
 * section 4.6, the fold).
 *
 * Read through `matchMedia`, so it follows a resize as it happens. jsdom and
 * any host without `matchMedia` read as tall: the nav then stands whole, as
 * it always did.
 */

import { useEffect, useState } from "react";

/** The window height the fold starts under. */
export const SHORT_WINDOW_HEIGHT = 820;
export const SHORT_WINDOW_QUERY = `(max-height: ${String(SHORT_WINDOW_HEIGHT - 1)}px)`;

function readShort(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(SHORT_WINDOW_QUERY).matches;
}

export function useShortWindow(): boolean {
  const [short, setShort] = useState(readShort);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(SHORT_WINDOW_QUERY);
    const update = (): void => setShort(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return short;
}
