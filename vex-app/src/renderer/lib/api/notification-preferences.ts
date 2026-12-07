/**
 * The OS notification preferences main owns (`preferences.json`):
 * `priceAlertsOs`, whether a fired price alert shows an OS notification when
 * no Vex window is focused (F01), and `walletActivityOs`, the same for a
 * followed wallet's new transactions. The in-app notice always shows.
 *
 * Plain state rather than a query: the one switch that reads it sits on the
 * Settings page, which renders without a query client in its tests and needs
 * no cache shared with anything else. A preload without the setting reads as
 * the default, on.
 */

import { useCallback, useEffect, useState } from "react";

type NotificationSwitch = "priceAlertsOs" | "walletActivityOs";

export interface NotificationOsSetting {
  readonly enabled: boolean;
  readonly busy: boolean;
  readonly setEnabled: (next: boolean) => void;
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
    // Only this switch: main keeps the other one as stored.
    void write(key === "priceAlertsOs" ? { priceAlertsOs: next } : { walletActivityOs: next }).then((result) => {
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
