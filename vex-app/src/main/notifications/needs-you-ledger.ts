/**
 * What the "Vex needs you" notifier has already told the user about, kept
 * across restarts in `${userData}/needs-you-notified.json`, so an item that
 * survives a restart never notifies twice.
 *
 * It holds Needs you KEYS only (`approval:{id}`, `mission:{sessionId}`, ...):
 * opaque local ids, never a title, an amount or an address. The notifier
 * drops every key that stopped waiting on each complete read, so the file
 * holds at most what waits right now.
 *
 * The write is atomic (a unique tmp file, then a rename), like the
 * preferences store. A missing, unreadable or malformed file reads as empty:
 * the worst case is one more notification, never a lost one.
 */

import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";

/** The keys a notification (or the in-app UI) already covered, and the approvals already warned about. */
export interface NeedsYouLedgerState {
  readonly notified: readonly string[];
  readonly warned: readonly string[];
}

export interface NeedsYouLedgerStore {
  readonly load: () => Promise<NeedsYouLedgerState>;
  readonly save: (state: NeedsYouLedgerState) => Promise<void>;
}

export const EMPTY_NEEDS_YOU_LEDGER: NeedsYouLedgerState = { notified: [], warned: [] };

/** A bound well past the Needs you reads' own limits (100 approvals, 200 questions, the sessions list). */
const MAX_KEYS = 2_000;

const keySchema = z.string().min(1).max(300);
const ledgerSchema = z
  .object({
    version: z.literal(1),
    notified: z.array(keySchema).max(MAX_KEYS),
    warned: z.array(keySchema).max(MAX_KEYS),
  })
  .strict();

export const NEEDS_YOU_LEDGER_FILE = "needs-you-notified.json";

/** The ledger as a file; `dir` is read on each call (`app.getPath("userData")` in main). */
export function fileNeedsYouLedger(dir: () => string): NeedsYouLedgerStore {
  let counter = 0;
  const filePath = (): string => path.join(dir(), NEEDS_YOU_LEDGER_FILE);
  return {
    load: async () => {
      let raw: string;
      try {
        raw = await fs.readFile(filePath(), "utf8");
      } catch {
        return EMPTY_NEEDS_YOU_LEDGER;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        return EMPTY_NEEDS_YOU_LEDGER;
      }
      const result = ledgerSchema.safeParse(parsed);
      return result.success ? { notified: result.data.notified, warned: result.data.warned } : EMPTY_NEEDS_YOU_LEDGER;
    },
    save: async (state) => {
      const target = filePath();
      await fs.mkdir(path.dirname(target), { recursive: true });
      counter += 1;
      const tmp = `${target}.${String(process.pid)}.${String(counter)}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      const body = {
        version: 1,
        notified: state.notified.slice(-MAX_KEYS),
        warned: state.warned.slice(-MAX_KEYS),
      };
      try {
        await fs.writeFile(tmp, JSON.stringify(body), { mode: 0o600, encoding: "utf8" });
        await fs.rename(tmp, target);
      } catch (cause) {
        await fs.unlink(tmp).catch(() => undefined);
        throw cause;
      }
    },
  };
}
