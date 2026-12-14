/**
 * IPC for Unlock with Touch ID / Windows Hello (`main/secrets/biometric`).
 *
 * Requests, none of which returns a secret: the status (words), turning it on
 * (the typed vault password goes in, an outcome comes out), turning it off,
 * the unlock itself (an outcome), and the silent Touch ID on macOS: the
 * unlock with the system's glyph in the sender's own window over the rect the
 * lock screen measured (`unlockEmbedded`), the glyph following its cell
 * (`moveEmbedded`) and stopping it (`cancelEmbedded`). The window and its
 * zoom come from the sender, never from the payload. Logs carry outcomes and
 * correlation ids only.
 *
 * `withEmbeddedTouch` is the window half of a silent touch, shared with
 * "Confirm it's you" (`settings-spend-limits.ts`): it finds the sender's
 * window and scales the rect, and stops the glyph if the window closes, the
 * page navigates away or the renderer goes, for as long as the call runs.
 */

import { BrowserWindow, type WebContents } from "electron";
import { CH } from "@shared/ipc/channels.js";
import { ok, type Result } from "@shared/ipc/result.js";
import {
  biometricDisableInputSchema,
  biometricDisableResultSchema,
  biometricEmbeddedAckSchema,
  biometricEmbeddedCancelInputSchema,
  biometricEmbeddedMoveInputSchema,
  biometricEmbeddedUnlockInputSchema,
  biometricEmbeddedUnlockResultSchema,
  biometricEnableInputSchema,
  biometricEnableResultSchema,
  biometricStatusInputSchema,
  biometricUnlockInputSchema,
  biometricUnlockResultSchema,
  biometricUnlockStatusSchema,
  type BiometricDisableResult,
  type BiometricEmbeddedAck,
  type BiometricEmbeddedPurpose,
  type BiometricEmbeddedRect,
  type BiometricEmbeddedUnlockResult,
  type BiometricEnableResult,
  type BiometricUnlockResult,
  type BiometricUnlockStatus,
} from "@shared/schemas/biometric-unlock.js";
import {
  cancelBiometricEmbedded,
  disableBiometricUnlock,
  enableBiometricUnlock,
  getBiometricUnlockStatus,
  moveBiometricEmbedded,
  unlockWithBiometrics,
  unlockWithBiometricsEmbedded,
} from "../secrets/biometric/index.js";
import type { EmbeddedPlace } from "../secrets/biometric/backend.js";
import type { EmbeddedRect } from "../secrets/biometric/native.js";
import { log } from "../logger/index.js";
import { registerHandler } from "./register-handler.js";

/** CSS pixels to the window content's points: the page's zoom scales one CSS pixel. */
export function cssRectToPoints(rect: BiometricEmbeddedRect, zoomFactor: number): EmbeddedRect {
  const zoom = Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1;
  return { x: rect.x * zoom, y: rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom };
}

/** The sender's own window, on macOS; null anywhere the glyph cannot go. */
function embeddedPlaceFor(sender: WebContents, rect: BiometricEmbeddedRect): { place: EmbeddedPlace; window: BrowserWindow } | null {
  if (process.platform !== "darwin") return null;
  const window = BrowserWindow.fromWebContents(sender);
  if (window === null || window.isDestroyed()) return null;
  return {
    window,
    place: { contentView: window.getNativeWindowHandle(), rect: cssRectToPoints(rect, sender.getZoomFactor()) },
  };
}

/**
 * Runs `run` with the sender's window as the glyph's place (null where none
 * can host it: not a Mac, no window, or `rect` null), and stops a glyph for
 * `purpose` if the window closes, the page itself navigates away (a reload)
 * or the renderer crashes while it runs. Only the main frame's own navigation
 * counts: `did-start-loading` also fires for a subframe or an in-page load,
 * which would stop a glyph the person still sees.
 */
export async function withEmbeddedTouch<T>(
  sender: WebContents,
  rect: BiometricEmbeddedRect | null,
  purpose: BiometricEmbeddedPurpose,
  run: (place: EmbeddedPlace | null) => Promise<T>,
): Promise<T> {
  const found = rect === null ? null : embeddedPlaceFor(sender, rect);
  const onClosed = (): void => cancelBiometricEmbedded("window_closed", purpose);
  const onNavigation = (details: { readonly isMainFrame: boolean; readonly isSameDocument: boolean }): void => {
    if (details.isMainFrame && !details.isSameDocument) cancelBiometricEmbedded("page_navigated", purpose);
  };
  const onGone = (): void => cancelBiometricEmbedded("renderer_gone", purpose);
  found?.window.once("closed", onClosed);
  sender.on("did-start-navigation", onNavigation);
  sender.once("render-process-gone", onGone);
  try {
    return await run(found?.place ?? null);
  } finally {
    if (found !== null && !found.window.isDestroyed()) found.window.removeListener("closed", onClosed);
    if (!sender.isDestroyed()) {
      sender.removeListener("did-start-navigation", onNavigation);
      sender.removeListener("render-process-gone", onGone);
    }
  }
}

export function registerBiometricUnlockHandlers(): Array<() => void> {
  return [
    registerHandler({
      channel: CH.biometric.status,
      domain: "wallet",
      inputSchema: biometricStatusInputSchema,
      outputSchema: biometricUnlockStatusSchema,
      handle: async (): Promise<Result<BiometricUnlockStatus>> => ok(await getBiometricUnlockStatus()),
    }),
    registerHandler({
      channel: CH.biometric.enable,
      domain: "wallet",
      inputSchema: biometricEnableInputSchema,
      outputSchema: biometricEnableResultSchema,
      handle: async (input, ctx): Promise<Result<BiometricEnableResult>> => {
        const result = await enableBiometricUnlock(input.password);
        log.info(
          `[ipc:vex:biometric:enable] ${result.ok ? `outcome=${result.data.outcome}` : `code=${result.error.code}`} correlationId=${ctx.requestId}`,
        );
        return result;
      },
    }),
    registerHandler({
      channel: CH.biometric.disable,
      domain: "wallet",
      inputSchema: biometricDisableInputSchema,
      outputSchema: biometricDisableResultSchema,
      handle: async (_input, ctx): Promise<Result<BiometricDisableResult>> => {
        const status = await disableBiometricUnlock();
        log.info(`[ipc:vex:biometric:disable] ok=true correlationId=${ctx.requestId}`);
        return ok({ status });
      },
    }),
    registerHandler({
      channel: CH.biometric.unlock,
      domain: "wallet",
      inputSchema: biometricUnlockInputSchema,
      outputSchema: biometricUnlockResultSchema,
      handle: async (_input, ctx): Promise<Result<BiometricUnlockResult>> => {
        const result = await unlockWithBiometrics();
        log.info(
          `[ipc:vex:biometric:unlock] ${result.ok ? `outcome=${result.data.outcome} state=${result.data.status.state}` : `code=${result.error.code}`} correlationId=${ctx.requestId}`,
        );
        return result;
      },
    }),
    registerHandler({
      channel: CH.biometric.unlockEmbedded,
      domain: "wallet",
      inputSchema: biometricEmbeddedUnlockInputSchema,
      outputSchema: biometricEmbeddedUnlockResultSchema,
      handle: async (input, ctx): Promise<Result<BiometricEmbeddedUnlockResult>> => {
        // The glyph lives in the window: a closed window, a reload or a
        // crashed renderer stops it (the lock screen's own unmount cancels it
        // too).
        const result = await withEmbeddedTouch(ctx.event.sender, input.rect, "unlock", (place) =>
          unlockWithBiometricsEmbedded(place),
        );
        log.info(
          `[ipc:vex:biometric:unlockEmbedded] ${result.ok ? `outcome=${result.data.outcome} state=${result.data.status.state}` : `code=${result.error.code}`} correlationId=${ctx.requestId}`,
        );
        return result;
      },
    }),
    registerHandler({
      channel: CH.biometric.moveEmbedded,
      domain: "wallet",
      inputSchema: biometricEmbeddedMoveInputSchema,
      outputSchema: biometricEmbeddedAckSchema,
      handle: async (input, ctx): Promise<Result<BiometricEmbeddedAck>> => {
        moveBiometricEmbedded(cssRectToPoints(input.rect, ctx.event.sender.getZoomFactor()), input.purpose);
        return ok({});
      },
    }),
    registerHandler({
      channel: CH.biometric.cancelEmbedded,
      domain: "wallet",
      inputSchema: biometricEmbeddedCancelInputSchema,
      outputSchema: biometricEmbeddedAckSchema,
      handle: async (input): Promise<Result<BiometricEmbeddedAck>> => {
        cancelBiometricEmbedded("renderer", input.purpose);
        return ok({});
      },
    }),
  ];
}
