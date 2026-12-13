/**
 * The Touch ID / Windows Hello status, read from main once on mount and
 * replaced by whatever an enable, disable or unlock answers. A status that
 * cannot be read (an older bridge, main refusing) is null, which every
 * surface draws as nothing: the password is always the way in.
 */

import { useCallback, useEffect, useState } from "react";
import type { BiometricUnlockStatus } from "@shared/schemas/biometric-unlock.js";

async function readBiometricStatus(): Promise<BiometricUnlockStatus | null> {
  try {
    const result = await window.vex.biometricUnlock.status();
    return result.ok ? result.data : null;
  } catch {
    return null;
  }
}

export interface BiometricStatusHandle {
  readonly status: BiometricUnlockStatus | null;
  /** True once the first read has settled, answered or not. */
  readonly loaded: boolean;
  readonly setStatus: (status: BiometricUnlockStatus) => void;
}

export function useBiometricStatus(): BiometricStatusHandle {
  const [status, setStatusState] = useState<BiometricUnlockStatus | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    void readBiometricStatus().then((next) => {
      if (!live) return;
      // An answer that already arrived from an action wins over the first read.
      setStatusState((current) => current ?? next);
      setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, []);
  const setStatus = useCallback((next: BiometricUnlockStatus) => {
    setStatusState(next);
    setLoaded(true);
  }, []);
  return { status, loaded, setStatus };
}
