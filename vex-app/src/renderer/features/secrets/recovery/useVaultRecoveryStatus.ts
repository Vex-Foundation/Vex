/**
 * Whether a recovery code is set up, read from main once on mount and
 * replaced when a code is made. A status that cannot be read (an older
 * bridge, main refusing) is null, which every surface draws as "no code": the
 * lock screen keeps its plain way to a new vault.
 */

import { useCallback, useEffect, useState } from "react";
import type { VaultRecoveryStatus } from "@shared/schemas/vault-recovery.js";

async function readVaultRecoveryStatus(): Promise<VaultRecoveryStatus | null> {
  try {
    const result = await window.vex.vaultRecovery.status();
    return result.ok ? result.data : null;
  } catch {
    return null;
  }
}

export interface VaultRecoveryStatusHandle {
  readonly status: VaultRecoveryStatus | null;
  /** True once the first read has settled, answered or not. */
  readonly loaded: boolean;
  readonly setStatus: (status: VaultRecoveryStatus) => void;
}

export function useVaultRecoveryStatus(): VaultRecoveryStatusHandle {
  const [status, setStatusState] = useState<VaultRecoveryStatus | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let live = true;
    void readVaultRecoveryStatus().then((next) => {
      if (!live) return;
      setStatusState((current) => current ?? next);
      setLoaded(true);
    });
    return () => {
      live = false;
    };
  }, []);
  const setStatus = useCallback((next: VaultRecoveryStatus) => {
    setStatusState(next);
    setLoaded(true);
  }, []);
  return { status, loaded, setStatus };
}
