/**
 * The words of "Vex needs you": the owner's table, exactly, and no em dash.
 * The functions take kinds, places and counts only, so no title or amount
 * can be passed in (the notifier test renders hostile fixtures end to end).
 */

import { describe, expect, it } from "vitest";
import type { NeedsYouKind, NeedsYouPlace } from "@shared/needs-you-entries.js";
import {
  NEEDS_YOU_NOTICE_TITLE,
  needsYouArrivalBody,
  needsYouCountBody,
  needsYouExpiryBody,
  needsYouItemBody,
} from "../needs-you-copy.js";

/** Built from its code point so this file holds no dash itself. */
const EM_DASH = String.fromCodePoint(0x2014);
const EN_DASH = String.fromCodePoint(0x2013);

const KINDS: readonly NeedsYouKind[] = ["approval", "recover", "contract", "form", "withdrawal", "question"];
const PLACES: readonly NeedsYouPlace[] = ["mission", "chat", "elsewhere"];

describe("Vex needs you words", () => {
  it("titles every notification the same", () => {
    expect(NEEDS_YOU_NOTICE_TITLE).toBe("Vex needs you");
  });

  it("words each kind as the owner's table does", () => {
    expect(needsYouItemBody({ kind: "approval", place: "mission" })).toBe("1 approval waiting in a mission");
    expect(needsYouItemBody({ kind: "approval", place: "chat" })).toBe("1 approval waiting in a chat");
    expect(needsYouItemBody({ kind: "approval", place: "elsewhere" })).toBe("1 approval waiting");
    expect(needsYouItemBody({ kind: "question", place: "chat" })).toBe("Vex has a question for you");
    for (const kind of ["recover", "contract", "form"] as const) {
      expect(needsYouItemBody({ kind, place: "mission" })).toBe("A mission stopped and needs you");
    }
    expect(needsYouItemBody({ kind: "withdrawal", place: "elsewhere" })).toBe(
      "A withdrawal you did not start needs a check",
    );
  });

  it("counts several, never fewer than arrived", () => {
    expect(needsYouCountBody(3)).toBe("3 things are waiting");
    const two = [
      { kind: "approval", place: "chat" },
      { kind: "question", place: "chat" },
    ] as const;
    expect(needsYouArrivalBody(two, 5)).toBe("5 things are waiting");
    expect(needsYouArrivalBody(two, 0)).toBe("2 things are waiting");
    expect(needsYouArrivalBody([{ kind: "question", place: "mission" }], 4)).toBe("Vex has a question for you");
  });

  it("warns of an expiry in whole minutes", () => {
    expect(needsYouExpiryBody(1, 10)).toBe("An approval expires in 10 minutes");
    expect(needsYouExpiryBody(1, 1)).toBe("An approval expires in 1 minute");
    expect(needsYouExpiryBody(1, 0.2)).toBe("An approval expires in 1 minute");
    expect(needsYouExpiryBody(2, 8)).toBe("2 approvals expire within 8 minutes");
  });

  it("has no em dash in any line it can say", () => {
    const lines = [NEEDS_YOU_NOTICE_TITLE, needsYouCountBody(3), needsYouExpiryBody(1, 10), needsYouExpiryBody(3, 2)];
    for (const kind of KINDS) for (const place of PLACES) lines.push(needsYouItemBody({ kind, place }));
    for (const line of lines) {
      expect(line).not.toContain(EM_DASH);
      expect(line).not.toContain(EN_DASH);
    }
  });
});
