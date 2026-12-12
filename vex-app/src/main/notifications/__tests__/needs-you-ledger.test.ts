/**
 * The ledger survives a restart, and a missing or damaged file reads as
 * empty (one more notification at worst, never a lost one).
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EMPTY_NEEDS_YOU_LEDGER, NEEDS_YOU_LEDGER_FILE, fileNeedsYouLedger } from "../needs-you-ledger.js";

let dir = "";

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "vex-needs-you-ledger-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("the Needs you ledger file", () => {
  it("reads back what it saved, keys only", async () => {
    const ledger = fileNeedsYouLedger(() => dir);
    await ledger.save({ notified: ["approval:a", "question:b"], warned: ["approval:a"] });
    const again = fileNeedsYouLedger(() => dir);
    expect(await again.load()).toEqual({ notified: ["approval:a", "question:b"], warned: ["approval:a"] });
    const raw = readFileSync(path.join(dir, NEEDS_YOU_LEDGER_FILE), "utf8");
    expect(JSON.parse(raw)).toEqual({ version: 1, notified: ["approval:a", "question:b"], warned: ["approval:a"] });
  });

  it("reads a missing, unparseable or foreign file as empty", async () => {
    const ledger = fileNeedsYouLedger(() => dir);
    expect(await ledger.load()).toEqual(EMPTY_NEEDS_YOU_LEDGER);
    writeFileSync(path.join(dir, NEEDS_YOU_LEDGER_FILE), "{not json");
    expect(await ledger.load()).toEqual(EMPTY_NEEDS_YOU_LEDGER);
    writeFileSync(path.join(dir, NEEDS_YOU_LEDGER_FILE), JSON.stringify({ version: 1, notified: [1], warned: [] }));
    expect(await ledger.load()).toEqual(EMPTY_NEEDS_YOU_LEDGER);
  });
});
