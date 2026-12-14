/**
 * A stand-in for the spending limits' bridge members in these suites: the
 * view, the two writes as mocks, the live subscription with a way to push a
 * broadcast, and the biometric status the re-auth dialog reads.
 */

import { vi } from "vitest";
import type { Result, VexErrorCode } from "@shared/ipc/result.js";
import type { BiometricUnlockStatus } from "@shared/schemas/biometric-unlock.js";
import type {
  SetSpendPauseInput,
  SpendLimitsView,
  UpdateSpendLimitsInput,
} from "@shared/schemas/spend-limits.js";

export const LIMITS: SpendLimitsView = {
  perTradeUsd: 100,
  dailyUsd: 500,
  paused: false,
  usedLast24hUsd: 320,
  confirmedAt: "2026-12-01T10:00:00.000Z",
  revision: 3,
};

export const TOUCH_OFF: BiometricUnlockStatus = {
  offered: true,
  kind: "touch_id",
  availability: "available",
  enabled: false,
  state: "off",
  notice: null,
};

export const TOUCH_READY: BiometricUnlockStatus = { ...TOUCH_OFF, enabled: true, state: "ready" };

export function refusal(
  code: VexErrorCode,
  message = "Refused.",
  extra: { readonly retryAfterMs?: number; readonly details?: Readonly<Record<string, string>> } = {},
): Result<SpendLimitsView> {
  return {
    ok: false,
    error: {
      code,
      domain: "settings",
      message,
      retryable: false,
      userActionable: true,
      redacted: true,
      correlationId: "test",
      ...extra,
    },
  };
}

export function okView(view: SpendLimitsView): Result<SpendLimitsView> {
  return { ok: true, data: view };
}

export interface SpendBridge {
  readonly getSpendLimits: ReturnType<typeof vi.fn<() => Promise<Result<SpendLimitsView>>>>;
  readonly updateSpendLimits: ReturnType<typeof vi.fn<(input: UpdateSpendLimitsInput) => Promise<Result<SpendLimitsView>>>>;
  readonly setSpendPause: ReturnType<typeof vi.fn<(input: SetSpendPauseInput) => Promise<Result<SpendLimitsView>>>>;
  readonly biometricStatus: ReturnType<typeof vi.fn<() => Promise<Result<BiometricUnlockStatus>>>>;
  /** Push main's broadcast to every live subscriber. */
  readonly emit: (view: SpendLimitsView) => void;
  /** The view the next read answers. */
  readonly setView: (view: SpendLimitsView | null) => void;
}

export function installSpendBridge(
  initial: SpendLimitsView | null = LIMITS,
  biometric: BiometricUnlockStatus = TOUCH_OFF,
  extra: Record<string, unknown> = {},
): SpendBridge {
  let view = initial;
  const listeners = new Set<(view: SpendLimitsView) => void>();
  const getSpendLimits = vi.fn<() => Promise<Result<SpendLimitsView>>>(() =>
    Promise.resolve(view === null ? refusal("provider.unavailable", "Unreadable.") : okView(view)),
  );
  const updateSpendLimits = vi.fn<(input: UpdateSpendLimitsInput) => Promise<Result<SpendLimitsView>>>();
  const setSpendPause = vi.fn<(input: SetSpendPauseInput) => Promise<Result<SpendLimitsView>>>();
  const biometricStatus = vi.fn<() => Promise<Result<BiometricUnlockStatus>>>(() =>
    Promise.resolve({ ok: true, data: biometric }),
  );
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: {
      ...extra,
      settings: {
        ...((extra.settings as Record<string, unknown> | undefined) ?? {}),
        getSpendLimits,
        updateSpendLimits,
        setSpendPause,
        onSpendLimitsChanged: (cb: (next: SpendLimitsView) => void) => {
          listeners.add(cb);
          return () => listeners.delete(cb);
        },
      },
      biometricUnlock: {
        ...((extra.biometricUnlock as Record<string, unknown> | undefined) ?? {}),
        status: biometricStatus,
      },
    },
  });
  return {
    getSpendLimits,
    updateSpendLimits,
    setSpendPause,
    biometricStatus,
    emit: (next) => {
      view = next;
      for (const listener of listeners) listener(next);
    },
    setView: (next) => {
      view = next;
    },
  };
}
