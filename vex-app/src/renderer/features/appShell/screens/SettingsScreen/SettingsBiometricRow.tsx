/**
 * The "Unlock with Touch ID" row in the Vault section ("Unlock with Windows
 * Hello" on Windows), above Lock Vex. It is shown only where main offers it:
 * never on Linux, never on a Mac or PC with no sensor.
 *
 * Turning it ON asks for the master password once, in the row (the field is
 * uncontrolled: only whether it is long enough crosses into React state).
 * Main checks it the way the lock screen does, under the same throttle, then
 * shows the system's own Touch ID / Windows Hello prompt; only after that
 * touch is it on. Turning it OFF needs nothing and forgets the sealed
 * password at once. The row says why it cannot be used when the machine
 * cannot (no finger enrolled, a dev build without the addon: "Available in
 * the installed app"), and carries main's one-time notice when it switched
 * itself off (fingerprints or the password changed).
 */

import { useId, useRef, useState, type FormEvent, type JSX } from "react";
import { PASSWORD_MIN_LENGTH } from "@shared/schemas/secrets.js";
import { Button } from "../../../../components/ui/button.js";
import { PasswordField } from "../../../../components/common/PasswordField.js";
import { getErrorCopy } from "../../../../lib/errors/error-copy.js";
import {
  biometricKeyLabel,
  biometricName,
  biometricNoticeCopy,
  biometricSettingsHelp,
} from "../../../secrets/biometric-copy.js";
import { useBiometricStatus } from "../../../secrets/useBiometricStatus.js";

export function SettingsBiometricRow(): JSX.Element | null {
  const { status, setStatus } = useBiometricStatus();
  const switchId = useId();
  const fieldId = useId();
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const [asking, setAsking] = useState(false);
  const [longEnough, setLongEnough] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (status === null || !status.offered) return null;
  const name = biometricName(status.kind);
  const label = biometricKeyLabel(status.kind);
  // On stays pressable whatever the machine says, so it can always be turned off.
  const canTurnOn = status.availability === "available";
  const switchDisabled = pending || (!status.enabled && !canTurnOn);

  function closeAsk(): void {
    if (passwordRef.current) passwordRef.current.value = "";
    setLongEnough(false);
    setAsking(false);
  }

  async function turnOff(): Promise<void> {
    setPending(true);
    setMessage(null);
    try {
      const result = await window.vex.biometricUnlock.disable();
      if (result.ok) setStatus(result.data.status);
      else setMessage(getErrorCopy(result.error).message);
    } finally {
      setPending(false);
    }
  }

  async function turnOn(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const password = passwordRef.current?.value ?? "";
    if (password.length < PASSWORD_MIN_LENGTH) return;
    setPending(true);
    setMessage(null);
    try {
      const result = await window.vex.biometricUnlock.enable({ password });
      if (!result.ok) {
        setMessage(getErrorCopy(result.error).message);
        return;
      }
      setStatus(result.data.status);
      closeAsk();
      if (result.data.outcome === "cancelled") setMessage(`${name} was not turned on.`);
      else if (result.data.outcome === "failed") setMessage(`${name} could not be set up on this computer.`);
    } finally {
      setPending(false);
    }
  }

  function onToggle(): void {
    if (status === null) return;
    setMessage(null);
    if (status.enabled) {
      closeAsk();
      void turnOff();
      return;
    }
    if (asking) closeAsk();
    else setAsking(true);
  }

  const help = biometricSettingsHelp(status);
  const notice = !status.enabled && status.notice !== null ? biometricNoticeCopy(status.kind, status.notice) : null;

  return (
    <section
      aria-label={label}
      className="vex-pref vex-pref--top vex-pref--bio"
      data-vex-settings-biometric={status.enabled ? "on" : "off"}
      data-vex-settings-biometric-availability={status.availability}
    >
      <div>
        <label htmlFor={switchId} className="vex-pref__title" data-vex-pref-row-press="">
          {label}
        </label>
        <p className="vex-pref__help">{help}</p>
        {notice !== null ? (
          <p role="status" className="vex-pref__alert vex-pref__notice" data-vex-settings-biometric-notice={status.notice ?? ""}>
            {notice}{" "}
            <button type="button" className="vex-set__link" disabled={pending} onClick={() => void turnOff()}>
              Dismiss
            </button>
          </p>
        ) : null}
        {message !== null ? (
          <p role="alert" className="vex-pref__alert" data-vex-settings-biometric-message="">
            {message}
          </p>
        ) : null}
      </div>
      <div className="vex-pref__control">
        <button
          id={switchId}
          type="button"
          role="switch"
          aria-checked={status.enabled || asking}
          aria-label={label}
          disabled={switchDisabled}
          onClick={onToggle}
          className="vex-switch"
          data-vex-settings-biometric-switch=""
        />
      </div>
      {asking && !status.enabled ? (
        <form
          className="vex-pref__ask"
          onSubmit={(event) => {
            void turnOn(event);
          }}
          data-vex-settings-biometric-ask=""
        >
          <label htmlFor={fieldId} className="vex-pref__help vex-pref__ask-lab">
            Enter your master password to turn on {name}. {name} asks for your touch next.
          </label>
          <div className="vex-pref__ask-row">
            <PasswordField
              id={fieldId}
              ref={passwordRef}
              autoComplete="current-password"
              autoFocus
              disabled={pending}
              onInput={(event) => setLongEnough(event.currentTarget.value.length >= PASSWORD_MIN_LENGTH)}
            />
            <Button type="button" variant="quiet" size="sm" disabled={pending} onClick={closeAsk}>
              Cancel
            </Button>
            <Button type="submit" variant="armed" size="sm" data-armed={longEnough} disabled={pending || !longEnough}>
              {pending ? `Waiting for ${name}…` : `Turn on ${name}`}
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
