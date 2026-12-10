/**
 * The audit log never stores a secret (migration 191,
 * `db/repos/audit-events/README.md`). Three proofs:
 *
 *   1. The closed list of detail keys has no key a secret would live under.
 *   2. The writer drops every secret-shaped value, under every key, and refuses
 *      a secret-shaped id or state outright; public words pass whole.
 *   3. Every call site of the writers (`recordAuditEvent`, main's
 *      `recordAuditAfterCommit`, a service's injected `recordAudit`) in the
 *      engine and in main builds its event from fields whose names are not a
 *      secret's.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  AUDIT_DETAIL_KEYS,
  auditRowOf,
  looksLikeSecret,
  type AuditDetails,
} from "../../../../vex-agent/db/repos/audit-events.js";

/** Throwaway values in a secret's shape. None is a real key. */
const SECRET_SAMPLES: ReadonlyArray<readonly [string, string]> = [
  ["an EVM private key", `0x${"4c0883a69102937d6231471b5dbb6204fe512961708279f1d7b1b3f4e1e3d1a9".slice(0, 64)}`],
  ["a bare 32-byte hex secret", "9f".repeat(32)],
  ["a Lighter API private key (40 bytes)", "a1".repeat(40)],
  ["a Solana secret key (base58, 88)", "3".concat("Kz9xQ7mP2wR5tY8uN4vB6cD1eF3gH7jL9kM2nP5qR8sT1uV4wX7yZ3aB6cD9eF2gH5jK8mN1pQ4rS7tU0vW3xY6zA9b").slice(0, 88)],
  ["an OpenAI-style key", "sk-proj-AbCdEf0123456789GhIjKl"],
  ["a live payment key", "sk_live_51HxYz0123456789abcdef"],
  ["a bearer header", "Bearer abc.def.ghi"],
  ["a JWT", "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"],
  ["a PEM block", "-----BEGIN PRIVATE KEY----- MIIE"],
  ["an extended private key", "xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi"],
  ["a 12-word seed phrase", "abandon ability able about above absent absorb abstract absurd abuse access accident"],
  ["a 24-word seed phrase", Array.from({ length: 24 }, () => "zoo").join(" ")],
];

/** Public words a row does carry, which must pass untouched. */
const PUBLIC_SAMPLES: ReadonlyArray<readonly [string, string]> = [
  ["an EVM address", "0xd8da6bf26964af9d7eed9e03e53415d37aa96045"],
  ["a Solana address", "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM"],
  ["a network", "mainnet"],
  ["a venue", "lighter"],
  ["a time zone", "America/Argentina/ComodRivadavia"],
  ["a label", "Trading wallet 2"],
  ["a condition", "above 4,000"],
  ["an amount", "25 USDC"],
  ["a long tool name of words", "get_market_overview_for_the_selected_token_by_symbol"],
  ["a short sentence", "my main wallet for base and arbitrum"],
];

describe("the audit log keeps no secret", () => {
  it("has no detail key a secret would live under", () => {
    for (const key of AUDIT_DETAIL_KEYS) {
      expect(key).not.toMatch(/key|secret|password|passphrase|mnemonic|seed|private|token|bearer|auth|cookie|session/i);
    }
  });

  it.each(SECRET_SAMPLES)("drops %s under every detail key", (_name, value) => {
    expect(looksLikeSecret(value)).toBe(true);
    for (const key of AUDIT_DETAIL_KEYS) {
      const details: AuditDetails = { [key]: value };
      const row = auditRowOf({ entityType: "wallet", entityId: "wallet-1", action: "renamed", actor: "user", details });
      expect("refused" in row).toBe(false);
      if (!("refused" in row)) expect(row.details).toEqual({});
    }
  });

  it.each(SECRET_SAMPLES)("refuses %s as an id or a state", (_name, value) => {
    expect(auditRowOf({ entityType: "exchange_key", entityId: value, action: "registered", actor: "user" })).toEqual({
      refused: "secret_shaped_field",
    });
    expect(
      auditRowOf({ entityType: "ai_permission", entityId: "ai", action: "changed", from: "restricted", to: value, actor: "user" }),
    ).toEqual({ refused: "secret_shaped_field" });
  });

  it.each(PUBLIC_SAMPLES)("keeps %s whole", (_name, value) => {
    expect(looksLikeSecret(value)).toBe(false);
    const row = auditRowOf({ entityType: "wallet", entityId: "wallet-1", action: "renamed", actor: "user", details: { name: value } });
    if ("refused" in row) throw new Error("refused a public row");
    expect(row.details).toEqual({ name: value });
  });

  it("drops a key outside the closed list, whatever its value", () => {
    const details: Record<string, string> = { network: "mainnet", apiKey: "short", password: "hunter2" };
    const row = auditRowOf({ entityType: "exchange_key", entityId: "k", action: "registered", actor: "user", details });
    if ("refused" in row) throw new Error("refused");
    expect(row.details).toEqual({ network: "mainnet" });
  });
});

// ── 3. The call sites ────────────────────────────────────────────────

const ROOT = path.resolve(__dirname, "../../../../..");
const SCANNED = [path.join(ROOT, "src"), path.join(ROOT, "vex-app/src/main")];
/**
 * A field name a secret lives under (`apiKey`, `privateKey`, `rawKey`,
 * `password`, `mnemonic`, `token`, ...): the identifier ENDS with the secret's
 * word, so `apiKeyIndex` (a slot number) is not one.
 */
const SECRET_NAME =
  /\b\w*(?:apikey|api_key|privatekey|private_key|rawkey|secret|secrets|password|passphrase|mnemonic|seedphrase|seed_phrase|bearer|token)\b/i;
/** The writers whose calls are scanned. */
const WRITERS = ["recordAuditEvent(", "recordAuditAfterCommit(", "recordAudit?.("] as const;

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "__tests__" || entry === "dist") continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, out);
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

/** The text of each writer call: from its open parenthesis to the matching close. */
function callTexts(source: string): string[] {
  const calls: string[] = [];
  for (const writer of WRITERS) {
    let at = source.indexOf(writer);
    while (at !== -1) {
      const open = at + writer.length - 1;
      let depth = 0;
      let end = open;
      for (; end < source.length; end += 1) {
        const ch = source[end];
        if (ch === "(") depth += 1;
        else if (ch === ")") {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      calls.push(source.slice(open, end + 1));
      at = source.indexOf(writer, end);
    }
  }
  return calls;
}

describe("every audit writer call site", () => {
  const sites = SCANNED.flatMap((dir) => sourceFiles(dir))
    // The writers' own definitions are not call sites.
    .filter(
      (file) =>
        !file.endsWith(path.join("db", "repos", "audit-events.ts")) &&
        !file.endsWith(path.join("audit-log", "record-after-commit.ts")),
    )
    .flatMap((file) => callTexts(readFileSync(file, "utf8")).map((text) => ({ file: path.relative(ROOT, file), text })));

  it("exists (the scan found the calls it guards)", () => {
    expect(sites.length).toBeGreaterThan(20);
  });

  it("names no secret field in the event it builds", () => {
    // Identifiers only: string literals and comments are words, not fields.
    const code = (text: string): string =>
      text.replace(/\/\/[^\n]*/g, "").replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');
    const offenders = sites.filter((site) => SECRET_NAME.test(code(site.text)));
    expect(offenders).toEqual([]);
    // The scan itself catches what it is for, and passes what it is not.
    expect(SECRET_NAME.test(code("({ details: { name: input.apiKey } })"))).toBe(true);
    expect(SECRET_NAME.test(code("({ details: { name: entry.privateKey } })"))).toBe(true);
    expect(SECRET_NAME.test(code("({ details: { name: args.password } })"))).toBe(true);
    expect(SECRET_NAME.test(code('({ entityId: `lighter:${String(apiKeyIndex)}`, kind: "token" })'))).toBe(false);
  });
});
