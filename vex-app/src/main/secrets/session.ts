import {
  applySecretVaultToProcessEnv,
  createSecretVault,
  getSecretVaultStatus,
  LocalSecretVaultError,
  stripManagedSecretsFromDotenvFile,
  unlockSecretVault,
  writeSecretVaultSecrets,
} from "@vex-lib/local-secret-vault.js";
import type { LocalSecretVaultCacheOptions } from "@vex-lib/local-secret-vault/derived-key-cache.js";
import { withSecretVaultFileLock } from "@vex-lib/local-secret-vault/lifecycle.js";
import {
  hasInterruptedRekey,
  recoverInterruptedRekey,
} from "@vex-lib/password-rekey.js";
import { dirname } from "node:path";
import {
  MANAGED_SECRET_ENV_KEYS,
  MASTER_PASSWORD_ENV_KEY,
  VAULT_SECRET_KEYS,
  type VaultSecretKey,
} from "@vex-lib/secret-keys.js";
import { err, ok, type Result } from "@shared/ipc/result.js";
import {
  setKeystorePasswordProvider,
  clearKeystorePasswordProvider,
} from "@utils/env.js";
import { ENV_FILE, SECRETS_VAULT_FILE } from "../paths/config-dir.js";
import {
  lockStudioMcpHost,
  openStudioMcpAdmission,
  startStudioMcpHost,
} from "../studio/mcp-host.js";
import { log } from "../logger/index.js";
import { ensureEngineDbUrl } from "../database/engine-db-readiness.js";
import { requestStudioRuntimeRetry } from "../studio/readiness.js";
import {
  dropVaultDerivedKeys,
  setVaultTimingSink,
  unlockedSessionVaultOptions,
} from "./vault-key-cache.js";
import {
  beginStudioSessionTransition,
  cancelStudioSessionTransition,
  clearPendingRefusalCause,
  clearStudioGenerationPoison,
  ensureStudioRecoveryTimer,
  isStudioDispatchPoisoned,
  isStudioSessionTransitionInProgress,
  needsStudioGenerationAdvance,
  pendingStudioRefusalCause,
  poisonStudioDispatch as poisonStudioDispatchFence,
  retainPendingRefusalCause,
  stopStudioRecoveryWhenClear,
  type SecretSessionLockCause,
} from "../studio/session-dispatch-fence.js";

/**
 * THE FENCE FACADE. The Studio dispatch poison, its recovery timer, the
 * session-transition flag and the owed-refusal cause moved to
 * `studio/session-dispatch-fence.ts` (one lifecycle, one owner, its own tests);
 * this module stays the entry point every existing consumer already imports -
 * the quit cleanup, the approval service, the settlement bridge's preflight -
 * so the move changed no caller.
 */
export {
  disposeStudioDispatchPoisonRetry,
  hasPendingStudioRefusalRepair,
  isStudioDispatchPoisoned,
  isStudioSessionTransitionInProgress,
  resetStudioDispatchPoisonForTests,
  type SecretSessionLockCause,
} from "../studio/session-dispatch-fence.js";

let unlockedMasterPassword: string | null = null;

/**
 * THE PASSWORD-CHANGE WINDOW (Settings > Vault > Change password,
 * `password-change.ts`). Non-null while the vault and keystores are being
 * re-sealed under a new password; settles when the window closes.
 *
 * While it is open the signing chokepoint is shut: the keystore-password
 * provider returns `null` (so `requireKeystorePassword()` fails closed) and
 * `requireUnlockedMasterPassword()` refuses with `secrets.change_busy`. No
 * key can then be decrypted, and no vault read or write can start, against a
 * half re-sealed set of files.
 */
let passwordChangeWindow: Promise<void> | null = null;

/**
 * Advances each time the held password is replaced by a change. A vault
 * call that captured the OLD password before the window opened and finishes
 * after it closed fails to authenticate; comparing generations lets it say
 * "try again" instead of "wrong password", and lets the presence probe retry
 * instead of relocking.
 */
let passwordGeneration = 0;

/**
 * THE RECOVERY HOLD (`recovery/service.ts`). True from the moment the
 * recovery code is about to open the vault until the person has chosen a new
 * master password, or the session locks. The person never typed the password
 * the session then holds, and the lock screen forces the new one first.
 *
 * While it is set the session is unlocked, but the signing chokepoint is shut
 * exactly as during a password change: the keystore-password provider
 * answers `null` (no key can be decrypted, so nothing can sign) and
 * `requireUnlockedMasterPassword` refuses with `secrets.recovery_pending`
 * (no vault secret is handed out, no Lighter or MCP credential is read).
 * Studio admission stays closed. Set BEFORE the unlock runs, so there is no
 * moment in which the recovered session can sign. Memory only: a relaunch
 * starts without it, and a lock clears it.
 */
let recoveryHold = false;

/**
 * `[vault-timing]`: one line per vault operation that ran with the derived-key
 * cache (`VAULT_DERIVED_KEY_CACHE`). Numbers, the operation kind and the
 * caller's label only, never a key, password or path.
 */
setVaultTimingSink((record) => {
  log.info("[vault-timing]", record);
});

/** The vault options of an authentication path: never the derived-key cache. */
const AUTHENTICATION_VAULT_OPTIONS: LocalSecretVaultCacheOptions = {
  filePath: SECRETS_VAULT_FILE,
};

/**
 * Advances on every relock (inside `scrubUnlockedRuntime`).
 *
 * The vault KDF is async, so unlock, write and read now yield to the event
 * loop for the length of a scrypt derive. A lock can land in that window. Each
 * of those paths captures the epoch before its vault call and compares after:
 * a changed epoch means the session was locked underneath it, so it must not
 * mark the session unlocked, put secrets back into `process.env`, re-register
 * the keystore password provider, or hand a secret out. When the KDF was
 * synchronous no lock could interleave, so this restores that guarantee.
 */
let sessionEpoch = 0;

/** A lock landed while a vault operation was awaiting its KDF. */
class SecretSessionLockedDuringOperationError extends Error {
  constructor() {
    super("The secret session was locked while a vault operation was in progress.");
    this.name = "SecretSessionLockedDuringOperationError";
  }
}

function assertSessionEpoch(epoch: number): void {
  if (epoch !== sessionEpoch) throw new SecretSessionLockedDuringOperationError();
}

export type SecretSessionLifecycleState = "unlocked" | "locked";
export type SecretSessionLifecycleListener = (
  state: SecretSessionLifecycleState,
) => void;

const secretSessionLifecycleListeners = new Set<SecretSessionLifecycleListener>();

/**
 * Main-process-only lifecycle signal. It carries no password, secret, vault
 * contents, or credential metadata. Privileged consumers use it to immediately
 * revoke derived capabilities (for example authenticated read streams) on lock.
 */
export function onSecretSessionLifecycle(
  listener: SecretSessionLifecycleListener,
): () => void {
  secretSessionLifecycleListeners.add(listener);
  return () => {
    secretSessionLifecycleListeners.delete(listener);
  };
}

function emitSecretSessionLifecycle(state: SecretSessionLifecycleState): void {
  // Every session transition drops the cached derived vault keys first.
  dropVaultDerivedKeys();
  for (const listener of secretSessionLifecycleListeners) {
    try {
      listener(state);
    } catch {
      // A capability cleanup listener must never make vault lock/unlock fail.
      log.warn("[secrets-session] lifecycle listener failed", { state });
    }
  }
}

/**
 * Placeholder correlation id for session-layer errors built outside an IPC
 * handler (this module has no `requestId` of its own). `registerHandler`
 * rewrites `correlationId` to the request's real id whenever it detects a
 * mismatch (see `register-handler.ts`), so this value never reaches the
 * renderer — it only needs to be a non-empty string to satisfy `VexError`.
 */
const SESSION_LOCAL_CORRELATION_ID = "secrets-session";

/**
 * Stable provider handed to the root keystore-password chokepoint (`@utils/env`).
 * Reads `unlockedMasterPassword` LIVE at decrypt time, so in-process signing
 * (chat / mission / approval / protocol handlers) can decrypt the wallet key
 * without the master password ever being written to `process.env`. Returns `null`
 * when locked → `requireKeystorePassword()` throws → signing fails closed.
 */
const keystorePasswordProvider = (): string | null =>
  passwordChangeWindow === null && !recoveryHold ? unlockedMasterPassword : null;

export interface SecretSessionStatus {
  readonly vaultConfigured: boolean;
  readonly unlocked: boolean;
}

export interface SecretPresence {
  readonly vaultConfigured: boolean;
  readonly unlocked: boolean;
  readonly secrets: Partial<Record<VaultSecretKey, boolean>>;
}

function lockedSessionError(): Result<never> {
  return err({
    code: "wallet.keystore_locked",
    domain: "wallet",
    message: "Unlock Vex with your master password before using wallets or secrets.",
    retryable: false,
    userActionable: true,
    redacted: true,
    correlationId: SESSION_LOCAL_CORRELATION_ID,
  });
}

/** A password change re-sealed the vault while this call was waiting. */
function passwordChangeBusyError(): Result<never> {
  return err({
    code: "secrets.change_busy",
    domain: "wallet",
    message: "Vex is changing its password. Try again in a moment.",
    retryable: true,
    userActionable: true,
    redacted: true,
    correlationId: SESSION_LOCAL_CORRELATION_ID,
  });
}

/** The vault was opened with the recovery code; a new password comes first. */
function recoveryPendingError(): Result<never> {
  return err({
    code: "secrets.recovery_pending",
    domain: "wallet",
    message: "Choose a new master password first. Vex opened with your recovery code.",
    retryable: true,
    userActionable: true,
    redacted: true,
    correlationId: SESSION_LOCAL_CORRELATION_ID,
  });
}

/** An interrupted password change that the unlock could not finish safely. */
class PasswordChangeRecoveryUnsafeError extends Error {
  constructor() {
    super("An interrupted password change could not be finished safely.");
    this.name = "PasswordChangeRecoveryUnsafeError";
  }
}

function toPublicError(cause: unknown): Result<never> {
  if (cause instanceof SecretSessionLockedDuringOperationError) {
    return lockedSessionError();
  }
  if (cause instanceof PasswordChangeRecoveryUnsafeError) {
    return err({
      code: "secrets.change_failed",
      domain: "wallet",
      message:
        "A password change was interrupted and Vex could not finish it safely. Nothing was deleted: your vault and wallet files are kept as they are.",
      retryable: false,
      userActionable: true,
      redacted: true,
      correlationId: SESSION_LOCAL_CORRELATION_ID,
    });
  }
  if (cause instanceof LocalSecretVaultError && cause.code === "invalid_password") {
    return err({
      code: "wallet.password_invalid",
      domain: "wallet",
      message: "Master password is incorrect.",
      retryable: true,
      userActionable: true,
      redacted: true,
      correlationId: SESSION_LOCAL_CORRELATION_ID,
    });
  }

  // The vault was written by a newer build — either the OUTER envelope
  // (detected before decryption, so the password is NOT necessarily
  // verified) or the decrypted contents version (after auth passed).
  // Distinct from `invalid_password` so the unlock throttle never advances
  // and the user is told to update Vex, not to retype the password.
  if (cause instanceof LocalSecretVaultError && cause.code === "incompatible") {
    return err({
      code: "wallet.vault_incompatible",
      domain: "wallet",
      message: "This vault was created by a newer version of Vex. Update Vex to open it.",
      retryable: false,
      userActionable: true,
      redacted: true,
      correlationId: SESSION_LOCAL_CORRELATION_ID,
    });
  }

  // Envelope/KDF-params/plaintext structurally invalid. Distinct from
  // `wallet.keystore_corrupt` (the separate wallet SIGNING keystore) so the
  // user is never told their wallet is broken when it is the API-secrets
  // vault. Never advances the unlock throttle — a corrupt file is not an
  // attacker/typo signal.
  // Crypto-runtime/allocation failure — the vault may be perfectly intact.
  // RETRYABLE, and never "restore from a backup": that guidance is for a
  // genuinely corrupt file, not a transient system error. Never advances
  // the unlock throttle (the gate keys on wallet.password_invalid only).
  if (cause instanceof LocalSecretVaultError && cause.code === "unavailable") {
    return err({
      code: "wallet.vault_unavailable",
      domain: "wallet",
      message: "Unlocking failed due to a system error. Try again.",
      retryable: true,
      userActionable: true,
      redacted: true,
      correlationId: SESSION_LOCAL_CORRELATION_ID,
    });
  }

  if (cause instanceof LocalSecretVaultError && cause.code === "corrupt") {
    return err({
      code: "wallet.vault_corrupt",
      domain: "wallet",
      message:
        "The secret vault file is unreadable. Restore it from a backup — do not wipe your wallet keystores.",
      retryable: false,
      userActionable: true,
      redacted: true,
      correlationId: SESSION_LOCAL_CORRELATION_ID,
    });
  }

  if (cause instanceof LocalSecretVaultError && cause.code === "missing") {
    return err({
      code: "wallet.vault_not_configured",
      domain: "wallet",
      message: "Master password is not configured. Complete setup first.",
      retryable: false,
      userActionable: true,
      redacted: true,
      correlationId: SESSION_LOCAL_CORRELATION_ID,
    });
  }

  log.error("[secrets-session] secret vault operation failed", cause);
  return err({
    code: "onboarding.env_persist_failed",
    domain: "onboarding",
    message: "Could not access the encrypted secret vault. Check disk permissions and retry.",
    retryable: true,
    userActionable: true,
    redacted: true,
    correlationId: SESSION_LOCAL_CORRELATION_ID,
  });
}

/**
 * Load the vault's secrets into `process.env` and register the keystore
 * password provider. `epoch` is the session epoch the caller captured before
 * its own vault work: if a lock landed while the vault was being read, the
 * secrets this just applied are scrubbed again at once and the call throws, so
 * a lock is never undone by an unlock or write that was already in flight.
 *
 * `vaultOptions` is {@link AUTHENTICATION_VAULT_OPTIONS} on the unlock,
 * create and restore paths (a typed password: full KDF), and the session's
 * cached options only after a write with the held password.
 */
async function applyUnlockedRuntime(
  password: string,
  epoch: number,
  vaultOptions: LocalSecretVaultCacheOptions,
): Promise<void> {
  await applySecretVaultToProcessEnv(password, vaultOptions);
  if (epoch !== sessionEpoch) {
    scrubManagedSecretEnv();
    throw new SecretSessionLockedDuringOperationError();
  }
  delete process.env[MASTER_PASSWORD_ENV_KEY];
  // Hand the live in-memory password to the root keystore chokepoint so signing
  // resolves it WITHOUT re-introducing it to env. Idempotent (re-register on
  // every unlock/init/adopt/write); scrubUnlockedRuntime revokes it on lock.
  setKeystorePasswordProvider(keystorePasswordProvider);
}

/**
 * Is the secret session unlocked right now?
 *
 * Exists so the Vex Studio approval paths can ask the AUTHORITY instead of
 * guessing: a Studio approval must not be queued while Vex is locked, and the
 * engine has no business reading the vault session. It reads the same field
 * `getSecretSessionStatus` reports, so the two can never disagree.
 */
export function isSecretSessionUnlocked(): boolean {
  return unlockedMasterPassword !== null;
}

export function getSecretSessionStatus(): SecretSessionStatus {
  return {
    vaultConfigured: getSecretVaultStatus({ filePath: SECRETS_VAULT_FILE }).configured,
    unlocked: unlockedMasterPassword !== null,
  };
}

/**
 * Finish or undo a password change that a crash interrupted, BEFORE the vault
 * is opened with `password` (`@vex-lib/password-rekey`, recovery.ts). With no
 * journal this reads one missing file and returns. The typed password decides
 * the direction: the new one finishes the change, the old one undoes it, and
 * either way every file then opens with what was typed. A password that opens
 * neither version is a wrong password (the unlock throttle counts it). Runs
 * under the vault's own file queue. Logs the outcome kind only.
 */
async function finishInterruptedPasswordChange(password: string): Promise<void> {
  const dir = dirname(SECRETS_VAULT_FILE);
  if (!hasInterruptedRekey(dir)) return;
  const outcome = await withSecretVaultFileLock({ filePath: SECRETS_VAULT_FILE }, () =>
    recoverInterruptedRekey({ dir, password }),
  );
  log.info(`[secrets-session] interrupted password change recovery=${outcome.kind}`);
  if (outcome.kind === "wrong_password") {
    throw new LocalSecretVaultError("Secret vault could not be unlocked.", "invalid_password");
  }
  if (outcome.kind === "unsafe") throw new PasswordChangeRecoveryUnsafeError();
}

export async function initializeMasterPassword(
  password: string,
): Promise<Result<{ readonly kind: "set" | "unchanged" }>> {
  try {
    dropVaultDerivedKeys();
    const epoch = sessionEpoch;
    const existed = getSecretVaultStatus({ filePath: SECRETS_VAULT_FILE }).configured;
    if (existed) await finishInterruptedPasswordChange(password);
    await createSecretVault(password, { filePath: SECRETS_VAULT_FILE });
    assertSessionEpoch(epoch);
    unlockedMasterPassword = password;
    await applyUnlockedRuntime(password, epoch, AUTHENTICATION_VAULT_OPTIONS);
    stripManagedSecretsFromDotenvFile(ENV_FILE);
    emitSecretSessionLifecycle("unlocked");
    // First-time setup also establishes an unlocked session, so admission
    // opens exactly the way an ordinary unlock opens it. The listener itself
    // was bound at app-ready and is untouched here.
    reopenStudioHostIfSafe();
    return ok({ kind: existed ? "unchanged" : "set" });
  } catch (cause) {
    return toPublicError(cause);
  }
}

/**
 * ASYNC because the vault KDF and the Studio fence advance are AWAITED. The
 * vault unlock and the runtime application run first, under the session epoch:
 * a lock that lands while the KDF is deriving wins, and this call reports the
 * session locked instead of reopening it. The fence await buys that a failed
 * advance has already POISONED Studio dispatch by the time this call reports
 * success, instead of poisoning it some time after the caller has moved on.
 */
export async function unlockSecretSession(
  password: string,
): Promise<Result<{ readonly unlocked: true }>> {
  beginStudioSessionTransition();
  let unlockedRuntimeChanged = false;
  try {
    // An unlock attempt never consults the derived-key cache (the typed
    // password always runs the full KDF below) and starts from an empty one.
    dropVaultDerivedKeys();
    const epoch = sessionEpoch;
    await finishInterruptedPasswordChange(password);
    await unlockSecretVault(password, { filePath: SECRETS_VAULT_FILE });
    assertSessionEpoch(epoch);
    unlockedMasterPassword = password;
    unlockedRuntimeChanged = true;
    await applyUnlockedRuntime(password, epoch, AUTHENTICATION_VAULT_OPTIONS);
    stripManagedSecretsFromDotenvFile(ENV_FILE);
    emitSecretSessionLifecycle("unlocked");
    // Vex Studio: the dispatch generation is MONOTONIC in both directions, so
    // unlocking ADVANCES it rather than restoring the pre-lock value. That is
    // what stops an intent enqueued before the lock from becoming dispatchable
    // again: its recorded generation is in the past forever, so it can only be
    // refused, and the external agent has to ask under the new session.
    //
    // AWAITED, and the earlier claim that a failed advance leaves dispatch
    // "more restricted" was wrong: a generation that did NOT advance leaves the
    // OLD one current, which is exactly the value every pre-lock intent
    // recorded. So a failed advance leaves dispatch LESS restricted, and it is
    // handled by poisoning (below) rather than ignored. The await is what lets
    // the poison be set before this call reports success.
    await advanceStudioDispatchGenerationSafely("unlock");
    // MCP ADMISSION opens here, and only here: the listener was bound at
    // app-ready and stays bound across a relock, so what an unlock changes is
    // who may be served, not whether a socket exists. It opens only once this
    // unlock's generation advance has committed and no dispatch poison or
    // unwritten refusal is outstanding, which is what `reopenStudioHostIfSafe`
    // decides. The settlement barrier gates handshakes and calls on its own, so
    // an unlock during startup does not open the door early.
    reopenStudioHostIfSafe();
    // An unlock is the other moment a user is waiting for Studio, and by now
    // the database that a boot-time initialization may have been missing is
    // usually up. No-op when Studio is already ready.
    requestStudioRuntimeRetry();
    return ok({ unlocked: true });
  } catch (cause) {
    if (cause instanceof SecretSessionLockedDuringOperationError) {
      // A lock landed mid-unlock. That lock owns the transition and the fence
      // now; cancelling or poisoning here would race its own advance.
      return toPublicError(cause);
    }
    if (!unlockedRuntimeChanged) {
      cancelStudioSessionTransition();
    } else if (isStudioSessionTransitionInProgress()) {
      // The runtime changed but the durable generation did not complete. Keep
      // the transition closed and let the recovery owner prove a fresh fence.
      poisonStudioDispatch();
    }
    return toPublicError(cause);
  }
}

/**
 * Advance the engine-owned Studio dispatch generation, never throwing.
 *
 * The engine module is imported dynamically so the main bundle's static graph
 * does not gain the database client at module load, exactly as
 * `invalidateProviderCache` does below and for the same boundary reason.
 *
 * Success CLEARS the poison and stops the retry; failure sets it and starts the
 * retry. Those two are the only writers of that flag.
 */
async function advanceStudioDispatchGenerationSafely(
  phase: "lock" | "unlock" | "retry",
): Promise<boolean> {
  // THE ENGINE POOL'S URL FIRST, and this is not a nicety. The pool is lazy and
  // reads `process.env.VEX_DB_URL` at first use; unset, it falls back to a
  // development database nobody runs. On a cold start this call is the FIRST
  // engine query in the process - it happens on the unlock, before any IPC
  // handler has pointed the pool anywhere - so without this the advance failed
  // against the fallback and poisoned the fence for as long as it took the
  // recovery pass to come round. When the local database genuinely is not up
  // yet, the outcome is the same poison as before, with the honest reason.
  const dbUrl = await ensureEngineDbUrl(SESSION_LOCAL_CORRELATION_ID);
  if (!dbUrl.ok) {
    log.warn(
      `[secrets-session] studio dispatch generation not advanced on ${phase}: `
        + "database_unavailable",
    );
    poisonStudioDispatch();
    return false;
  }
  try {
    const { advanceStudioDispatchGeneration } = await import(
      "@vex-agent/engine/core/approval-runtime.js"
    );
    const pendingRefusalReason =
      phase === "unlock" ? null : pendingStudioRefusalCause();
    const advanced = await advanceStudioDispatchGeneration(
      pendingRefusalReason,
    );
    if (!advanced.ok) {
      log.warn(`[secrets-session] studio dispatch generation not advanced on ${phase}`);
      poisonStudioDispatch();
      return false;
    }
    clearStudioGenerationPoison();
    // The all-clear is the fence's; whether admission may OPEN also depends on
    // the vault session, which is this module's own state.
    reopenStudioHostIfSafe();
    return true;
  } catch (err) {
    log.warn(`[secrets-session] studio dispatch advance failed on ${phase}`, err);
    poisonStudioDispatch();
    return false;
  }
}

/**
 * The session's own binding of the fence's two schedulers: the fence owns the
 * timer and its single-flight, this module owns what the pass DOES, so the pass
 * is handed in rather than imported back across the boundary.
 */
function poisonStudioDispatch(): void {
  poisonStudioDispatchFence(runStudioRecoveryPass);
}

function ensureStudioRecoveryRetry(): void {
  ensureStudioRecoveryTimer(runStudioRecoveryPass);
}

/**
 * Open Studio MCP admission if - and only if - this session may serve calls:
 * the vault is unlocked and the dispatch fence is neither poisoned nor owed a
 * durable refusal. Exported because app-ready has the same question to ask
 * about a session that was already unlocked before the host was configured.
 */
export function reopenStudioHostIfSafe(): void {
  if (!isSecretSessionUnlocked() || isStudioDispatchPoisoned() || recoveryHold) return;
  openStudioMcpAdmission();
  // The listener is normally already bound (app-ready binds it once and only
  // quit closes it). An app-ready bind that FAILED - a stale endpoint a crashed
  // Vex left behind, a config directory that was not private yet - has no other
  // retry site, and an unlock is exactly when a user expects Studio back. It is
  // idempotent and single-flight, so a bound host does nothing here.
  void startStudioMcpHost();
}

/**
 * Retry only the proofs that are still missing. A successful generation
 * advance never erases a pending refusal obligation, and a successful refusal
 * never pretends a failed generation moved.
 */
async function runStudioRecoveryPass(): Promise<void> {
  if (needsStudioGenerationAdvance()) {
    await advanceStudioDispatchGenerationSafely("retry");
  }
  const refusalCause = pendingStudioRefusalCause();
  if (refusalCause !== null) {
    await refuseStudioIntentsSafely(refusalCause);
  }
  stopStudioRecoveryWhenClear();
  // A settlement bridge whose start-up did not finish gets another chance from
  // the same pass: the two failures share one cause (a database that was not
  // up yet), so the poll that already exists for the fence is the natural place
  // to retry the runtime rather than a second timer beside it. The hook is a
  // no-op when Studio is already ready or has no live bridge.
  requestStudioRuntimeRetry();
  reopenStudioHostIfSafe();
}

/**
 * Synchronous part of a relock (FINDING-security-003): drop the cached master
 * password reference AND remove every managed secret the unlock flow injected
 * into `process.env`. Synchronous on purpose — callers in sync contexts (quit
 * hooks, the `getUnlockedSecretPresence` failure path) get the scrub before
 * any `await`, so the security guarantee never depends on a pending microtask.
 *
 * Sweeps `MANAGED_SECRET_ENV_KEYS` (master-password key + all vault keys), not
 * just `VAULT_SECRET_KEYS`, so a relock leaves NO managed secret in env.
 */
function scrubUnlockedRuntime(): void {
  const wasUnlocked = unlockedMasterPassword !== null;
  sessionEpoch += 1;
  unlockedMasterPassword = null;
  recoveryHold = false;
  // Unconditional and synchronous, with the password scrub: no derived vault
  // key outlives a relock, and no read already in flight can store one again.
  dropVaultDerivedKeys();
  scrubManagedSecretEnv();
  // Revoke the signing capability atomically with the env scrub: after this the
  // chokepoint falls back to env-only, which is also scrubbed → signing fails
  // closed until the next unlock re-registers the provider.
  clearKeystorePasswordProvider();
  if (wasUnlocked) emitSecretSessionLifecycle("locked");
}

function scrubManagedSecretEnv(): void {
  for (const key of MANAGED_SECRET_ENV_KEYS) {
    delete process.env[key];
  }
}

/**
 * Invalidate the engine's cached inference provider after a relock. Required
 * because `resolveProvider()` returns its `cachedProvider` BEFORE re-reading
 * env — deleting `process.env.OPENROUTER_API_KEY` alone would not stop a
 * previously-resolved provider instance from continuing to serve. Dynamic
 * import keeps the engine off the main bundle's static graph (boundary rule);
 * a failure here is logged but never fails the lock.
 */
async function invalidateProviderCache(): Promise<void> {
  try {
    const { resetProvider } = await import("@vex-agent/inference/registry.js");
    resetProvider();
  } catch (err) {
    log.warn("[secrets-session] resetProvider after lock failed", err);
  }
}

/**
 * Relock the secret session. Scrubs the cached master password and every
 * managed secret from `process.env`, then invalidates the engine's cached
 * inference provider so post-lock turns cannot reuse the old credentials.
 *
 * The env/password scrub is synchronous and runs before the first `await`, so
 * fire-and-forget callers (quit hooks) still get the hard scrub. Explicit lock
 * paths (`vex:secrets:lock` IPC, export-failure lockout) MUST `await` this so
 * the provider cache is provably cleared before they report success. JS strings
 * are immutable, so nulling the reference + GC is the strongest in-process
 * defense for the residual password string. `global.gc` only exists with
 * `--expose-gc`; the GC hint is best-effort.
 *
 * ## Vex Studio, and why it comes AFTER the scrub and in this order
 *
 * A lock has to stop queued Studio actions from dispatching. Two steps do that,
 * and neither may move ahead of the scrub:
 *
 *   1. DENY DISPATCH SYNCHRONOUSLY, then advance the durable dispatch
 *      generation. Every pending Studio intent
 *      recorded the generation current at its enqueue, and the dispatch-slot
 *      claim is one statement requiring that value to still be current. Once
 *      this commits, no queued Studio action can take a slot. Before commit,
 *      the transition deny blocks both signing and non-signing mutations.
 *   2. REFUSE THE PENDING INTENTS DURABLY, which is what releases the blocked
 *      MCP calls with an honest answer. It runs second because a waiter must
 *      never be released while its row could still be dispatched.
 *
 * A database failure in either step is logged and never thrown past the scrub.
 * The transition stays denied, and the bounded recovery owner retries the
 * generation and exact typed refusal write without reopening Studio.
 */
export async function lockSecretSession(
  cause: SecretSessionLockCause = "lock",
): Promise<void> {
  // FIRST and synchronous. Secret scrubbing revokes signing, but Studio also
  // exports non-signing mutations. This transition flag is what denies those
  // while provider-cache invalidation and the durable generation advance are
  // still pending.
  beginStudioSessionTransition();
  // Written with the generation advance below. If the process stops after the
  // fence commits but before the sweep finishes, startup still knows both that
  // a sweep is owed and the trusted cause it must write.
  retainPendingRefusalCause(cause);
  scrubUnlockedRuntime();
  // STEP 2, SYNCHRONOUS, and BEFORE the first await. ADMISSION closes and
  // every registered socket is destroyed with the trusted cause
  // `lock`, which is what each blocked MCP call's abort chain will report and
  // what the broker writes into `approval_intents.refusal_reason` - the same
  // reason the global refusal pass below uses, so their CAS race cannot settle
  // a row with a misleading cause. It runs here rather than after the advance
  // because the generation advance must NOT wait on per-connection network
  // teardown: the advance is the fence, and a fence delayed behind a peer's
  // FIN is a fence that is down for as long as that peer is slow.
  lockStudioMcpHost(cause);
  await invalidateProviderCache();
  await advanceStudioDispatchGenerationSafely("lock");
  await refuseStudioIntentsSafely(cause);
  if (typeof global.gc === "function") global.gc();
}

/**
 * Durably refuse every pending Studio intent, never throwing. Dynamic import
 * for the boundary reason above; the refusal owner is
 * `main/studio/approval-refusals.ts`.
 */
async function refuseStudioIntentsSafely(
  cause: SecretSessionLockCause,
): Promise<void> {
  // Register the obligation before the dynamic import can await or fail. A
  // later unlock may prove a fresh generation, but it cannot reopen Studio
  // until this exact cause has been written durably by a successful sweep.
  const effectiveCause = retainPendingRefusalCause(cause);
  try {
    const { refuseAllPendingStudioIntents } = await import(
      "../studio/approval-refusals.js"
    );
    const refused = await refuseAllPendingStudioIntents(effectiveCause);
    if (refused === null) {
      log.warn("[secrets-session] studio refusal on lock could not run");
      ensureStudioRecoveryRetry();
      return;
    }
    clearPendingRefusalCause(effectiveCause);
    stopStudioRecoveryWhenClear();
    reopenStudioHostIfSafe();
  } catch (err) {
    log.warn("[secrets-session] studio refusal on lock failed", err);
    ensureStudioRecoveryRetry();
  }
}

/**
 * Adopt a master password as the unlocked session AFTER an external mutation
 * swapped the on-disk vault file (C2 archive restore). The restore primitive
 * has already written the new `secrets.vault.json`; this refreshes
 * `process.env` from that RESTORED vault and marks the session unlocked with
 * the supplied password — the same in-memory state `unlockSecretSession`
 * establishes, but WITHOUT re-running `unlockSecretVault` first (the caller
 * already proved the password decrypts the restored vault by completing the
 * restore). Throws `LocalSecretVaultError` if the restored vault cannot be
 * read with `password`; callers map it through `mapWalletEngineError` /
 * `toPublicError`. NEVER logs the password.
 */
export async function adoptUnlockedPassword(password: string): Promise<void> {
  // The vault file was swapped underneath the session: start from no cache.
  dropVaultDerivedKeys();
  await applyUnlockedRuntime(password, sessionEpoch, AUTHENTICATION_VAULT_OPTIONS);
  unlockedMasterPassword = password;
  stripManagedSecretsFromDotenvFile(ENV_FILE);
  emitSecretSessionLifecycle("unlocked");
  // A restore leaves the session unlocked, so admission belongs open again.
  reopenStudioHostIfSafe();
}

export function requireUnlockedMasterPassword(): Result<string> {
  if (unlockedMasterPassword === null) return lockedSessionError();
  if (passwordChangeWindow !== null) return passwordChangeBusyError();
  if (recoveryHold) return recoveryPendingError();
  return ok(unlockedMasterPassword);
}

/**
 * Open the vault with a password the recovery code unsealed, held (see
 * RECOVERY HOLD above): the same unlock a typed password makes, with the hold
 * set first and cleared again if the unlock fails. The password is never
 * returned, logged or kept anywhere but the session.
 */
export async function unlockSecretSessionForRecovery(
  password: string,
): Promise<Result<{ readonly unlocked: true }>> {
  if (unlockedMasterPassword !== null) {
    return err({
      code: "permissions.denied",
      domain: "wallet",
      message: "Vex is already unlocked.",
      retryable: false,
      userActionable: true,
      redacted: true,
      correlationId: SESSION_LOCAL_CORRELATION_ID,
    });
  }
  recoveryHold = true;
  const result = await unlockSecretSession(password);
  if (result.ok && unlockedMasterPassword !== null) return result;
  // A failed unlock must not leave a recovered session open without its hold.
  if (unlockedMasterPassword !== null) await lockSecretSession();
  recoveryHold = false;
  return result.ok ? lockedSessionError() : result;
}

/** Is the session unlocked and held for a new password (the recovery hold)? */
export function isRecoveryHoldActive(): boolean {
  return recoveryHold && unlockedMasterPassword !== null;
}

/**
 * The password the held session opened with, for the one path that replaces
 * it (`password-change.ts`, the recovered change). `null` unless the hold is
 * set and the session unlocked. Never logged, never returned over IPC.
 */
export function recoveryHeldPassword(): string | null {
  return recoveryHold ? unlockedMasterPassword : null;
}

/**
 * End the hold once the new password is the session's own: the signing
 * chokepoint opens with it, and Studio admission opens if it is safe to.
 */
export function releaseRecoveryHold(): void {
  if (!recoveryHold) return;
  recoveryHold = false;
  reopenStudioHostIfSafe();
}

export function isPasswordChangeInProgress(): boolean {
  return passwordChangeWindow !== null;
}

/**
 * The open password-change window. `adopt` makes the new password the
 * session's own; `close` leaves the held password as it was. Either closes
 * the window, once.
 */
export interface PasswordChangeWindow {
  /**
   * Hold `newPassword` from now on: the session stays unlocked, the cached
   * derived vault keys (bound to the old salts and password) are dropped.
   * Returns `false`, holding nothing, when the session was locked meanwhile
   * (the files are re-sealed all the same; the next unlock uses the new one).
   */
  readonly adopt: (newPassword: string) => boolean;
  readonly close: () => void;
}

/**
 * Open the window. `null` while locked or while another change holds it.
 * The caller already holds the wallet lock and the signing lock.
 */
export function openPasswordChangeWindow(): PasswordChangeWindow | null {
  if (unlockedMasterPassword === null || passwordChangeWindow !== null) return null;
  const epoch = sessionEpoch;
  let settle: () => void = () => undefined;
  const window = new Promise<void>((resolve) => {
    settle = resolve;
  });
  passwordChangeWindow = window;
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    if (passwordChangeWindow === window) passwordChangeWindow = null;
    settle();
  };
  return {
    adopt: (newPassword) => {
      if (closed) return false;
      // The cached keys belong to the old password and the old salts.
      dropVaultDerivedKeys();
      const stillUnlocked = epoch === sessionEpoch && unlockedMasterPassword !== null;
      if (stillUnlocked) {
        unlockedMasterPassword = newPassword;
        passwordGeneration += 1;
      }
      close();
      return stillUnlocked;
    },
    close,
  };
}

/** Wait for an open password-change window to close. Resolves at once when none is open. */
async function passwordChangeSettled(): Promise<void> {
  while (passwordChangeWindow !== null) await passwordChangeWindow;
}

export async function writeUnlockedSecrets(
  updates: Partial<Record<VaultSecretKey, string | null>>,
): Promise<Result<void>> {
  const passwordResult = requireUnlockedMasterPassword();
  if (!passwordResult.ok) return passwordResult;

  const generation = passwordGeneration;
  try {
    const epoch = sessionEpoch;
    await writeSecretVaultSecrets(
      passwordResult.data,
      updates,
      unlockedSessionVaultOptions("secrets_write"),
    );
    await applyUnlockedRuntime(
      passwordResult.data,
      epoch,
      unlockedSessionVaultOptions("runtime_env"),
    );
    stripManagedSecretsFromDotenvFile(ENV_FILE);
    return ok(undefined);
  } catch (cause) {
    if (generation !== passwordGeneration) return passwordChangeBusyError();
    return toPublicError(cause);
  }
}

/**
 * Read ONE stored secret from the unlocked vault, main-process only.
 *
 * Lives here because this module already owns the vault session (write +
 * presence); a second read path elsewhere would be a second place to get the
 * lock/scrub discipline wrong. `ok(null)` means "vault readable, this key is
 * not set" — distinct from a locked/corrupt vault, which returns the mapped
 * error so the caller can surface the real reason.
 *
 * The returned value is a SECRET. It must never be logged, echoed into an
 * error message, or returned across IPC — the only sanctioned use is handing
 * it to a main-side verifier/writer.
 */
export async function readUnlockedSecret(
  key: VaultSecretKey,
): Promise<Result<string | null>> {
  const passwordResult = requireUnlockedMasterPassword();
  if (!passwordResult.ok) return passwordResult;

  const generation = passwordGeneration;
  try {
    const epoch = sessionEpoch;
    const contents = await unlockSecretVault(
      passwordResult.data,
      unlockedSessionVaultOptions("secret_read"),
    );
    // Never hand a secret out of a session that was locked mid-read.
    assertSessionEpoch(epoch);
    const value = contents.secrets[key];
    return ok(typeof value === "string" && value.length > 0 ? value : null);
  } catch (cause) {
    if (generation !== passwordGeneration) return passwordChangeBusyError();
    return toPublicError(cause);
  }
}

export async function getUnlockedSecretPresence(): Promise<SecretPresence> {
  // A change in progress re-seals the vault under this read: wait for it, so
  // the probe opens the finished file with the password the session holds.
  await passwordChangeSettled();
  const status = getSecretSessionStatus();
  const secrets: Partial<Record<VaultSecretKey, boolean>> = {};
  if (!status.vaultConfigured || unlockedMasterPassword === null) {
    return { ...status, secrets };
  }

  const epoch = sessionEpoch;
  const generation = passwordGeneration;
  try {
    const contents = await unlockSecretVault(
      unlockedMasterPassword,
      unlockedSessionVaultOptions("secret_presence"),
    );
    if (epoch !== sessionEpoch) {
      // Locked while the probe was reading: report what is true now.
      return { vaultConfigured: status.vaultConfigured, unlocked: false, secrets: {} };
    }
    for (const key of VAULT_SECRET_KEYS) {
      secrets[key] = Boolean(contents.secrets[key]);
    }
    return { ...status, secrets };
  } catch (cause) {
    if (epoch !== sessionEpoch) {
      // The probe failed because a lock already ran; nothing left to relock.
      return { vaultConfigured: status.vaultConfigured, unlocked: false, secrets: {} };
    }
    if (generation !== passwordGeneration) {
      // The password changed while this probe held the old one: ask again
      // with the new one instead of reading the failure as a broken vault.
      return getUnlockedSecretPresence();
    }
    log.warn("[secrets-session] presence probe failed; locking vault", cause);
    // DEFENSIVE RELOCK, through the COMPLETE lock flow.
    //
    // It used to scrub and nothing else, which left the three things a lock
    // exists to do undone: the MCP listener stayed up serving an unusable
    // vault, the dispatch-generation fence never advanced, and every pending
    // Studio intent stayed pending. A vault that cannot be read is exactly the
    // state where those matter most.
    //
    // `lockSecretSession` scrubs and closes the host SYNCHRONOUSLY before its
    // first await, so this getter still returns with the hard guarantee in
    // place; only the provider reset, the fence advance and the durable
    // refusal land on later microtasks, which is the same contract the quit
    // hooks rely on.
    void lockSecretSession();
    return { vaultConfigured: status.vaultConfigured, unlocked: false, secrets: {} };
  }
}
