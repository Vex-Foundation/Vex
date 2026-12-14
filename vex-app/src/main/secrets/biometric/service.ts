/**
 * Unlock with Touch ID / Windows Hello: the state machine.
 *
 * WHAT IT GUARANTEES
 *   - Opt-in. Turning it on needs the vault password, verified by the vault's
 *     own KDF under the unlock throttle, then a touch. Turning it off forgets
 *     everything sealed.
 *   - The OS holds the gate. The password is sealed by the backend
 *     (`backend.ts`) so that only a matching touch opens it; this module never
 *     stores it, logs it, returns it to the renderer or sends it anywhere.
 *   - The password once after each launch. `passwordTypedSinceLaunch` is
 *     memory only; until the person types the password, a touch is not offered.
 *     On macOS the sealed secret is in memory too, so a restart leaves nothing
 *     to open in any case.
 *   - One unlock path. A touch hands the password to `unlockSession`, which is
 *     `unlockSecretSession`, the exact call a typed password makes.
 *   - Fallbacks. Five cancelled or failed touches, or any OS error, pause the
 *     touch until the next typed password. A finger added or removed switches
 *     the feature off and leaves a notice. A sealed password that no longer
 *     opens the vault does the same.
 *
 * THE SILENT TOUCH (macOS, `unlockEmbedded`). The same unlock with the
 * system's own glyph in Vex's window instead of the sheet: the person may
 * touch at any time, or type the password. Its wait is NOT held in the
 * one-at-a-time queue (a glyph can wait for minutes, and the status and the
 * typed-unlock hook must not wait behind it); only its start and its outcome
 * are. `cancelEmbedded` answers the wait at once (the password is about to be
 * used, the lock screen went away) and spends nothing; a cancel of our own is
 * not counted as a failed touch, and a touch that lands as the cancel does
 * opens no session (the password's unlock is the one that runs) but keeps the
 * touch ready. With no embedded view here (an older addon, Windows, a view
 * the system refused), it answers `sheet` and the caller uses `unlock`.
 * A cancel only hides the glyph: the evaluation behind it stays pending and
 * the next start adopts it, so a seal never has two (the addon's ONE
 * EVALUATION PER SEAL). Every attempt logs one line, never a secret: whether
 * it started or adopted the evaluation, how it ended, who cancelled it, and
 * the OS's raw error (`laDomain`, `laCode`), e.g.
 * `[biometric] embedded evaluation=adopted end=cancelled by=os laDomain=com.apple.LocalAuthentication laCode=-4`.
 *
 * THE SILENT CONFIRMATION (macOS, `reauthenticateEmbedded`). The same glyph
 * for "Confirm it's you" (a change that widens spending limits), only from an
 * unlocked, ready session. It shares the one waiting slot and the seal's one
 * evaluation with the lock screen's silent touch, and each attempt says which
 * it is for (`purpose`): a confirmation never replaces the lock screen's
 * touch, a lock answers a confirmation still listening, a cancel or a move
 * that names a purpose leaves the other one alone, and a touch that lands
 * after the vault locked confirms nothing. Where the glyph cannot be shown
 * the sheet stands in, in the same call (`reauthenticate`).
 *
 * WHAT IT DOES NOT TOUCH: approvals, signing, the approval card, its confirm
 * steps or anything in flight. A touch only opens the vault session.
 *
 * The password unlock throttle is not consulted for a touch: the throttle
 * slows password GUESSING, and a touch is not a guess at the password. The
 * touch has its own limits (five here, and the OS's own lockout).
 */

import { err, ok, type Result } from "@shared/ipc/result.js";
import type {
  BiometricAvailability,
  BiometricEmbeddedUnlockResult,
  BiometricEnableResult,
  BiometricKind,
  BiometricNotice,
  BiometricState,
  BiometricUnlockResult,
  BiometricUnlockStatus,
} from "@shared/schemas/biometric-unlock.js";
import type { BiometricBackend, BiometricOutcome, EmbeddedPlace } from "./backend.js";
import type { EmbeddedRect, NativeBiometricStatus } from "./native.js";
import {
  DEFAULT_BIOMETRIC_SETTINGS,
  readBiometricSettings,
  writeBiometricSettings,
  type BiometricSettings,
} from "./settings-file.js";

/** Touches that may fail or be cancelled before the password is required. */
export const BIOMETRIC_MAX_ATTEMPTS = 5;

const CORRELATION_ID = "biometric-unlock";

export type BackendLoad =
  | { readonly ok: true; readonly backend: BiometricBackend }
  | { readonly ok: false; readonly reason: "not_offered" | "not_built" | "load_failed"; readonly kind: BiometricKind | null };

export interface BiometricAuditEvent {
  readonly kind: BiometricKind;
  readonly action: "enabled" | "disabled" | "used_to_unlock";
  readonly actor: "user" | "service";
  readonly reason?: string;
}

export interface BiometricServiceDeps {
  readonly loadBackend: () => BackendLoad;
  /** Electron's `systemPreferences.canPromptTouchID()` on macOS; true elsewhere. */
  readonly canPrompt: () => boolean;
  readonly settingsFile: string;
  readonly isSessionUnlocked: () => boolean;
  /** Throws on a wrong password (the vault's KDF, never a cached key). */
  readonly verifyPassword: (password: string) => Promise<void>;
  readonly isWrongPassword: (cause: unknown) => boolean;
  /** The unlock a typed password makes. */
  readonly unlockSession: (password: string) => Promise<Result<{ readonly unlocked: true }>>;
  readonly throttle: {
    readonly check: () => { readonly allowed: true } | { readonly allowed: false; readonly retryAfterMs: number };
    readonly failure: () => void;
    readonly success: () => void;
  };
  readonly audit: (event: BiometricAuditEvent) => void;
  readonly info: (message: string) => void;
  readonly warn: (message: string) => void;
}

/** Who stopped a waiting silent touch: the lock screen, the window, or main itself. */
export type EmbeddedCancelReason =
  | "renderer"
  | "window_closed"
  | "page_navigated"
  | "renderer_gone"
  | "password_unlock"
  | "superseded"
  | "disable"
  | "replace"
  | "clear"
  | "session_locked"
  | "password_reauth";

/** What a silent touch is for: opening the vault, or confirming a change while it is open. */
export type EmbeddedPurpose = "unlock" | "reauth";

/** A silent touch now waiting; `cancelledBy` once we answered it ourselves. */
interface EmbeddedAttempt {
  cancelledBy: EmbeddedCancelReason | null;
  readonly purpose: EmbeddedPurpose;
}

type Pause = "attempts" | "error" | null;

/**
 * A touch asked for to prove the person is here, not to open the vault (a
 * change that widens what Vex may spend). `verified` only when the OS opened
 * the seal AND the password inside still opens the vault.
 */
export type BiometricReauthOutcome = "verified" | "cancelled" | "failed" | "unavailable";

export interface BiometricUnlockService {
  status(): Promise<BiometricUnlockStatus>;
  enable(password: string): Promise<Result<BiometricEnableResult>>;
  disable(): Promise<BiometricUnlockStatus>;
  unlock(): Promise<Result<BiometricUnlockResult>>;
  /** The silent touch; `place` null (no window to host the glyph) answers `sheet`. */
  unlockEmbedded(place: EmbeddedPlace | null): Promise<Result<BiometricEmbeddedUnlockResult>>;
  /** The waiting glyph follows its cell; with `purpose`, only a glyph for that. */
  moveEmbedded(rect: EmbeddedRect, purpose?: EmbeddedPurpose): void;
  /**
   * The waiting silent touch answers `cancelled`, at once, and its glyph
   * hides; nothing sealed is spent and its evaluation stays for the next start.
   * With `purpose`, only a touch waiting for that purpose is stopped.
   */
  cancelEmbedded(reason: EmbeddedCancelReason, purpose?: EmbeddedPurpose): void;
  /**
   * Re-authentication with a touch, for a change that widens authority. Only
   * while the vault is unlocked and the touch is `ready`; the sealed password
   * is verified by the vault's KDF and sealed again, and never leaves here.
   * Counts toward the same failed-touch pause as an unlock.
   */
  reauthenticate(): Promise<BiometricReauthOutcome>;
  /**
   * The same re-authentication with the silent glyph over `place` and no
   * sheet (macOS). Its wait is outside the queue, like `unlockEmbedded`'s;
   * a cancel of our own answers `cancelled` and counts as no try. `place`
   * null, no embedded view, or a view the system refused: the sheet, in this
   * same call.
   */
  reauthenticateEmbedded(place: EmbeddedPlace | null, cancelMark?: number): Promise<BiometricReauthOutcome>;
  /**
   * How many stops a confirmation's glyph has been sent from outside (the
   * renderer, a password, a lock), waiting or not. A caller reads it when
   * the request arrives and passes it to `reauthenticateEmbedded`: a stop
   * sent after that, even one that found nothing waiting yet, answers the
   * confirmation `cancelled` before any glyph is shown.
   */
  reauthCancelMark(): number;
  noteTypedPasswordUnlock(password: string): Promise<void>;
  replaceSecret(newPassword: string): Promise<void>;
  clearSecret(): Promise<void>;
}

function retryAfterWords(ms: number): string {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.ceil(seconds / 60)}m`;
}

function availabilityOf(probe: NativeBiometricStatus, canPrompt: boolean): BiometricAvailability {
  if (probe.available) return canPrompt ? "available" : "unavailable";
  switch (probe.reason) {
    case "not_enrolled":
      return "not_enrolled";
    case "lockout":
      return "lockout";
    default:
      return "unavailable";
  }
}

export function createBiometricUnlockService(deps: BiometricServiceDeps): BiometricUnlockService {
  let passwordTypedSinceLaunch = false;
  let failures = 0;
  let pause: Pause = null;
  /** One enable, disable, unlock or rearm at a time. */
  let flight: Promise<unknown> = Promise.resolve();
  /** The silent touch now waiting, if any: the lock screen's or a confirmation's. */
  let waiting: EmbeddedAttempt | null = null;
  /** Stops sent for a confirmation from outside, waiting or not (`reauthCancelMark`). */
  let reauthCancels = 0;

  function cancelWaiting(reason: EmbeddedCancelReason, purpose?: EmbeddedPurpose): void {
    if (waiting === null) return;
    if (purpose !== undefined && waiting.purpose !== purpose) return;
    waiting.cancelledBy = reason;
    waiting = null;
    const load = deps.loadBackend();
    if (load.ok) load.backend.embedded?.cancel();
  }

  function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = flight.then(task, task);
    flight = next.catch(() => undefined);
    return next;
  }

  const read = (): Promise<BiometricSettings> => readBiometricSettings(deps.settingsFile);
  const write = (value: BiometricSettings): Promise<void> => writeBiometricSettings(deps.settingsFile, value);

  async function probeOf(backend: BiometricBackend): Promise<NativeBiometricStatus> {
    try {
      return await backend.probe();
    } catch {
      return { available: false, reason: "error", kind: backend.kind, stateHash: null };
    }
  }

  function fingerprintsChanged(settings: BiometricSettings, probe: NativeBiometricStatus): boolean {
    return (
      settings.enabled
      && settings.stateHash !== null
      && probe.stateHash !== null
      && probe.stateHash !== settings.stateHash
    );
  }

  /** The feature switches itself off and owes the person a notice. */
  async function switchOff(backend: BiometricBackend, settings: BiometricSettings, notice: BiometricNotice): Promise<BiometricSettings> {
    cancelWaiting("disable");
    await backend.forget();
    const next: BiometricSettings = { ...DEFAULT_BIOMETRIC_SETTINGS, kind: settings.kind ?? backend.kind, notice };
    await write(next);
    failures = 0;
    pause = null;
    deps.audit({ kind: backend.kind, action: "disabled", actor: "service", reason: notice });
    return next;
  }

  async function statusOf(load: BackendLoad, settings: BiometricSettings): Promise<BiometricUnlockStatus> {
    if (!load.ok) {
      const offered = load.reason !== "not_offered";
      return {
        offered,
        kind: load.kind,
        availability: load.reason === "not_built" ? "needs_installed_app" : "unavailable",
        enabled: offered && settings.enabled,
        state: offered && settings.enabled ? "unavailable" : "off",
        notice: offered ? settings.notice : null,
      };
    }
    const { backend } = load;
    const probe = await probeOf(backend);
    let current = settings;
    if (fingerprintsChanged(current, probe)) current = await switchOff(backend, current, "fingerprints_changed");
    const availability = availabilityOf(probe, deps.canPrompt());
    // No sensor at all: nothing to offer, unless it was on (then say why it stopped).
    const offered = probe.reason !== "no_biometry" || current.enabled;
    let state: BiometricState;
    if (!current.enabled) state = "off";
    else if (availability !== "available") state = "unavailable";
    else if (!passwordTypedSinceLaunch) state = "needs_password";
    else if (pause === "attempts") state = "paused_attempts";
    else if (pause === "error") state = "paused_error";
    else if (!(await backend.armed())) state = "needs_password";
    else state = "ready";
    return {
      offered,
      kind: backend.kind,
      availability,
      enabled: current.enabled,
      state,
      notice: current.notice,
    };
  }

  async function status(): Promise<BiometricUnlockStatus> {
    return statusOf(deps.loadBackend(), await read());
  }

  function lockedError(): Result<never> {
    return err({
      code: "wallet.keystore_locked",
      domain: "wallet",
      message: "Unlock Vex with your master password before changing Touch ID.",
      retryable: false,
      userActionable: true,
      redacted: true,
      correlationId: CORRELATION_ID,
    });
  }

  async function enable(password: string): Promise<Result<BiometricEnableResult>> {
    if (!deps.isSessionUnlocked()) return lockedError();
    const gate = deps.throttle.check();
    if (!gate.allowed) {
      return err({
        code: "secrets.unlock_throttled",
        domain: "wallet",
        message: `Too many failed attempts. Try again in ${retryAfterWords(gate.retryAfterMs)}.`,
        retryable: true,
        userActionable: true,
        redacted: true,
        retryAfterMs: gate.retryAfterMs,
        correlationId: CORRELATION_ID,
      });
    }
    try {
      await deps.verifyPassword(password);
    } catch (cause) {
      if (deps.isWrongPassword(cause)) {
        deps.throttle.failure();
        return err({
          code: "wallet.password_invalid",
          domain: "wallet",
          message: "Master password is incorrect.",
          retryable: true,
          userActionable: true,
          redacted: true,
          correlationId: CORRELATION_ID,
        });
      }
      deps.warn("[biometric] password check failed for a reason other than the password");
      return err({
        code: "wallet.vault_unavailable",
        domain: "wallet",
        message: "Could not check the password. Try again.",
        retryable: true,
        userActionable: true,
        redacted: true,
        correlationId: CORRELATION_ID,
      });
    }
    deps.throttle.success();

    const load = deps.loadBackend();
    const settings = await read();
    if (!load.ok) return ok({ outcome: "failed", status: await statusOf(load, settings) });
    const { backend } = load;
    const probe = await probeOf(backend);
    if (availabilityOf(probe, deps.canPrompt()) !== "available") {
      return ok({ outcome: "failed", status: await statusOf(load, settings) });
    }
    const enrolled = await backend.enroll(password);
    if (!enrolled.ok) {
      await backend.forget();
      const outcome = enrolled.code === "cancelled" || enrolled.code === "failed" ? "cancelled" : "failed";
      if (outcome === "failed") deps.warn(`[biometric] turning on failed code=${enrolled.code}`);
      return ok({ outcome, status: await statusOf(load, settings) });
    }
    const next: BiometricSettings = {
      version: 1,
      enabled: true,
      kind: backend.kind,
      stateHash: probe.stateHash,
      notice: null,
    };
    await write(next);
    passwordTypedSinceLaunch = true;
    failures = 0;
    pause = null;
    deps.audit({ kind: backend.kind, action: "enabled", actor: "user" });
    return ok({ outcome: "enabled", status: await statusOf(load, next) });
  }

  async function disable(): Promise<BiometricUnlockStatus> {
    cancelWaiting("disable");
    const load = deps.loadBackend();
    const settings = await read();
    if (load.ok) await load.backend.forget();
    await write({ ...DEFAULT_BIOMETRIC_SETTINGS, kind: settings.kind });
    failures = 0;
    pause = null;
    if (settings.enabled && load.ok) deps.audit({ kind: load.backend.kind, action: "disabled", actor: "user" });
    return statusOf(load, await read());
  }

  async function unlock(): Promise<Result<BiometricUnlockResult>> {
    const load = deps.loadBackend();
    const settings = await read();
    if (deps.isSessionUnlocked()) return ok({ outcome: "unlocked", status: await statusOf(load, settings) });
    const before = await statusOf(load, settings);
    if (before.state !== "ready" || !load.ok) return ok({ outcome: "fallback", status: before });
    return settle(load, settings, await load.backend.open());
  }

  /** After a touch was asked for: count, pause, switch off or open the session. */
  async function settle(
    load: Extract<BackendLoad, { ok: true }>,
    current: BiometricSettings,
    opened: BiometricOutcome<string>,
  ): Promise<Result<BiometricUnlockResult>> {
    const { backend } = load;
    let settings = current;
    if (!opened.ok) {
      switch (opened.code) {
        case "cancelled":
        case "failed":
          failures += 1;
          if (failures >= BIOMETRIC_MAX_ATTEMPTS) pause = "attempts";
          break;
        case "invalidated":
          settings = await switchOff(backend, settings, "fingerprints_changed");
          break;
        default:
          deps.warn(`[biometric] unlock refused by the OS code=${opened.code}`);
          pause = "error";
      }
      const after = await statusOf(load, settings);
      const outcome = after.state === "ready" ? "cancelled" : "fallback";
      return ok({ outcome, status: after });
    }

    const secret = opened.value;
    const unlocked = await deps.unlockSession(secret);
    if (!unlocked.ok) {
      if (unlocked.error.code === "wallet.password_invalid") {
        settings = await switchOff(backend, settings, "password_changed");
        return ok({ outcome: "fallback", status: await statusOf(load, settings) });
      }
      // The vault could not open for another reason (disk, runtime): keep the
      // touch ready for the next try and report the session's own error.
      backend.rearm(secret);
      return unlocked;
    }
    failures = 0;
    pause = null;
    const rearmed = backend.rearm(secret);
    if (!rearmed.ok) {
      deps.warn(`[biometric] could not seal again after an unlock code=${rearmed.code}`);
      pause = "error";
    }
    deps.audit({ kind: backend.kind, action: "used_to_unlock", actor: "user" });
    return ok({ outcome: "unlocked", status: await statusOf(load, settings) });
  }

  /** Sealed again after a touch; a seal that will not take pauses the touch. */
  function rearmAfter(backend: BiometricBackend, secret: string, what: string): void {
    const rearmed = backend.rearm(secret);
    if (!rearmed.ok) {
      deps.warn(`[biometric] could not seal again after ${what} code=${rearmed.code}`);
      pause = "error";
    }
  }

  /** After a re-authentication touch was asked for: count, pause, switch off or verify. */
  async function settleReauth(
    backend: BiometricBackend,
    settings: BiometricSettings,
    opened: BiometricOutcome<string>,
  ): Promise<BiometricReauthOutcome> {
    if (!opened.ok) {
      switch (opened.code) {
        case "cancelled":
        case "failed":
          failures += 1;
          if (failures >= BIOMETRIC_MAX_ATTEMPTS) pause = "attempts";
          return opened.code;
        case "invalidated":
          await switchOff(backend, settings, "fingerprints_changed");
          return "unavailable";
        default:
          deps.warn(`[biometric] re-authentication refused by the OS code=${opened.code}`);
          pause = "error";
          return "unavailable";
      }
    }
    const secret = opened.value;
    try {
      await deps.verifyPassword(secret);
    } catch (cause) {
      if (deps.isWrongPassword(cause)) {
        // The sealed password no longer opens the vault: the same switch-off
        // an unlock makes, so the next touch is not offered a stale secret.
        await switchOff(backend, settings, "password_changed");
        return "unavailable";
      }
      deps.warn("[biometric] re-authentication could not check the password");
      backend.rearm(secret);
      return "failed";
    }
    failures = 0;
    pause = null;
    rearmAfter(backend, secret, "a re-authentication");
    return "verified";
  }

  async function reauthenticate(): Promise<BiometricReauthOutcome> {
    const load = deps.loadBackend();
    const settings = await read();
    // Only from an unlocked session: the lock screen's own touch is the
    // unlock, and its silent glyph must never share a seal with this sheet.
    if (!deps.isSessionUnlocked()) return "unavailable";
    const before = await statusOf(load, settings);
    if (before.state !== "ready" || !load.ok) return "unavailable";
    const { backend } = load;
    // A glyph's evaluation is still pending on this seal (one a cancel hid):
    // the sheet would be a second one, which the addon refuses. Nothing is
    // asked and nothing counts.
    if (waiting !== null || backend.embedded?.pending() === true) {
      deps.warn("[biometric] re-authentication sheet not shown: a silent touch holds the seal");
      return "unavailable";
    }
    return settleReauth(backend, settings, await backend.open());
  }

  /** The silent confirmation: started under the queue, its wait outside it. */
  async function reauthenticateEmbedded(place: EmbeddedPlace | null, cancelMark?: number): Promise<BiometricReauthOutcome> {
    type Started =
      | { readonly answer: BiometricReauthOutcome }
      | { readonly sheet: true }
      | {
          readonly attempt: EmbeddedAttempt;
          readonly evaluation: "started" | "adopted";
          readonly backend: BiometricBackend;
          readonly opening: Promise<BiometricOutcome<string>>;
        };
    const started = await serial(async (): Promise<Started> => {
      const load = deps.loadBackend();
      const settings = await read();
      if (!deps.isSessionUnlocked()) return { answer: "unavailable" };
      const before = await statusOf(load, settings);
      if (before.state !== "ready" || !load.ok) return { answer: "unavailable" };
      const embedded = load.backend.embedded;
      if (embedded === undefined || place === null) return { sheet: true };
      // Never the lock screen's touch: it cannot be listening while the vault
      // is open, and if it ever were, this waits its turn instead of taking it.
      if (waiting !== null && waiting.purpose !== "reauth") return { answer: "unavailable" };
      // Stopped after it was asked for but before it could listen (a
      // password, a Cancel, a lock): no glyph, and it counts as no try.
      // Checked here, after the reads above, so a stop during them counts.
      if (cancelMark !== undefined && cancelMark !== reauthCancels) {
        deps.info("[biometric] embedded for=reauth evaluation=none end=cancelled by=before_start");
        return { answer: "cancelled" };
      }
      // A newer request (a press on the key, a remount) replaces an older one.
      cancelWaiting("superseded", "reauth");
      const attempt: EmbeddedAttempt = { cancelledBy: null, purpose: "reauth" };
      waiting = attempt;
      // Read before the open: a pending evaluation (one a cancel hid) is
      // adopted, never doubled.
      const evaluation = embedded.pending() ? "adopted" : "started";
      return { attempt, evaluation, backend: load.backend, opening: embedded.open(place) };
    });
    if ("answer" in started) return started.answer;
    if ("sheet" in started) return serial(reauthenticate);
    const { attempt, backend } = started;
    const opened = await started.opening;
    if (waiting === attempt) waiting = null;
    const detail = opened.ok ? undefined : opened.detail;
    deps.info(
      `[biometric] embedded for=reauth evaluation=${started.evaluation} end=${opened.ok ? "ok" : opened.code}`
        + ` by=${attempt.cancelledBy ?? (opened.ok ? "none" : "os")}`
        + ` laDomain=${detail?.laDomain ?? "none"} laCode=${detail === undefined ? "none" : String(detail.laCode)}`,
    );
    const settled = await serial(async (): Promise<BiometricReauthOutcome | "sheet"> => {
      const settings = await read();
      if (attempt.cancelledBy !== null) {
        // Our own cancel: not a failed touch. A touch that landed just as the
        // cancel did confirms nothing (the password is the one that counts)
        // and is sealed again.
        if (opened.ok) rearmAfter(backend, opened.value, "a cancelled re-authentication");
        return "cancelled";
      }
      if (!opened.ok && opened.code === "embedded_unavailable") return "sheet";
      if (!deps.isSessionUnlocked()) {
        // The vault locked while the glyph listened: a confirmation needs an
        // open session, so the touch confirms nothing and the seal is kept
        // for the lock screen.
        if (opened.ok) rearmAfter(backend, opened.value, "a re-authentication the lock overtook");
        return "unavailable";
      }
      return settleReauth(backend, settings, opened);
    });
    return settled === "sheet" ? serial(reauthenticate) : settled;
  }

  /** Starts the silent touch under the queue; the wait itself is outside it. */
  async function unlockEmbedded(place: EmbeddedPlace | null): Promise<Result<BiometricEmbeddedUnlockResult>> {
    type Started =
      | { readonly answer: Result<BiometricEmbeddedUnlockResult> }
      | {
          readonly attempt: EmbeddedAttempt;
          readonly evaluation: "started" | "adopted";
          readonly load: Extract<BackendLoad, { ok: true }>;
          readonly opening: Promise<BiometricOutcome<string>>;
        };
    const started = await serial(async (): Promise<Started> => {
      const load = deps.loadBackend();
      const settings = await read();
      if (deps.isSessionUnlocked()) {
        return { answer: ok({ outcome: "unlocked", status: await statusOf(load, settings) }) };
      }
      const before = await statusOf(load, settings);
      if (before.state !== "ready" || !load.ok) {
        return { answer: ok({ outcome: "fallback", status: before }) };
      }
      const embedded = load.backend.embedded;
      if (embedded === undefined || place === null) {
        return { answer: ok({ outcome: "sheet", status: before }) };
      }
      // A newer request (a click on the glyph, a remount) replaces an older
      // one, and a confirmation still listening is over: the vault is locked.
      cancelWaiting(waiting?.purpose === "reauth" ? "session_locked" : "superseded");
      const attempt: EmbeddedAttempt = { cancelledBy: null, purpose: "unlock" };
      waiting = attempt;
      // Read before the open: a pending evaluation (one a cancel hid) is
      // adopted, never doubled.
      const evaluation = embedded.pending() ? "adopted" : "started";
      // Wrapped, so the queue is released without waiting for the touch.
      return { attempt, evaluation, load, opening: embedded.open(place) };
    });
    if ("answer" in started) return started.answer;
    const { attempt, load } = started;
    const opened = await started.opening;
    if (waiting === attempt) waiting = null;
    const detail = opened.ok ? undefined : opened.detail;
    deps.info(
      `[biometric] embedded evaluation=${started.evaluation} end=${opened.ok ? "ok" : opened.code}`
        + ` by=${attempt.cancelledBy ?? (opened.ok ? "none" : "os")}`
        + ` laDomain=${detail?.laDomain ?? "none"} laCode=${detail === undefined ? "none" : String(detail.laCode)}`,
    );
    return serial(async () => {
      const settings = await read();
      if (attempt.cancelledBy !== null) {
        // Our own cancel: not a failed touch. A touch that landed just as the
        // cancel did opens no session (the password's unlock runs instead)
        // and is sealed again for the next lock.
        if (opened.ok) load.backend.rearm(opened.value);
        return ok({ outcome: "cancelled", status: await statusOf(load, settings) });
      }
      if (!opened.ok && opened.code === "embedded_unavailable") {
        return ok({ outcome: "sheet", status: await statusOf(load, settings) });
      }
      if (opened.ok && deps.isSessionUnlocked()) {
        load.backend.rearm(opened.value);
        return ok({ outcome: "unlocked", status: await statusOf(load, settings) });
      }
      return settle(load, settings, opened);
    });
  }

  function moveEmbedded(rect: EmbeddedRect, purpose?: EmbeddedPurpose): void {
    if (waiting === null) return;
    if (purpose !== undefined && waiting.purpose !== purpose) return;
    const load = deps.loadBackend();
    if (load.ok) load.backend.embedded?.move(rect);
  }

  /** The seal half of the typed-unlock hook; the flags are set before it queues. */
  async function rearmAfterTypedUnlock(password: string): Promise<void> {
    const settings = await read();
    if (!settings.enabled) return;
    const load = deps.loadBackend();
    if (!load.ok) return;
    const probe = await probeOf(load.backend);
    if (fingerprintsChanged(settings, probe)) {
      await switchOff(load.backend, settings, "fingerprints_changed");
      return;
    }
    if (availabilityOf(probe, deps.canPrompt()) !== "available") return;
    const rearmed = load.backend.rearm(password);
    if (!rearmed.ok) {
      deps.warn(`[biometric] could not seal after a password unlock code=${rearmed.code}`);
      pause = "error";
    }
  }

  async function replaceSecret(newPassword: string): Promise<void> {
    const settings = await read();
    if (!settings.enabled) return;
    const load = deps.loadBackend();
    if (!load.ok) return;
    cancelWaiting("replace");
    const replaced = await load.backend.replace(newPassword);
    if (!replaced.ok) await switchOff(load.backend, settings, "password_changed");
  }

  async function clearSecret(): Promise<void> {
    cancelWaiting("clear");
    const load = deps.loadBackend();
    if (load.ok) await load.backend.forget();
    await write(DEFAULT_BIOMETRIC_SETTINGS);
    failures = 0;
    pause = null;
  }

  return {
    status: () => serial(status),
    enable: (password) => serial(() => enable(password)),
    disable: () => serial(disable),
    unlock: () => serial(unlock),
    unlockEmbedded,
    moveEmbedded,
    cancelEmbedded: (reason, purpose) => {
      if (purpose !== "unlock") reauthCancels += 1;
      cancelWaiting(reason, purpose);
    },
    reauthCancelMark: () => reauthCancels,
    reauthenticate: () => serial(reauthenticate),
    reauthenticateEmbedded,
    noteTypedPasswordUnlock: (password) => {
      // At once, not behind a touch that may still be on screen: the password
      // was typed, so the restart policy is met and any pause is over, and a
      // glyph still listening is answered before the seal is replaced.
      cancelWaiting("password_unlock");
      passwordTypedSinceLaunch = true;
      failures = 0;
      pause = null;
      return serial(() => rearmAfterTypedUnlock(password));
    },
    replaceSecret: (newPassword) => serial(() => replaceSecret(newPassword)),
    clearSecret: () => serial(clearSecret),
  };
}
