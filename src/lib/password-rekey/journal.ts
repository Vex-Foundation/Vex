/**
 * The master-password change journal: `.password-rekey-journal.json`, next
 * to the vault and the keystores it lists.
 *
 * It is written (flushed, then renamed into place, then the directory
 * flushed) BEFORE the first original file is replaced, and removed only
 * after the last kept original is gone. While it exists, an unlock first
 * finishes or undoes the change (`recovery.ts`). It holds no secret: the
 * kind and name of each file and the SHA-256 of its sealed bytes before and
 * after, which is enough to tell, file by file, which password sealed what is
 * on disk now. The working names are derived from the name and the change id,
 * never stored, so an edited journal cannot point anywhere else.
 */

import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import {
  readRegularFile,
  replaceFile,
  syncDirectory,
  unlinkIfExists,
  writeNewFileDurable,
} from "./files.js";

export const REKEY_JOURNAL_NAME = ".password-rekey-journal.json";

/** The names a rekey may touch: the vault and the canonical keystore files. */
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const VAULT_NAME = /^secrets\.vault\.json$/;
const KEYSTORE_NAME = new RegExp(
  `^(?:keystore\\.json|solana-keystore\\.json|wallet-evm_${UUID}\\.json|wallet-sol_${UUID}\\.json)$`,
  "i",
);

export function isRekeyableName(kind: "vault" | "keystore", name: string): boolean {
  return kind === "vault" ? VAULT_NAME.test(name) : KEYSTORE_NAME.test(name);
}

const sha = z.string().regex(/^[0-9a-f]{64}$/);

const targetSchema = z
  .object({
    kind: z.enum(["vault", "keystore"]),
    name: z.string().min(1).max(128),
    oldSha256: sha,
    newSha256: sha,
  })
  .strict()
  .refine((target) => isRekeyableName(target.kind, target.name), "non-canonical file name");

export const rekeyJournalSchema = z
  .object({
    version: z.literal(1),
    txId: z.string().regex(/^[0-9a-f]{16}$/),
    /**
     * `committing`: originals are being replaced; either password may still
     * finish (new) or undo (old) the change. `committed`: every file holds
     * the new password; only the kept originals remain to be removed.
     */
    state: z.enum(["committing", "committed"]),
    targets: z.array(targetSchema).min(1).max(64),
  })
  .strict()
  .refine(
    (journal) => journal.targets.filter((target) => target.kind === "vault").length === 1,
    "exactly one vault",
  )
  .refine(
    (journal) => new Set(journal.targets.map((target) => target.name)).size === journal.targets.length,
    "unique names",
  );

export type RekeyJournal = z.infer<typeof rekeyJournalSchema>;
export type RekeyJournalTarget = RekeyJournal["targets"][number];

export type RekeyJournalRead =
  | { readonly kind: "absent" }
  | { readonly kind: "invalid" }
  | { readonly kind: "valid"; readonly journal: RekeyJournal };

export function newRekeyTxId(): string {
  return randomBytes(8).toString("hex");
}

/** Where a target's re-sealed bytes wait before they replace it. */
export function rekeyTempName(name: string, txId: string): string {
  return `.${name}.rekey-${txId}.new`;
}

/** Where a target's original bytes are kept until the change is final. */
export function rekeyKeptName(name: string, txId: string): string {
  return `.${name}.rekey-${txId}.old`;
}

/** A working file of ANY change: `.<name>.rekey-<id>.new` or `.old`. */
export const REKEY_WORKING_FILE = /^\.(.+)\.rekey-([0-9a-f]{16})\.(new|old)$/;

export function readRekeyJournal(dir: string): RekeyJournalRead {
  let raw: Buffer | null;
  try {
    raw = readRegularFile(join(dir, REKEY_JOURNAL_NAME));
  } catch {
    return { kind: "invalid" };
  }
  if (raw === null) return { kind: "absent" };
  try {
    const parsed = rekeyJournalSchema.safeParse(JSON.parse(raw.toString("utf8")));
    return parsed.success ? { kind: "valid", journal: parsed.data } : { kind: "invalid" };
  } catch {
    return { kind: "invalid" };
  }
}

/** Replace the journal whole: a flushed new file renamed over it, then the directory flushed. */
export function writeRekeyJournal(dir: string, journal: RekeyJournal): void {
  const validated = rekeyJournalSchema.parse(journal);
  const staging = join(dir, `${REKEY_JOURNAL_NAME}.${randomBytes(6).toString("hex")}.tmp`);
  writeNewFileDurable(staging, Buffer.from(JSON.stringify(validated, null, 2), "utf8"));
  try {
    replaceFile(staging, join(dir, REKEY_JOURNAL_NAME));
  } catch (cause) {
    unlinkIfExists(staging);
    throw cause;
  }
  syncDirectory(dir);
}

export function clearRekeyJournal(dir: string): void {
  unlinkIfExists(join(dir, REKEY_JOURNAL_NAME));
  syncDirectory(dir);
}
