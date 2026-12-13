/**
 * vex.settings.getNotificationStatus - what the OS does with Vex's
 * notifications, as far as Electron can tell (`notifications/os-status.ts`),
 * and the platform whose settings the line under the switch names.
 *
 * A read of main's own state: no input, no network, nothing about any item.
 */

import { Notification } from "electron";
import { z } from "zod";
import { CH } from "@shared/ipc/channels.js";
import { ok, type Result } from "@shared/ipc/result.js";
import { notificationStatusSchema, type NotificationStatus } from "@shared/schemas/preferences.js";
import { notificationOsState } from "../notifications/os-status.js";
import { registerHandler } from "./register-handler.js";

function platformWord(platform: NodeJS.Platform): NotificationStatus["platform"] {
  if (platform === "darwin") return "mac";
  if (platform === "win32") return "windows";
  return "linux";
}

export function registerNotificationStatusSettingsHandler(): () => void {
  return registerHandler({
    channel: CH.settings.getNotificationStatus,
    domain: "settings",
    inputSchema: z.object({}).strict(),
    outputSchema: notificationStatusSchema,
    handle: async (): Promise<Result<NotificationStatus>> =>
      ok({ os: notificationOsState(Notification.isSupported()), platform: platformWord(process.platform) }),
  });
}
