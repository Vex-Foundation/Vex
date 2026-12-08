/**
 * User preferences persisted to ${userData}/preferences.json (atomic write).
 * Read by main on app start, mutated only via vex.settings.* IPC.
 *
 * Telemetry default: OFF (opt-in only per plan §L). Sentry SDK NEVER initializes
 * before user explicit consent.
 */

import { z } from "zod";
import { shellBackdropPointerSchema } from "./shell-backdrop.js";

export const preferencesSchema = z
  .object({
    /** Schema version for forward-compat migrations. */
    version: z.literal(1),

    /** Telemetry / Sentry consent. Default OFF. */
    telemetry: z
      .object({
        enabled: z.boolean(),
        consentedAt: z.string().datetime().nullable(),
      })
      .strict(),

    /** Window state restoration. */
    window: z
      .object({
        width: z.number().int().min(640).max(8192),
        height: z.number().int().min(480).max(8192),
        x: z.number().int().nullable(),
        y: z.number().int().nullable(),
        maximized: z.boolean(),
      })
      .strict(),

    /**
     * Updater preferences. Ambient auto-CHECK runs on app start + window focus,
     * throttled by `lastCheckedAt` (no periodic poll). Auto-DOWNLOAD is never
     * enabled — download + restart stay explicit user actions.
     */
    updater: z
      .object({
        lastCheckedAt: z.string().datetime().nullable(),
      })
      .strict(),

    /** UI preferences (theme override is in renderer Zustand; this is for system-level). */
    ui: z
      .object({
        reducedMotion: z.enum(["auto", "always", "never"]),
      })
      .strict(),

    /**
     * Shell preferences owned by MAIN. `backdrop` is the pointer of record for
     * the user's own wallpaper (`shell-backdrop.ts`): the bytes live under
     * CONFIG_DIR and only main can reconcile them against this pointer on
     * launch, which is why it is here and not in the renderer's uiStore
     * (whose localStorage is untrusted by design).
     *
     * `.default(...)` rather than a required key, deliberately: the root schema
     * is `.strict()` and every install before this key shipped has a
     * `preferences.json` without it. A REQUIRED key would fail `safeParse` on
     * first launch and fall through to the full-defaults reset, wiping the
     * telemetry consent, window bounds and updater throttle for every existing
     * user (the exact failure the retired-`hyperliquid` migration in
     * `main/preferences/store.ts` exists to prevent). An absent key reads as
     * "no custom backdrop", which is what it means.
     */
    shell: z
      .object({
        backdrop: shellBackdropPointerSchema.nullable(),
      })
      .strict()
      .default({ backdrop: null }),

    /**
     * OS notifications main raises on its own, outside a turn (F01):
     * `priceAlertsOs` shows a fired price alert, and `walletActivityOs` a
     * followed wallet's new transactions, when no Vex window is focused. The
     * in-app notice always shows. A `.default(...)` for the same reason as
     * `shell` above: an install without the key must not reset to defaults,
     * and one saved before `walletActivityOs` existed gets it on.
     */
    notifications: z
      .object({
        priceAlertsOs: z.boolean(),
        walletActivityOs: z.boolean().default(true),
      })
      .strict()
      .default({ priceAlertsOs: true, walletActivityOs: true }),
  })
  .strict();

export type Preferences = z.infer<typeof preferencesSchema>;

export const defaultPreferences: Preferences = {
  version: 1,
  telemetry: { enabled: false, consentedAt: null },
  window: { width: 1280, height: 800, x: null, y: null, maximized: false },
  updater: { lastCheckedAt: null },
  ui: { reducedMotion: "auto" },
  shell: { backdrop: null },
  notifications: { priceAlertsOs: true, walletActivityOs: true },
};

/** Either switch, or both; a switch left out keeps its stored value. */
export const setNotificationPreferencesInputSchema = z
  .object({
    priceAlertsOs: z.boolean().optional(),
    walletActivityOs: z.boolean().optional(),
  })
  .strict()
  .refine((input) => input.priceAlertsOs !== undefined || input.walletActivityOs !== undefined, {
    message: "Set at least one notification switch.",
  });
export type SetNotificationPreferencesInput = z.infer<typeof setNotificationPreferencesInputSchema>;
