/**
 * Wizard Step 1 - Master password (M7; PR6 redesign - onboarding glass).
 *
 * Creates or unlocks the encrypted local secret vault via
 * `vex.onboarding.keystoreSet`. The form is uncontrolled (React Hook Form
 * `register` ref forwarding) and the inputs are cleared via
 * `form.reset()` after the IPC call succeeds - the password value
 * never lives in long-running React state and never enters Zustand
 * or persistent storage on the renderer side.
 *
 * Skip-badge: when `envState.hasKeystorePassword === true` the form
 * is hidden and a "Already configured ✓" panel with a Continue button
 * is shown instead. After a successful keystoreSet we ALSO flip a
 * local `passwordPersisted` flag so the badge appears immediately -
 * the env-state query invalidation is async and may not have refreshed
 * by the time `setWizardState` returns. Without the flag a write that
 * succeeds for the password but fails for the wizard-state advance
 * leaves the user staring at an empty form (codex turn 6 YELLOW #3).
 *
 * UX copy refers to the credential as "master password", not
 * "keystore". Concrete file paths are intentionally not surfaced in the UI.
 *
 * Chrome lives in `WizardStepPanel` - `data-vex-wizard-keystore="form"`
 * and `data-vex-wizard-keystore="skip"` are forwarded onto the panel
 * root via the typed `panelDataAttr` prop so the existing test
 * selectors keep working (codex round 2 BLOCKED #1). In Settings the
 * configured vault reads as the Vault section (its name and hint in the
 * head, docs/design/R3-MINIMAL.md section 9.6) with the configured state as
 * a card in the body; in the wizard the state sentence stays the title.
 *
 * SAVE YOUR RECOVERY CODE (docs/design/H3-DESKTOP.md section 4.26): once the
 * new vault is sealed, the step asks main for a recovery code with the
 * password still in this submit's hands (it goes straight to the bridge and
 * is wiped with the fields), then shows the code with the save-and-confirm
 * sheet before it advances. "Skip for now" advances without the confirm; the
 * code main made stays valid, and Settings > Vault can make a new one. An
 * install that already has a code skips the sheet.
 */

import { useCallback, useRef, useState, type JSX } from "react";
import { RecoveryCodeSheet } from "../../secrets/recovery/RecoveryCodeSheet.js";
import {
  CONTINUE_KEY,
  CREATING_LINE,
  SAVE_LINE,
  SAVE_TITLE,
  SKIP_KEY,
  SKIP_WARNING,
} from "../../secrets/recovery/recovery-copy.js";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  keystorePasswordSchema,
  PASSWORD_CREATE_MIN,
  type KeystorePasswordInput,
  type WizardStepId,
} from "@shared/schemas/wizard.js";
import { Button } from "../../../components/ui/button.js";
import { Label } from "../../../components/ui/label.js";
import { PasswordField } from "../../../components/common/PasswordField.js";
import { Swatch } from "../../../components/ui/swatch.js";
import { PasswordStrength } from "./keystore/PasswordStrength.js";
import { useMasterPasswordStrength } from "./keystore/useMasterPasswordStrength.js";
import { useEnvState } from "../../../lib/api/onboarding.js";
import {
  useKeystoreSet,
  useStepAdvance,
  type WizardFlowMode,
} from "../../../lib/api/wizard.js";
import { WizardStepPanel, settingsSectionFor } from "../WizardStepPanel.js";
import { useWizardHost } from "../wizard-host.js";

export interface KeystoreStepProps {
  readonly completedSteps: ReadonlyArray<WizardStepId>;
  readonly onAdvance: (next: WizardStepId) => void;
  readonly flowMode: WizardFlowMode;
}

const PASSWORD_INPUT_ID = "vex-keystore-password";
const CONFIRM_INPUT_ID = "vex-keystore-confirm";
const PASSWORD_METER_ID = "vex-keystore-password-meter";
const PASSWORD_ERROR_ID = "vex-keystore-password-error";
const CONFIRM_ERROR_ID = "vex-keystore-confirm-error";

/** The recovery sheet after the vault is sealed: making the code, showing it, or why it could not. */
type RecoveryPhase =
  | { readonly kind: "creating" }
  | { readonly kind: "show"; readonly code: string }
  | { readonly kind: "failed"; readonly message: string };

const RECOVERY_FAILED_LINE =
  "Vex could not make a recovery code just now. You can make one later in Settings > Vault.";

/**
 * Ask main for a code under the password just set. An install that already
 * has one keeps it and skips the sheet (null).
 */
async function makeRecoveryCode(password: string): Promise<RecoveryPhase | null> {
  try {
    const status = await window.vex.vaultRecovery.status();
    if (status.ok && status.data.configured) return null;
    const made = await window.vex.vaultRecovery.create({ password });
    if (made.ok) return { kind: "show", code: made.data.code };
    return { kind: "failed", message: RECOVERY_FAILED_LINE };
  } catch {
    return { kind: "failed", message: RECOVERY_FAILED_LINE };
  }
}

function joinIds(
  ...ids: ReadonlyArray<string | false | null | undefined>
): string | undefined {
  const filtered = ids.filter(
    (v): v is string => typeof v === "string" && v.length > 0,
  );
  return filtered.length > 0 ? filtered.join(" ") : undefined;
}

export function KeystoreStep({
  completedSteps,
  onAdvance,
  flowMode,
}: KeystoreStepProps): JSX.Element {
  const envQuery = useEnvState();
  const host = useWizardHost(flowMode).host;
  const keystoreSet = useKeystoreSet();
  const stepAdvance = useStepAdvance();

  const [advanceError, setAdvanceError] = useState<string | null>(null);
  // Locally remember that we just persisted the password - so the skip
  // badge renders even before envState query refetches (codex turn 6
  // YELLOW #3). False until the IPC succeeds; never reset (the badge
  // is the right surface from this point on in the same session).
  const [passwordPersisted, setPasswordPersisted] = useState(false);
  const [recovery, setRecovery] = useState<RecoveryPhase | null>(null);
  const [recoveryConfirmed, setRecoveryConfirmed] = useState(false);
  const onRecoveryConfirmedChange = useCallback((next: boolean) => setRecoveryConfirmed(next), []);

  const form = useForm<KeystorePasswordInput>({
    resolver: zodResolver(keystorePasswordSchema),
    defaultValues: { password: "", confirm: "" },
    mode: "onChange",
  });

  // RHF returns a `ref` callback inside register(); we ALSO take our
  // own ref so the post-submit clear in handleSubmit guarantees the
  // DOM input is wiped even if RHF state is somehow out-of-sync
  // (defense-in-depth - the value never lingers in the DOM).
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const confirmInputRef = useRef<HTMLInputElement | null>(null);
  const passwordReg = form.register("password");
  const confirmReg = form.register("confirm");

  const passwordValue = form.watch("password");
  const strength = useMasterPasswordStrength(passwordValue);
  const meetsCreateFloor = passwordValue.length >= PASSWORD_CREATE_MIN;
  const meetsStrengthGate = meetsCreateFloor && strength.meetsMinimumScore;
  const env = envQuery.data?.ok === true ? envQuery.data.data : null;
  const envHasPassword = env?.hasKeystorePassword === true;
  const hasExisting = passwordPersisted || envHasPassword;
  const envLoading = envQuery.isLoading;

  const advanceToWallets = useCallback(async (): Promise<void> => {
    setAdvanceError(null);
    const result = await stepAdvance.advance({
      flowMode,
      completedSteps,
      current: "keystore",
      forwardNext: "wallets",
      onAdvance,
    });
    if (!result.ok) setAdvanceError(result.message);
  }, [stepAdvance, flowMode, completedSteps, onAdvance]);

  const onSubmit = form.handleSubmit(async (values) => {
    setAdvanceError(null);
    const ksResult = await keystoreSet.mutateAsync({
      password: values.password,
    });
    if (!ksResult.ok) {
      form.setError("password", {
        type: "server",
        message: ksResult.error.message,
      });
      return;
    }
    // Mark the password as persisted FIRST so any state transition
    // (advanceToWallets failing + user staying on the screen) renders
    // the skip badge instead of the empty form.
    setPasswordPersisted(true);
    setRecovery({ kind: "creating" });
    // Clear DOM inputs first, then RHF state - order matters because
    // form.reset() will repopulate the input.value if anything is
    // sitting in defaultValues.
    if (passwordInputRef.current) passwordInputRef.current.value = "";
    if (confirmInputRef.current) confirmInputRef.current.value = "";
    form.reset({ password: "", confirm: "" });
    const next = await makeRecoveryCode(values.password);
    setRecovery(next);
    if (next === null) await advanceToWallets();
  });

  const leaveRecovery = async (): Promise<void> => {
    await advanceToWallets();
  };

  if (recovery !== null) {
    const showing = recovery.kind === "show";
    return (
      <WizardStepPanel
        panelDataAttr={{ kind: "keystore", value: "recovery" }}
        flowMode={flowMode}
        env={env}
        title={SAVE_TITLE}
        description={SAVE_LINE}
        footer={
          recovery.kind === "creating" ? (
            <Button disabled data-vex-wizard-recovery-continue="">
              {CONTINUE_KEY}
            </Button>
          ) : (
            <>
              {showing ? (
                <Button
                  variant="quiet"
                  onClick={() => {
                    void leaveRecovery();
                  }}
                  disabled={stepAdvance.isPending}
                  data-vex-wizard-recovery-skip=""
                >
                  {SKIP_KEY}
                </Button>
              ) : null}
              <Button
                onClick={() => {
                  void leaveRecovery();
                }}
                disabled={stepAdvance.isPending || (showing && !recoveryConfirmed)}
                data-vex-wizard-recovery-continue=""
              >
                {stepAdvance.isPending ? "Continuing…" : CONTINUE_KEY}
              </Button>
            </>
          )
        }
      >
        <div className="vex-wz-stack" data-vex-wizard-recovery={recovery.kind}>
          {recovery.kind === "creating" ? (
            <p role="status" className="vex-wz-text">
              {CREATING_LINE}
            </p>
          ) : recovery.kind === "show" ? (
            <>
              <RecoveryCodeSheet code={recovery.code} onConfirmedChange={onRecoveryConfirmedChange} showLine={false} />
              <p className="vex-rcode__skip" data-vex-wizard-recovery-skip-warning="">
                {SKIP_WARNING}
              </p>
            </>
          ) : (
            <p className="vex-wz-text" role="alert" data-vex-wizard-recovery-failed="">
              {recovery.message}
            </p>
          )}
          {advanceError ? (
            <p className="text-sm text-danger" role="alert">
              {advanceError}
            </p>
          ) : null}
        </div>
      </WizardStepPanel>
    );
  }


  if (hasExisting && !envLoading) {
    const configuredTitle = "Master password already configured";
    const configuredText =
      "This install already has an encrypted local vault, sealed with your master password. There is nothing to redo here.";
    const vault = settingsSectionFor("keystore");
    return (
      <WizardStepPanel
        panelDataAttr={{ kind: "keystore", value: "skip" }}
        flowMode={flowMode}
        env={env}
        title={configuredTitle}
        description={configuredText}
        settingsTitle={vault?.name}
        settingsDescription={vault?.hint}
        footer={
          // Settings has nothing for Done to save or close: the section stays
          // open and the nav is the way out (owner decision, 2026-12-13).
          host === "settings" ? null : (
            <Button
              onClick={() => {
                void advanceToWallets();
              }}
              disabled={stepAdvance.isPending}
            >
              {stepAdvance.isPending
                ? "Continuing…"
                : flowMode === "back-edit"
                  ? "Done"
                  : "Continue"}
            </Button>
          )
        }
      >
        <div className="vex-wz-stack">
          {host === "settings" ? (
            <div className="vex-wz-card">
              <p className="vex-wz-card__h">
                <Swatch state="done" size={10} />
                {configuredTitle}
              </p>
              <p className="vex-wz-card__p">{configuredText}</p>
            </div>
          ) : null}
          <p className="vex-wz-text" data-vex-wizard-keystore-change="">
            {host === "settings"
              ? "To change it, use Change password below. Vex seals your vault and every wallet key again under the new password."
              : "You can change it later in Settings > Vault. Vex then seals your vault and every wallet key again under the new password."}
          </p>
          {advanceError ? (
            <p className="text-sm text-danger" role="alert">
              {advanceError}
            </p>
          ) : null}
        </div>
      </WizardStepPanel>
    );
  }

  const passwordError = form.formState.errors.password?.message;
  const confirmError = form.formState.errors.confirm?.message;
  const submitting = keystoreSet.isPending || stepAdvance.isPending;

  return (
    <WizardStepPanel
      panelDataAttr={{ kind: "keystore", value: "form" }}
      flowMode={flowMode}
      env={env}
      title="Set your master password"
      description="One password seals the encrypted vault on this machine - wallet keys, API keys, and the provider key you add later all live behind it. It never leaves this computer, so keep it somewhere safe. Next, Vex gives you a recovery code in case you forget it."
      formProps={{
        onSubmit: (e) => {
          void onSubmit(e);
        },
        noValidate: true,
      }}
      footer={
        <Button type="submit" disabled={submitting || !meetsStrengthGate}>
          {submitting
            ? "Saving…"
            : flowMode === "back-edit"
              ? "Save changes"
              : "Save and continue"}
        </Button>
      }
    >
      <div className="vex-wz-stack">
        <div className="vex-wz-group">
          <Label htmlFor={PASSWORD_INPUT_ID}>Master password</Label>
          <PasswordField
            id={PASSWORD_INPUT_ID}
            autoFocus
            aria-invalid={passwordError ? true : undefined}
            aria-describedby={joinIds(
              PASSWORD_METER_ID,
              passwordError ? PASSWORD_ERROR_ID : undefined,
            )}
            {...passwordReg}
            ref={(el) => {
              passwordReg.ref(el);
              passwordInputRef.current = el;
            }}
          />
          <PasswordStrength
            id={PASSWORD_METER_ID}
            length={passwordValue.length}
            ready={strength.ready}
            score={strength.score}
            label={strength.label}
            blocked={!meetsStrengthGate}
            warning={strength.warning}
            suggestions={strength.suggestions}
          />
          {passwordError ? (
            <p
              id={PASSWORD_ERROR_ID}
              className="text-xs text-danger"
              role="alert"
            >
              {passwordError}
            </p>
          ) : null}
        </div>

        <div className="vex-wz-group">
          <Label htmlFor={CONFIRM_INPUT_ID}>Confirm password</Label>
          <PasswordField
            id={CONFIRM_INPUT_ID}
            aria-invalid={confirmError ? true : undefined}
            aria-describedby={joinIds(
              confirmError ? CONFIRM_ERROR_ID : undefined,
            )}
            {...confirmReg}
            ref={(el) => {
              confirmReg.ref(el);
              confirmInputRef.current = el;
            }}
          />
          {confirmError ? (
            <p
              id={CONFIRM_ERROR_ID}
              className="text-xs text-danger"
              role="alert"
            >
              {confirmError}
            </p>
          ) : null}
        </div>

        {advanceError ? (
          <p className="text-sm text-danger" role="alert">
            {advanceError}
          </p>
        ) : null}
      </div>
    </WizardStepPanel>
  );
}
