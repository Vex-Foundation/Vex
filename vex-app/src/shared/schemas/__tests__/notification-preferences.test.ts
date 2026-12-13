import { describe, expect, it } from "vitest";
import {
  defaultPreferences,
  notificationStatusSchema,
  preferencesSchema,
  setNotificationPreferencesInputSchema,
} from "../preferences.js";

const ALL_ON = { priceAlertsOs: true, walletActivityOs: true, needsYouOs: true, needsYouBadge: true };

describe("notification preferences", () => {
  it("turns every OS notice on by default, also for a file saved before a switch existed", () => {
    expect(defaultPreferences.notifications).toEqual(ALL_ON);
    const old = { ...defaultPreferences, notifications: { priceAlertsOs: false } };
    expect(preferencesSchema.parse(old).notifications).toEqual({ ...ALL_ON, priceAlertsOs: false });
  });

  it("keeps Vex needs you and its app icon count on for a file saved before they existed", () => {
    const beforeNeedsYou = { ...defaultPreferences, notifications: { priceAlertsOs: true, walletActivityOs: false } };
    expect(preferencesSchema.parse(beforeNeedsYou).notifications).toEqual({ ...ALL_ON, walletActivityOs: false });
  });

  it("takes one switch or several, and refuses an empty or unknown write", () => {
    expect(setNotificationPreferencesInputSchema.safeParse({ walletActivityOs: false }).success).toBe(true);
    expect(setNotificationPreferencesInputSchema.safeParse({ priceAlertsOs: true }).success).toBe(true);
    expect(setNotificationPreferencesInputSchema.safeParse({ needsYouOs: false }).success).toBe(true);
    expect(setNotificationPreferencesInputSchema.safeParse({ needsYouBadge: false }).success).toBe(true);
    expect(setNotificationPreferencesInputSchema.safeParse({}).success).toBe(false);
    expect(setNotificationPreferencesInputSchema.safeParse({ other: true }).success).toBe(false);
  });

  it("states the OS status as one of three words and a platform", () => {
    expect(notificationStatusSchema.safeParse({ os: "blocked", platform: "windows" }).success).toBe(true);
    expect(notificationStatusSchema.safeParse({ os: "denied", platform: "mac" }).success).toBe(false);
    expect(notificationStatusSchema.safeParse({ os: "available", platform: "mac", extra: 1 }).success).toBe(false);
  });
});
