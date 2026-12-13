/**
 * THE WORDS OF THE "VEX NEEDS YOU" NOTIFICATION, in one place.
 *
 * A system notification shows on the lock screen and in a screen share, so
 * the words are generic by construction: every function here takes kinds,
 * places and counts, never an entry's title, a session's title, an amount, a
 * token or an address. Nothing the user or the model wrote can reach them.
 * The tests render the whole notifier over hostile fixtures ("Swap 5 ETH to
 * 0xabc" as every title) and assert none of it comes out.
 *
 * Owner's table (2026-12-13):
 *
 *   title                   "Vex needs you"
 *   an approval             "1 approval waiting in a mission" / "in a chat"
 *   a question              "Vex has a question for you"
 *   a mission paused        "A mission stopped and needs you"
 *   several at once         "3 things are waiting"
 *   an approval near expiry "An approval expires in 10 minutes"
 */

import type { NeedsYouKind, NeedsYouPlace } from "@shared/needs-you-entries.js";

export const NEEDS_YOU_NOTICE_TITLE = "Vex needs you";

/** What the words may know about one waiting item: its kind and where it was raised. */
export interface NeedsYouNoticeSubject {
  readonly kind: NeedsYouKind;
  readonly place: NeedsYouPlace;
}

function approvalBody(place: NeedsYouPlace): string {
  switch (place) {
    case "mission":
      return "1 approval waiting in a mission";
    case "chat":
      return "1 approval waiting in a chat";
    case "elsewhere":
      return "1 approval waiting";
  }
}

/** The body for one item, by its kind. */
export function needsYouItemBody(subject: NeedsYouNoticeSubject): string {
  switch (subject.kind) {
    case "approval":
      return approvalBody(subject.place);
    case "question":
      return "Vex has a question for you";
    case "recover":
    case "contract":
    case "form":
      return "A mission stopped and needs you";
    case "withdrawal":
      return "A withdrawal you did not start needs a check";
  }
}

/** "3 things are waiting". */
export function needsYouCountBody(count: number): string {
  return `${String(count)} things are waiting`;
}

/**
 * The body for what arrived together: one item by its kind, several as a
 * count. The count is everything waiting (`waiting`), the number the app
 * icon shows, and never less than what arrived.
 */
export function needsYouArrivalBody(arrived: readonly NeedsYouNoticeSubject[], waiting: number): string {
  const [only] = arrived;
  if (arrived.length === 1 && only !== undefined) return needsYouItemBody(only);
  return needsYouCountBody(Math.max(arrived.length, waiting));
}

function minutesWord(minutes: number): string {
  return minutes === 1 ? "1 minute" : `${String(minutes)} minutes`;
}

/**
 * The expiry warning: "An approval expires in 10 minutes", or, for several
 * at once, "2 approvals expire within 10 minutes". `minutes` is whole and at
 * least 1.
 */
export function needsYouExpiryBody(count: number, minutes: number): string {
  const within = Math.max(1, Math.ceil(minutes));
  if (count <= 1) return `An approval expires in ${minutesWord(within)}`;
  return `${String(count)} approvals expire within ${minutesWord(within)}`;
}
