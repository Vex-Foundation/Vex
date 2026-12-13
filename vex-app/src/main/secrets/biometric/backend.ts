/**
 * One interface over the two OS mechanisms, so the unlock service holds no
 * platform branch.
 *
 * macOS (Touch ID): the sealed secret lives ONLY in this process. Each seal
 * is a fresh non-permanent Secure Enclave key plus its ECIES ciphertext; a
 * successful open consumes it (the native side drops the key and its spent
 * authentication context), and the service seals again from the password it
 * got back. An open is either the system sheet (`open`) or, silently, the
 * system's glyph in Vex's own window (`embedded.open`); a cancelled embedded
 * open spends nothing. Nothing reaches disk. A restart leaves nothing to open, which is
 * the approved "password once after each launch" policy by construction.
 *
 * Windows (Windows Hello): turning the feature on creates a Hello key
 * credential and writes ONE file, the record from `enroll`: AES-256-GCM
 * ciphertext of the password under a key derived from a Hello signature,
 * wrapped with DPAPI for this Windows user. Opening needs a fresh Hello
 * signature, which Windows makes only after Hello verifies the person. The
 * restart policy is the service's in-memory flag.
 */

import { promises as fs } from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import type { BiometricKind } from "@shared/schemas/biometric-unlock.js";
import {
  nativeCodeOf,
  nativeDetailOf,
  type BiometricNativeCode,
  type EmbeddedRect,
  type MacBiometricAddon,
  type NativeBiometricStatus,
  type NativeErrorDetail,
  type SealedHandle,
  type WinBiometricAddon,
} from "./native.js";

export type BiometricOutcome<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly code: BiometricNativeCode;
      /** The OS's own error behind the code, for the log (macOS embedded opens). */
      readonly detail?: NativeErrorDetail;
    };

export interface BiometricBackend {
  readonly kind: BiometricKind;
  probe(): Promise<NativeBiometricStatus>;
  /**
   * Turning on. Leaves the secret sealed and proves the person can open it:
   * on macOS a seal (no prompt) then an open (the touch), on Windows the Hello
   * credential's creation and first signature (Hello asks).
   */
  enroll(secret: string): Promise<BiometricOutcome<void>>;
  /** After a successful unlock: keep the secret ready for the next lock. Never prompts. */
  rearm(secret: string): BiometricOutcome<void>;
  /** A password change: seal the new password (Windows Hello asks again). */
  replace(secret: string): Promise<BiometricOutcome<void>>;
  /** Is anything sealed that a touch could open? */
  armed(): Promise<boolean>;
  /** Open with a touch. */
  open(): Promise<BiometricOutcome<string>>;
  /** Drop everything this backend holds, in memory and on the OS side. */
  forget(): Promise<void>;
  /**
   * macOS only, when the addon has it: the silent touch. Opens like `open`,
   * with the system's own glyph in the window instead of the sheet.
   */
  readonly embedded?: EmbeddedBiometrics;
}

/** The window the embedded glyph lives in, and where in it. */
export interface EmbeddedPlace {
  /** `BrowserWindow.getNativeWindowHandle()`: the content NSView. */
  readonly contentView: Buffer;
  readonly rect: EmbeddedRect;
}

export interface EmbeddedBiometrics {
  /**
   * `embedded_unavailable` when the view cannot be used: the sheet stands in.
   * Adopts the seal's pending evaluation when there is one (see `pending`).
   */
  open(place: EmbeddedPlace): Promise<BiometricOutcome<string>>;
  move(rect: EmbeddedRect): void;
  /** The waiting open answers `cancelled` and the glyph hides; nothing sealed is spent. */
  cancel(): void;
  /**
   * True while the seal has an evaluation pending (one a cancel hid): the next
   * `open` adopts it instead of starting another. False when the addon cannot say.
   */
  pending(): boolean;
}

/** The wording the system sheet shows: "<App> is trying to unlock your vault." */
export const TOUCH_ID_REASON = "unlock your vault";

export function macBackend(addon: MacBiometricAddon): BiometricBackend {
  let sealed: SealedHandle | null = null;

  const drop = (): void => {
    if (sealed !== null) addon.discard(sealed);
    sealed = null;
  };

  const seal = (secret: string): BiometricOutcome<void> => {
    drop();
    try {
      sealed = addon.seal(secret, TOUCH_ID_REASON);
      return { ok: true, value: undefined };
    } catch (cause) {
      return { ok: false, code: nativeCodeOf(cause) };
    }
  };

  const openWith = async (unseal: (handle: SealedHandle) => Promise<string>): Promise<BiometricOutcome<string>> => {
    if (sealed === null) return { ok: false, code: "unavailable" };
    const handle = sealed;
    try {
      const secret = await unseal(handle);
      // Consumed natively; never open the same seal twice.
      if (sealed === handle) sealed = null;
      return { ok: true, value: secret };
    } catch (cause) {
      const detail = nativeDetailOf(cause);
      return { ok: false, code: nativeCodeOf(cause), ...(detail !== null && { detail }) };
    }
  };
  const open = (): Promise<BiometricOutcome<string>> => openWith((handle) => addon.unseal(handle));

  const { unsealEmbedded, moveEmbedded, cancelEmbedded, embeddedPending } = addon;
  const embedded: EmbeddedBiometrics | undefined =
    unsealEmbedded === undefined || moveEmbedded === undefined || cancelEmbedded === undefined
      ? undefined
      : {
          open: (place) => openWith((handle) => unsealEmbedded.call(addon, handle, place.contentView, place.rect)),
          move: (rect) => moveEmbedded.call(addon, rect),
          cancel: () => cancelEmbedded.call(addon),
          pending: () => sealed !== null && embeddedPending !== undefined && embeddedPending.call(addon, sealed),
        };

  return {
    kind: "touch_id",
    probe: async () => addon.status(),
    enroll: async (secret) => {
      const sealedNow = seal(secret);
      if (!sealedNow.ok) return sealedNow;
      const opened = await open();
      if (!opened.ok) {
        drop();
        return opened;
      }
      // The touch spent that seal: seal again for the next lock.
      return seal(opened.value);
    },
    rearm: seal,
    replace: async (secret) => (sealed === null ? { ok: true, value: undefined } : seal(secret)),
    armed: async () => sealed !== null,
    open,
    forget: async () => {
      drop();
    },
    ...(embedded !== undefined && { embedded }),
  };
}

export function winBackend(addon: WinBiometricAddon, recordFile: string): BiometricBackend {
  const writeRecord = async (record: Uint8Array): Promise<void> => {
    await fs.mkdir(path.dirname(recordFile), { recursive: true });
    const tmp = `${recordFile}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
    try {
      await fs.writeFile(tmp, record, { mode: 0o600 });
      await fs.rename(tmp, recordFile);
    } catch (cause) {
      await fs.unlink(tmp).catch(() => undefined);
      throw cause;
    }
  };

  const readRecord = async (): Promise<Uint8Array | null> => {
    try {
      return await fs.readFile(recordFile);
    } catch {
      return null;
    }
  };

  const enroll = async (secret: string): Promise<BiometricOutcome<void>> => {
    let record: Uint8Array;
    try {
      record = await addon.enroll(secret);
    } catch (cause) {
      return { ok: false, code: nativeCodeOf(cause) };
    }
    try {
      await writeRecord(record);
      return { ok: true, value: undefined };
    } catch {
      return { ok: false, code: "error" };
    }
  };

  return {
    kind: "windows_hello",
    probe: () => addon.status(),
    enroll,
    // The record already holds the password; an unlock changes nothing.
    rearm: () => ({ ok: true, value: undefined }),
    replace: enroll,
    armed: async () => (await readRecord()) !== null,
    open: async () => {
      const record = await readRecord();
      if (record === null) return { ok: false, code: "invalidated" };
      try {
        return { ok: true, value: await addon.unseal(record) };
      } catch (cause) {
        return { ok: false, code: nativeCodeOf(cause) };
      }
    },
    forget: async () => {
      await fs.rm(recordFile, { force: true }).catch(() => undefined);
      await addon.remove().catch(() => undefined);
    },
  };
}
