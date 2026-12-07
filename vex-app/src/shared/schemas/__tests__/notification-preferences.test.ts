import { describe, expect, it } from "vitest";
import {
  defaultPreferences,
  preferencesSchema,
  setNotificationPreferencesInputSchema,
} from "../preferences.js";

describe("notification preferences", () => {
  it("turns wallet activity notices on by default, also for a file saved before the switch existed", () => {
    expect(defaultPreferences.notifications).toEqual({ priceAlertsOs: true, walletActivityOs: true });
    const old = { ...defaultPreferences, notifications: { priceAlertsOs: false } };
    expect(preferencesSchema.parse(old).notifications).toEqual({ priceAlertsOs: false, walletActivityOs: true });
  });

  it("takes either switch or both, and refuses an empty or unknown write", () => {
    expect(setNotificationPreferencesInputSchema.safeParse({ walletActivityOs: false }).success).toBe(true);
    expect(setNotificationPreferencesInputSchema.safeParse({ priceAlertsOs: true }).success).toBe(true);
    expect(setNotificationPreferencesInputSchema.safeParse({}).success).toBe(false);
    expect(setNotificationPreferencesInputSchema.safeParse({ other: true }).success).toBe(false);
  });
});
