/**
 * The Audit log's words: a row's sentence names the thing, what happened and,
 * when it moved, from what to what; the muted line names who acted and the
 * row's tags; a code without a label reads as its words, never a blank.
 */

import { describe, expect, it } from "vitest";
import { AUDIT_LOG_GROUPS } from "@shared/schemas/audit-log.js";
import { AUDIT_LOG_FILTERS, auditActor, auditMeta, auditSentence, words } from "../audit-log-copy.js";

describe("auditSentence", () => {
  it("names the move in parentheses", () => {
    expect(
      auditSentence({ entityType: "exchange_key", action: "verified", fromState: "unverified", toState: "verified" }),
    ).toBe("Exchange key verified (unverified → verified)");
    expect(
      auditSentence({ entityType: "ai_permission", action: "changed", fromState: "restricted", toState: "full" }),
    ).toBe("AI permission changed (Restricted → Full)");
    expect(
      auditSentence({ entityType: "mission", action: "paused", fromState: "running", toState: "paused_user" }),
    ).toBe("Mission paused (running → paused)");
  });

  it("draws no parentheses for an event that moved nothing", () => {
    expect(auditSentence({ entityType: "wallet", action: "created", fromState: null, toState: null })).toBe(
      "Wallet created",
    );
    expect(auditSentence({ entityType: "lighter_trading", action: "disabled", fromState: null, toState: null })).toBe(
      "Lighter trading turned off",
    );
  });

  it("reads an unknown code as its words", () => {
    expect(auditSentence({ entityType: "new_thing", action: "signer_rotated", fromState: null, toState: null })).toBe(
      "new thing signer rotated",
    );
    expect(words("run_without_asking")).toBe("run without asking");
  });
});

describe("auditActor and auditMeta", () => {
  it("names the person You and the agent Vex", () => {
    expect(auditActor({ actorType: "user", actorService: null })).toBe("You");
    expect(auditActor({ actorType: "agent", actorService: null })).toBe("Vex");
  });

  it("names a service by what it does", () => {
    expect(auditActor({ actorType: "service", actorService: "approval_sweep" })).toBe("Approval expiry");
    expect(auditActor({ actorType: "service", actorService: "vex_inference" })).toBe("Vex Inference");
    expect(auditActor({ actorType: "service", actorService: "some_job" })).toBe("some job");
  });

  it("puts the actor first, then the tags in a fixed order, Lighter's networks by name", () => {
    expect(
      auditMeta({
        actorType: "agent",
        actorService: null,
        details: { network: "rhc", venue: "lighter" },
      }),
    ).toBe("Vex · Robinhood Chain · lighter");
    expect(
      auditMeta({
        actorType: "user",
        actorService: null,
        details: { address: "0xabc", chain: "evm", name: "Main" },
      }),
    ).toBe("You · evm · Main · 0xabc");
    expect(
      auditMeta({
        actorType: "user",
        actorService: null,
        details: { address: "0x7a57000000000000000000000000000000000001" },
      }),
    ).toBe("You · 0x7a57…0001");
    expect(auditMeta({ actorType: "user", actorService: null, details: { network: "core" } })).toBe(
      "You · Lighter mainnet",
    );
  });

  it("leaves out a tag it does not know", () => {
    expect(auditMeta({ actorType: "user", actorService: null, details: { other: "x" } })).toBe("You");
  });
});

describe("the Show filter", () => {
  it("offers all activity first, then every group once", () => {
    expect(AUDIT_LOG_FILTERS.map((filter) => filter.value)).toEqual(["all", ...AUDIT_LOG_GROUPS]);
  });
});

describe("the spending limits' rows", () => {
  it("names the entity Spending limits and says each action in words", () => {
    expect(
      auditSentence({
        entityType: "spend_limits",
        action: "changed",
        fromState: "per trade $100, per day $500",
        toState: "per trade $250, per day $500",
      }),
    ).toBe("Spending limits changed (per trade $100, per day $500 → per trade $250, per day $500)");
    expect(auditSentence({ entityType: "spend_limits", action: "accepted", fromState: null, toState: null })).toBe(
      "Spending limits confirmed for Full access",
    );
    expect(auditSentence({ entityType: "spend_limits", action: "paused", fromState: null, toState: null })).toBe(
      "Spending limits paused: Pause all on",
    );
    expect(auditSentence({ entityType: "spend_limits", action: "resumed", fromState: null, toState: null })).toBe(
      "Spending limits resumed: Pause all off",
    );
  });

  it("keeps the shared words for other things", () => {
    expect(
      auditSentence({ entityType: "mission", action: "paused", fromState: "running", toState: "paused_user" }),
    ).toBe("Mission paused (running → paused)");
  });

  it("says how a change was allowed", () => {
    expect(auditMeta({ actorType: "user", actorService: null, details: { reason: "reauth_password" } })).toBe(
      "You · confirmed with the master password",
    );
    expect(auditMeta({ actorType: "user", actorService: null, details: { reason: "reauth_biometric" } })).toBe(
      "You · confirmed with Touch ID or Windows Hello",
    );
    expect(auditMeta({ actorType: "user", actorService: null, details: { reason: "no_reauth" } })).toBe(
      "You · no confirmation needed",
    );
    expect(
      auditMeta({ actorType: "user", actorService: null, details: { value: "per trade $100, per day $500", reason: "no_reauth" } }),
    ).toBe("You · per trade $100, per day $500 · no confirmation needed");
  });
});
