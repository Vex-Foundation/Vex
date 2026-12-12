/**
 * The OS notification preferences main owns (`preferences.json`):
 * `priceAlertsOs`, whether a fired price alert shows an OS notification when
 * no Vex window is focused (F01), `walletActivityOs`, the same for a
 * followed wallet's new transactions, `needsYouOs`, "Notify me when Vex
 * needs you", and `needsYouBadge`, "Show a count on the app icon". The
 * in-app notice always shows.
 *
 * Plain state rather than a query: the switches that read it sit on the
 * Settings page, which renders without a query client in its tests and needs
 * no cache shared with anything else. A preload without the setting reads as
 * the default, on.
 *
 * `useNotificationOsStatus` reads whether the OS refused Vex's
 * notifications, as far as Electron can tell (`settings.getNotificationStatus`);
 * `null` until main answers, or when it cannot.
 */

import { useCallback, useEffect, useState } from "react";
import type { NotificationStatus, SetNotificationPreferencesInput } from "@shared/schemas/preferences.js";

type NotificationSwitch = "priceAlertsOs" | "walletActivityOs" | "needsYouOs" | "needsYouBadge";

export interface NotificationOsSetting {
  readonly enabled: boolean;
  readonly busy: boolean;
  readonly setEnabled: (next: boolean) => void;
}

/** The write for one switch alone: main keeps the others as stored. */
function writeOf(key: NotificationSwitch, next: boolean): SetNotificationPreferencesInput {
  switch (key) {
    case "priceAlertsOs":
      return { priceAlertsOs: next };
    case "walletActivityOs":
      return { walletActivityOs: next };
    case "needsYouOs":
      return { needsYouOs: next };
    case "needsYouBadge":
      return { needsYouBadge: next };
  }
}

function useNotificationOsSetting(key: NotificationSwitch): NotificationOsSetting {
  const [enabled, setEnabledState] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const read = window.vex?.settings?.getPreferences;
    if (typeof read !== "function") return;
    let cancelled = false;
    void read().then((result) => {
      if (!cancelled && result.ok) setEnabledState(result.data.notifications[key]);
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  const setEnabled = useCallback((next: boolean) => {
    const write = window.vex?.settings?.setNotificationPreferences;
    if (typeof write !== "function") return;
    setBusy(true);
    setEnabledState(next);
    void write(writeOf(key, next)).then((result) => {
      setBusy(false);
      // Main's answer is the truth; a refused write puts the switch back.
      setEnabledState(result.ok ? result.data.notifications[key] : !next);
    });
  }, [key]);

  return { enabled, busy, setEnabled };
}

export function usePriceAlertsOsSetting(): NotificationOsSetting {
  return useNotificationOsSetting("priceAlertsOs");
}

export function useWalletActivityOsSetting(): NotificationOsSetting {
  return useNotificationOsSetting("walletActivityOs");
}

export function useNeedsYouOsSetting(): NotificationOsSetting {
  return useNotificationOsSetting("needsYouOs");
}

export function useNeedsYouBadgeSetting(): NotificationOsSetting {
  return useNotificationOsSetting("needsYouBadge");
}

export function useNotificationOsStatus(): NotificationStatus | null {
  const [status, setStatus] = useState<NotificationStatus | null>(null);
  useEffect(() => {
    const read = window.vex?.settings?.getNotificationStatus;
    if (typeof read !== "function") return;
    let cancelled = false;
    void read().then((result) => {
      if (!cancelled && result.ok) setStatus(result.data);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return status;
}
