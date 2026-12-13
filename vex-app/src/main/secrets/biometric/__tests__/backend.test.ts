/**
 * The two backends over fake addons: what each holds, where, and for how long.
 * macOS must keep everything in memory and spend a seal on every open;
 * Windows must keep exactly one owner-only record file and drop it with the
 * Hello credential.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { macBackend, TOUCH_ID_REASON, winBackend } from "../backend.js";
import type { MacBiometricAddon, NativeBiometricStatus, SealedHandle, WinBiometricAddon } from "../native.js";

const SECRET = "vault password SENTINEL-91bd";

function codedError(code: string): Error {
  return Object.assign(new Error("refused"), { code });
}

interface FakeMac {
  readonly addon: MacBiometricAddon;
  readonly live: Set<SealedHandle>;
  readonly reasons: string[];
  refuse: string | null;
}

function fakeMacAddon(): FakeMac {
  const live = new Set<SealedHandle>();
  const secrets = new WeakMap<SealedHandle, string>();
  const reasons: string[] = [];
  const state: FakeMac = {
    live,
    reasons,
    refuse: null,
    addon: {
      platform: "darwin",
      status: (): NativeBiometricStatus => ({ available: true, reason: null, kind: "touch_id", stateHash: null }),
      seal: (secret, reason) => {
        reasons.push(reason);
        const handle: SealedHandle = Object.freeze(Object.create(null));
        live.add(handle);
        secrets.set(handle, secret);
        return handle;
      },
      unseal: async (handle) => {
        if (state.refuse !== null) throw codedError(state.refuse);
        const secret = secrets.get(handle);
        if (!live.has(handle) || secret === undefined) throw codedError("invalid_argument");
        // A success consumes the seal, as the native side does.
        live.delete(handle);
        return secret;
      },
      discard: (handle) => {
        live.delete(handle);
      },
    },
  };
  return state;
}

describe("macOS backend (Secure Enclave, memory only)", () => {
  it("turning on seals, proves a touch opens it, and seals again", async () => {
    const mac = fakeMacAddon();
    const backend = macBackend(mac.addon);
    const enrolled = await backend.enroll(SECRET);
    expect(enrolled.ok).toBe(true);
    expect(mac.reasons).toEqual([TOUCH_ID_REASON, TOUCH_ID_REASON]);
    expect(mac.live.size).toBe(1);
    expect(await backend.armed()).toBe(true);
  });

  it("drops the seal when the enrolment touch is cancelled", async () => {
    const mac = fakeMacAddon();
    mac.refuse = "cancelled";
    const backend = macBackend(mac.addon);
    const enrolled = await backend.enroll(SECRET);
    expect(enrolled).toEqual({ ok: false, code: "cancelled" });
    expect(mac.live.size).toBe(0);
    expect(await backend.armed()).toBe(false);
  });

  it("spends a seal on every successful open: a second open needs a new seal", async () => {
    const mac = fakeMacAddon();
    const backend = macBackend(mac.addon);
    backend.rearm(SECRET);
    expect(await backend.open()).toEqual({ ok: true, value: SECRET });
    expect(await backend.armed()).toBe(false);
    expect(await backend.open()).toEqual({ ok: false, code: "unavailable" });
  });

  it("keeps the seal after a refused touch so the person can try again", async () => {
    const mac = fakeMacAddon();
    const backend = macBackend(mac.addon);
    backend.rearm(SECRET);
    mac.refuse = "failed";
    expect(await backend.open()).toEqual({ ok: false, code: "failed" });
    mac.refuse = null;
    expect(await backend.open()).toEqual({ ok: true, value: SECRET });
  });

  it("re-sealing discards the previous key, and forget leaves nothing", async () => {
    const mac = fakeMacAddon();
    const backend = macBackend(mac.addon);
    backend.rearm(SECRET);
    backend.rearm(`${SECRET}-2`);
    expect(mac.live.size).toBe(1);
    await backend.forget();
    expect(mac.live.size).toBe(0);
  });

  it("maps an unknown native failure to error", async () => {
    const mac = fakeMacAddon();
    const backend = macBackend(mac.addon);
    backend.rearm(SECRET);
    mac.refuse = "something new";
    expect(await backend.open()).toEqual({ ok: false, code: "error" });
  });

  it("replace seals the new password only when something was sealed", async () => {
    const mac = fakeMacAddon();
    const backend = macBackend(mac.addon);
    expect((await backend.replace("next password 1")).ok).toBe(true);
    expect(mac.live.size).toBe(0);
    backend.rearm(SECRET);
    await backend.replace("next password 1");
    expect(await backend.open()).toEqual({ ok: true, value: "next password 1" });
  });
});

describe("Windows backend (Windows Hello record)", () => {
  let dir: string;
  let recordFile: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), "vex-hello-"));
    recordFile = path.join(dir, "biometric-unlock.win.bin");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function fakeWinAddon(): { addon: WinBiometricAddon; removed: number; refuse: string | null } {
    const state = {
      removed: 0,
      refuse: null as string | null,
      addon: {
        platform: "win32" as const,
        status: async (): Promise<NativeBiometricStatus> => ({ available: true, reason: null, kind: "windows_hello", stateHash: null }),
        // Stands in for DPAPI(AES-GCM(secret)): opaque bytes, never the secret.
        enroll: async (secret: string) => Uint8Array.from(Buffer.from(`sealed:${secret.length}`)),
        unseal: async (record: Uint8Array) => {
          if (state.refuse !== null) throw codedError(state.refuse);
          return Buffer.from(record).toString().startsWith("sealed:") ? SECRET : "";
        },
        remove: async () => {
          state.removed += 1;
        },
      },
    };
    return state;
  }

  it("turning on writes one owner-only record that does not hold the password", async () => {
    const win = fakeWinAddon();
    const backend = winBackend(win.addon, recordFile);
    expect((await backend.enroll(SECRET)).ok).toBe(true);
    expect(existsSync(recordFile)).toBe(true);
    expect(readFileSync(recordFile, "utf8")).not.toContain("SENTINEL");
    if (process.platform !== "win32") expect(statSync(recordFile).mode & 0o777).toBe(0o600);
    expect(await backend.armed()).toBe(true);
  });

  it("opening asks the addon (Hello) every time and keeps the record", async () => {
    const win = fakeWinAddon();
    const backend = winBackend(win.addon, recordFile);
    await backend.enroll(SECRET);
    expect(await backend.open()).toEqual({ ok: true, value: SECRET });
    expect(await backend.open()).toEqual({ ok: true, value: SECRET });
    win.refuse = "cancelled";
    expect(await backend.open()).toEqual({ ok: false, code: "cancelled" });
  });

  it("an unlock does not rewrite the record (no Hello prompt after a typed password)", async () => {
    const win = fakeWinAddon();
    const backend = winBackend(win.addon, recordFile);
    expect(backend.rearm(SECRET)).toEqual({ ok: true, value: undefined });
    expect(existsSync(recordFile)).toBe(false);
  });

  it("a missing record reads as invalidated, and forget removes the file and the credential", async () => {
    const win = fakeWinAddon();
    const backend = winBackend(win.addon, recordFile);
    expect(await backend.open()).toEqual({ ok: false, code: "invalidated" });
    await backend.enroll(SECRET);
    await backend.forget();
    expect(existsSync(recordFile)).toBe(false);
    expect(win.removed).toBe(1);
  });
});
