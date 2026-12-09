/**
 * THE TRANSCRIPT'S VIEW INSET: how far below its scrollport's top the
 * conversation's view starts, in px. 0 everywhere but the Lighter desk, where
 * Kimm's open section lies over the top of the desk chat
 * (docs/design/H3-DESKTOP.md sections 3.6 and 4.9): there the desk passes her
 * overhang, and the scroll model (`useTranscriptScroll.ts`) measures the top
 * of the view from her foot. Opening or closing her section moves nothing on
 * screen; it only changes where a send, a landing on the head, or a jump puts
 * a row.
 */

import { createContext } from "react";

export const TranscriptViewInsetContext = createContext(0);
