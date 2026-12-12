/**
 * WHETHER THE OS LETS VEX SHOW NOTIFICATIONS, as far as Electron can tell.
 *
 * Electron has no call that reads the OS permission (macOS's Notifications
 * setting, Windows' per-app switch, Focus or Do Not Disturb). What it does
 * report, main records here, and Settings > Preferences shows under the
 * "Notify me when Vex needs you" switch:
 *
 *   - `unsupported`: `Notification.isSupported()` is false on this system;
 *   - `blocked`: the OS refused the last notification Vex tried to show
 *     (Electron's `failed` event, which Windows raises); a later notification
 *     that shows clears it;
 *   - `available`: neither, which is NOT proof the OS shows them: a macOS
 *     user who turned Vex off in System Settings reads as available, because
 *     macOS tells the app nothing. The settings line says where to look
 *     when nothing appears.
 *
 * In memory only: a refusal is a fact about this run.
 */

import type { NotificationOsState } from "@shared/schemas/preferences.js";

let blocked = false;

/** The OS refused a notification Vex showed. */
export function recordNotificationBlocked(): void {
  blocked = true;
}

/** A notification showed: whatever refused the last one has let this one through. */
export function recordNotificationShown(): void {
  blocked = false;
}

export function notificationOsState(supported: boolean): NotificationOsState {
  if (!supported) return "unsupported";
  return blocked ? "blocked" : "available";
}

/** Test seam: forget a recorded refusal. */
export function resetNotificationOsStateForTests(): void {
  blocked = false;
}
