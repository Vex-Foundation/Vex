/**
 * The vault recovery code: the state machine (`index.ts` wires it to the real
 * session, throttle, vault and audit log; `crypto.ts` and `record-file.ts`
 * hold the sealing and the file).
 *
 * WHAT IT GUARANTEES
 *   - Opt-in, behind the master password. Making a code needs an unlocked
 *     session AND the password typed again, checked by the vault's own KDF
 *     under the unlock throttle, exactly as Change password checks it.
 *   - The code is shown once. Main returns it to the renderer one time and
 *     keeps only a public key and the password sealed to it. A new code
 *     replaces the record, so the old code stops working.
 *   - A code is a guess at the vault like a password is. `recover` passes the
 *     SAME unlock throttle: a well-formed code that is wrong advances it, a
 *     throttled attempt is refused before anything runs, and success resets
 *     it. A code with a typo (its checksum fails) or a pasted seed phrase is
 *     refused before the KDF and does not count.
 *   - One unlock path. The unsealed password goes to the session's own
 *     unlock (`unlockSecretSessionForRecovery`: the call a typed password
 *     makes, with the RECOVERY HOLD set first), so the vault checks it
 *     exactly as it checks a typed one. It never reaches the renderer.
 *   - Held until a new password. After a recovery nothing can sign and no
 *     vault secret is handed out until the person chooses a new master
 *     password (`password-change.ts`, the recovered change).
 *   - A stale record (its password no longer opens the vault) says "This
 *     code can't open the vault." and is kept; a wrong code never deletes it.
 *
 * Every refusal is a result code and a plain sentence. Nothing here logs a
 * code, a key or a password.
 */

import { err, ok, type Result, type VexError } from "@shared/ipc/result.js";
import type {
  VaultRecoveryCreateResult,
  VaultRecoveryRecoverResult,
  VaultRecoveryStatus,
} from "@shared/schemas/vault-recovery.js";
import { parseRecoveryCode, RECOVERY_CODE_PARSE_COPY } from "@shared/vault-recovery-code.js";
import {
  deriveRecoveryKeyPair,
  generateRecoveryCode,
  newRecoveryKdf,
  openRecoveryPassword,
  RECOVERY_KDF_PARAMS,
  RecoveryUnsealError,
  samePublicKey,
  sealRecoveryPassword,
} from "./crypto.js";
import {
  markVaultRecoveryLapsed,
  readVaultRecoveryRecord,
  removeVaultRecoveryRecord,
  writeVaultRecoveryRecord,
} from "./record-file.js";

/** The sentences the person reads. No code, no key, no path. */
export const VAULT_RECOVERY_COPY = {
  locked: "Unlock Vex before making a recovery code.",
  held: "Choose a new master password first.",
  wrongPassword: "The master password is incorrect.",
  verifyFailed: "Could not check the password. Try again.",
  passwordChanged: "The master password changed while the code was being made. Try again.",
  createFailed: "The recovery code could not be made. Nothing changed.",
  alreadyUnlocked: "Vex is already unlocked.",
  none: "There is no recovery code on this computer.",
  wrongCode: "That recovery code is not right. Check it and try again.",
  damaged: "The recovery code's record on this computer is damaged, so this code can't open the vault.",
  stale: "This code can't open the vault.",
} as const;

const CORRELATION_ID = "vault-recovery";

export type VaultRecoveryAuditEvent = "created" | "opened";

export interface VaultRecoveryServiceDeps {
  readonly recordFile: string;
  /** scrypt N, r, p for new records; Vex's own standard unless a test names smaller. */
  readonly kdfParams?: { readonly N: number; readonly r: number; readonly p: number };
  readonly isSessionUnlocked: () => boolean;
  readonly isRecoveryHoldActive: () => boolean;
  /** The password the session holds now, or `null` (locked, mid-change, held). */
  readonly sessionPassword: () => string | null;
  /** Throws on a wrong password (the vault's KDF, never a cached key). */
  readonly verifyPassword: (password: string) => Promise<void>;
  readonly isWrongPassword: (cause: unknown) => boolean;
  /** The held unlock (`unlockSecretSessionForRecovery`). */
  readonly unlockForRecovery: (password: string) => Promise<Result<{ readonly unlocked: true }>>;
  readonly throttle: {
    readonly check: () => { readonly allowed: true } | { readonly allowed: false; readonly retryAfterMs: number };
    readonly failure: () => void;
    readonly success: () => void;
  };
  readonly audit: (event: VaultRecoveryAuditEvent) => void;
  readonly warn: (message: string) => void;
  readonly generateCode?: () => string;
}

export interface VaultRecoveryService {
  status(): Promise<VaultRecoveryStatus>;
  create(password: string): Promise<Result<VaultRecoveryCreateResult>>;
  recover(code: string): Promise<Result<VaultRecoveryRecoverResult>>;
  /** After a password change committed: seal `newPassword` to the code. Never throws. */
  reseal(newPassword: string): Promise<void>;
  /** "Set up a new vault": the record goes with the vault. Never throws. */
  clear(): Promise<void>;
}

function refusal(
  code: VexError["code"],
  message: string,
  retryable: boolean,
  extra: { readonly retryAfterMs?: number } = {},
): Result<never> {
  return err({
    code,
    domain: "wallet",
    message,
    retryable,
    userActionable: true,
    redacted: true,
    correlationId: CORRELATION_ID,
    ...extra,
  });
}

function retryAfterWords(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.ceil(seconds / 60)}m`;
}

/** Same string, constant time for equal lengths (an in-process check; no oracle crosses IPC). */
function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}

export function createVaultRecoveryService(deps: VaultRecoveryServiceDeps): VaultRecoveryService {
  const kdfParams = deps.kdfParams ?? RECOVERY_KDF_PARAMS;
  const makeCode = deps.generateCode ?? (() => generateRecoveryCode());
  /** One create, recover, reseal or clear at a time, so no two writes interleave. */
  let flight: Promise<unknown> = Promise.resolve();

  function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = flight.then(task, task);
    flight = next.catch(() => undefined);
    return next;
  }

  function throttled(): Result<never> | null {
    const gate = deps.throttle.check();
    if (gate.allowed) return null;
    return refusal(
      "secrets.unlock_throttled",
      `Too many failed attempts. Try again in ${retryAfterWords(gate.retryAfterMs)}.`,
      true,
      { retryAfterMs: gate.retryAfterMs },
    );
  }

  async function status(): Promise<VaultRecoveryStatus> {
    const read = await readVaultRecoveryRecord(deps.recordFile);
    return {
      configured: read.kind === "record",
      lapsed: read.kind === "lapsed" || read.kind === "unreadable",
    };
  }

  async function create(password: string): Promise<Result<VaultRecoveryCreateResult>> {
    if (!deps.isSessionUnlocked()) return refusal("wallet.keystore_locked", VAULT_RECOVERY_COPY.locked, false);
    if (deps.isRecoveryHoldActive()) return refusal("secrets.recovery_pending", VAULT_RECOVERY_COPY.held, true);
    const gate = throttled();
    if (gate !== null) return gate;
    try {
      await deps.verifyPassword(password);
    } catch (cause) {
      if (deps.isWrongPassword(cause)) {
        deps.throttle.failure();
        return refusal("wallet.password_invalid", VAULT_RECOVERY_COPY.wrongPassword, true);
      }
      deps.warn("[vault-recovery] password check failed for a reason other than the password");
      return refusal("wallet.vault_unavailable", VAULT_RECOVERY_COPY.verifyFailed, true);
    }
    deps.throttle.success();
    // A password change that committed while the vault checked this one
    // would leave the record sealing a password the vault no longer takes.
    const held = deps.sessionPassword();
    if (held === null || !sameSecret(held, password)) {
      return refusal("secrets.change_busy", VAULT_RECOVERY_COPY.passwordChanged, true);
    }
    const code = makeCode();
    const parsed = parseRecoveryCode(code);
    if (!parsed.ok) return refusal("secrets.recovery_failed", VAULT_RECOVERY_COPY.createFailed, true);
    try {
      const kdf = newRecoveryKdf(kdfParams);
      const keyPair = await deriveRecoveryKeyPair(parsed.body, kdf);
      const sealed = sealRecoveryPassword(password, keyPair.publicKey);
      await writeVaultRecoveryRecord(deps.recordFile, { kdf, publicKey: keyPair.publicKey, sealed });
    } catch (cause) {
      deps.warn(`[vault-recovery] create failed kind=${cause instanceof Error ? cause.name : "unknown"}`);
      return refusal("secrets.recovery_failed", VAULT_RECOVERY_COPY.createFailed, true);
    }
    deps.audit("created");
    return ok({ code });
  }

  async function recover(input: string): Promise<Result<VaultRecoveryRecoverResult>> {
    if (deps.isSessionUnlocked()) return refusal("permissions.denied", VAULT_RECOVERY_COPY.alreadyUnlocked, false);
    const gate = throttled();
    if (gate !== null) return gate;
    const parsed = parseRecoveryCode(input);
    // A typo or a seed phrase is not a guess at the vault: the throttle does not hear of it.
    if (!parsed.ok) return refusal("validation.invalid_input", RECOVERY_CODE_PARSE_COPY[parsed.reason], true);
    const read = await readVaultRecoveryRecord(deps.recordFile);
    if (read.kind === "none" || read.kind === "lapsed") {
      return refusal("secrets.recovery_failed", VAULT_RECOVERY_COPY.none, false);
    }
    if (read.kind === "unreadable") return refusal("secrets.recovery_failed", VAULT_RECOVERY_COPY.damaged, false);
    const { record } = read;

    let password: string;
    try {
      const keyPair = await deriveRecoveryKeyPair(parsed.body, record.kdf);
      if (!samePublicKey(keyPair.publicKey, record.publicKey)) {
        deps.throttle.failure();
        return refusal("wallet.password_invalid", VAULT_RECOVERY_COPY.wrongCode, true);
      }
      password = openRecoveryPassword(record.sealed, keyPair);
    } catch (cause) {
      if (cause instanceof RecoveryUnsealError) {
        deps.warn("[vault-recovery] the record did not open with a matching key");
        return refusal("secrets.recovery_failed", VAULT_RECOVERY_COPY.damaged, false);
      }
      deps.warn(`[vault-recovery] recover failed kind=${cause instanceof Error ? cause.name : "unknown"}`);
      return refusal("secrets.recovery_failed", VAULT_RECOVERY_COPY.damaged, false);
    }

    const unlocked = await deps.unlockForRecovery(password);
    if (!unlocked.ok) {
      // The code was right, so this is no guess; the record holds a password
      // the vault no longer takes. Keep it: it is the person's to replace.
      if (unlocked.error.code === "wallet.password_invalid") {
        return refusal("secrets.recovery_failed", VAULT_RECOVERY_COPY.stale, false);
      }
      return err({ ...unlocked.error, correlationId: CORRELATION_ID });
    }
    deps.throttle.success();
    deps.audit("opened");
    return ok({ mustSetNewPassword: true });
  }

  async function reseal(newPassword: string): Promise<void> {
    let read: Awaited<ReturnType<typeof readVaultRecoveryRecord>>;
    try {
      read = await readVaultRecoveryRecord(deps.recordFile);
    } catch {
      read = { kind: "unreadable" };
    }
    if (read.kind !== "record") return;
    try {
      const sealed = sealRecoveryPassword(newPassword, read.record.publicKey);
      await writeVaultRecoveryRecord(deps.recordFile, { ...read.record, sealed });
    } catch (cause) {
      // Never leave the record holding the old password: the code lapses and
      // Settings asks for a new one.
      deps.warn(`[vault-recovery] reseal failed kind=${cause instanceof Error ? cause.name : "unknown"}; the code lapses`);
      try {
        await markVaultRecoveryLapsed(deps.recordFile);
      } catch {
        deps.warn("[vault-recovery] the lapsed record could not be written or removed");
      }
    }
  }

  async function clear(): Promise<void> {
    try {
      await removeVaultRecoveryRecord(deps.recordFile);
    } catch {
      deps.warn("[vault-recovery] the record could not be removed");
    }
  }

  return {
    status: () => serial(status),
    create: (password) => serial(() => create(password)),
    recover: (code) => serial(() => recover(code)),
    reseal: (newPassword) => serial(() => reseal(newPassword)),
    clear: () => serial(clear),
  };
}
