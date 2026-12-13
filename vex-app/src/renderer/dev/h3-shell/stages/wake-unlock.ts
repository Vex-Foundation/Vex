/**
 * The real wake on the stage, beside the plate `stage-wake`, and the real
 * lock screen (docs/design/H3-DESKTOP.md section 4.13; owner decision
 * 2026-11-09): the gate's own content at the launch's third stage, the
 * unlock the launch hands to ("Welcome back.") and the unlock after Lock Vex
 * ("Vex is locked."). The lock screen stands on no stage, so the harness's
 * `StagePlate` draws nothing beside it and the screen is the whole window:
 * Kimm's panel at the left (`?vex=closed` keeps her field without her
 * figure), the password's column at the right. It supersedes the plates
 * `stage-unlock` and `stage-unlock-locked`. The unlock's bridge refuses every
 * password as wrong, so a capture that types one and presses Unlock (or
 * Enter) shows the failure line; it never holds a vault, a key or a password
 * of its own.
 *
 * Unlock with Touch ID on the same screen (section 4.13): after Lock Vex with
 * a touch ready, the Mac login's way (`unlock-touch`): the prompt opens by
 * itself once the window has focus, and this stage's unlock answers
 * "cancelled", so the screen settles on the line "Touch ID or enter your
 * password", the cancelled line under it and the fingerprint key in the
 * password's cell; while the prompt is still open (`unlock-touch-waiting`,
 * an unlock that never answers: "Waiting for Touch ID…"); after a launch,
 * where the password must be typed once first (`unlock-touch-launch`); after
 * five tries (`unlock-touch-paused`); after the fingerprints changed
 * (`unlock-touch-changed`); and offered but off, where one quiet line under
 * Unlock says where to turn it on (`unlock-touch-tip`). The plain `unlock`
 * and `unlock-locked` draw it not offered (Linux, a Mac with no sensor), so
 * they stay the screen with nothing about Touch ID on it. The status is
 * words; no seal exists here.
 */

import { createElement, type JSX } from "react";
import { GateActs } from "../../../features/setup/ChronosGate/GateActs.js";
import { UnlockScreen } from "../../../features/secrets/UnlockScreen.js";
import { stageVexEnd, stageVexPipelineReady } from "../../../components/onboarding/stage-vex.js";
import { H3_HARNESS_MARK } from "../mark.js";
import { mergeAnswers, ok, type BridgeAnswers } from "../bridge.js";
import type { BiometricUnlockStatus } from "@shared/schemas/biometric-unlock.js";
import type { HarnessStage } from "./types.js";

/** The gate as `ChronosGate` lays it (z 50, over her column), at the launch's third stage. */
function WakeAtTheLedger(): JSX.Element {
  return createElement(
    "div",
    {
      "data-vex-screen": "chronos-gate",
      "data-vex-gate": "true",
      className: "pointer-events-none fixed inset-0 z-50 overflow-hidden",
    },
    createElement(GateActs, { status: { key: "schema", label: "Preparing the ledger" } }),
  );
}

/** Every password is refused as the wrong one, as main answers a wrong one. */
const WRONG_PASSWORD: BridgeAnswers = {
  secrets: {
    unlock: () =>
      Promise.resolve({
        ok: false,
        error: {
          code: "wallet.password_invalid",
          domain: "wallet",
          message: "Master password is incorrect.",
          retryable: true,
          userActionable: true,
          redacted: true,
          correlationId: H3_HARNESS_MARK,
        },
      }),
  },
};

/** Unlock with Touch ID as main would describe it, turned off by default. */
const TOUCH_OFF: BiometricUnlockStatus = {
  offered: true,
  kind: "touch_id",
  availability: "available",
  enabled: false,
  state: "off",
  notice: null,
};

/** On, and a touch can open the vault now. */
const TOUCH_READY: BiometricUnlockStatus = { ...TOUCH_OFF, enabled: true, state: "ready" };

/** Not offered: Linux, or a Mac with no sensor. The lock screen says nothing about it. */
const TOUCH_NONE: BiometricUnlockStatus = {
  ...TOUCH_OFF,
  offered: false,
  kind: null,
  availability: "unavailable",
};

function withTouch(status: BiometricUnlockStatus): () => BridgeAnswers {
  return () =>
    mergeAnswers(WRONG_PASSWORD, {
      biometricUnlock: {
        status: () => ok(status),
        unlock: () => ok({ outcome: "cancelled", status }),
      },
      // No recovery code: I forgot my password leads to the new-vault panel.
      vaultRecovery: { status: () => ok({ configured: false, lapsed: false }) },
    });
}

export const wake: HarnessStage = {
  id: "wake",
  title: "The wake: the desk starting, step 3 of 5",
  view: "splash",
  Screen: WakeAtTheLedger,
  ui: { setupGateActive: true },
  answers: () => ({}),
  ready: '[data-vex-screen="wake"]',
};

export const unlockAfterLaunch: HarnessStage = {
  id: "unlock",
  title: "The lock screen after a launch: Welcome back., Kimm resting on her field",
  view: "unlock",
  Screen: UnlockScreen,
  answers: withTouch(TOUCH_NONE),
  // The launch's pipeline has handed off to the unlock.
  setup: stageVexPipelineReady,
  ready: '[data-vex-screen="unlock"]',
};

export const unlockAfterLock: HarnessStage = {
  id: "unlock-locked",
  title: "The lock screen after Lock Vex: Vex is locked., Kimm resting on her field",
  view: "unlock",
  Screen: UnlockScreen,
  answers: withTouch(TOUCH_NONE),
  setup: stageVexEnd,
  ready: '[data-vex-screen="unlock"]',
};

export const unlockTouch: HarnessStage = {
  id: "unlock-touch",
  title: "The lock screen after Lock Vex with Touch ID ready: the prompt opens by itself, the line and the key in the field",
  view: "unlock",
  Screen: UnlockScreen,
  answers: withTouch(TOUCH_READY),
  setup: stageVexEnd,
  ready: '[data-vex-screen="unlock"] [data-vex-unlock-touch-key]',
};

export const unlockTouchWaiting: HarnessStage = {
  id: "unlock-touch-waiting",
  title: "The lock screen after Lock Vex with the Touch ID prompt open: Waiting for Touch ID…",
  view: "unlock",
  Screen: UnlockScreen,
  answers: () =>
    mergeAnswers(WRONG_PASSWORD, {
      biometricUnlock: {
        status: () => ok(TOUCH_READY),
        // The OS prompt is open and nobody has touched the sensor yet.
        unlock: () => new Promise(() => undefined),
      },
    }),
  setup: stageVexEnd,
  ready: '[data-vex-screen="unlock"] [data-vex-unlock-touch-line="waiting"]',
};

export const unlockTouchLaunch: HarnessStage = {
  id: "unlock-touch-launch",
  title: "The lock screen after a launch with Touch ID on: the password first, with its note",
  view: "unlock",
  Screen: UnlockScreen,
  answers: withTouch({ ...TOUCH_OFF, enabled: true, state: "needs_password" }),
  setup: stageVexPipelineReady,
  ready: '[data-vex-screen="unlock"] [data-vex-unlock-touch-note="needs_password"]',
};

export const unlockTouchPaused: HarnessStage = {
  id: "unlock-touch-paused",
  title: "The lock screen after five Touch ID tries: the password, with its note",
  view: "unlock",
  Screen: UnlockScreen,
  answers: withTouch({ ...TOUCH_OFF, enabled: true, state: "paused_attempts" }),
  setup: stageVexEnd,
  ready: '[data-vex-screen="unlock"] [data-vex-unlock-touch-note="paused_attempts"]',
};

export const unlockTouchChanged: HarnessStage = {
  id: "unlock-touch-changed",
  title: "The lock screen after the fingerprints changed: Touch ID off, the notice",
  view: "unlock",
  Screen: UnlockScreen,
  answers: withTouch({ ...TOUCH_OFF, notice: "fingerprints_changed" }),
  setup: stageVexEnd,
  ready: '[data-vex-screen="unlock"] [data-vex-unlock-touch-note="fingerprints_changed"]',
};

export const unlockTouchTip: HarnessStage = {
  id: "unlock-touch-tip",
  title: "The lock screen after Lock Vex with Touch ID offered and off: the tip under Unlock",
  view: "unlock",
  Screen: UnlockScreen,
  answers: withTouch(TOUCH_OFF),
  setup: stageVexEnd,
  ready: '[data-vex-screen="unlock"] [data-vex-unlock-touch-tip]',
};
