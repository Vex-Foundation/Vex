/**
 * "CONFIRM IT'S YOU" (docs/design/H3-DESKTOP.md section 4.27; the kit dialog
 * of section 5.2, drawn like Settings > Vault's Recovery code dialog).
 *
 * Opened by `useSpendChange` when main answers `spend.reauth_required`: the
 * change widens what Vex may spend (a limit raised or turned off, Pause all
 * turned off). The master password field, and "Use Touch ID" ("Use Windows
 * Hello" on Windows) where the biometric status says it is offered, on and
 * ready; submitting sends the SAME change again with `reauth`.
 *
 * TOUCH ID STARTS BY ITSELF, as on the lock screen: once per opening, as soon
 * as it is offered and the window has focus (an unfocused window waits for
 * its first focus, so a hidden window never pops the system sheet). A
 * password already being typed is the person's choice and wins. A failed or
 * cancelled touch is not followed by another automatic prompt: the key and
 * the password are the ways on from there.
 *
 * THE PASSWORD lives only in its uncontrolled field: a length boolean is the
 * only state, the value is read once at submit, handed to the bridge and the
 * field is wiped when the call returns, after a wrong one and on close. A
 * touch carries nothing: main raises the system prompt itself.
 *
 * Cancel, Esc and Close leave the limits as they were: nothing was written.
 * While main works the keys are held and Esc is ignored. The dialog's `cancel`
 * is stopped at its own edge, so Esc here never also closes a sheet or dialog
 * it was opened from.
 */

import { useEffect, useRef, useState, type JSX } from "react";
import { PASSWORD_MIN_LENGTH } from "@shared/schemas/secrets.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { Label } from "../../components/ui/label.js";
import { PasswordField } from "../../components/common/PasswordField.js";
import { useLiveAnnouncer } from "../../components/ui/live-region.js";
import { biometricName } from "../secrets/biometric-copy.js";
import { useBiometricStatus } from "../secrets/useBiometricStatus.js";
import {
  CANCEL_KEY,
  REAUTH_CONFIRM_BUSY_KEY,
  REAUTH_CONFIRM_KEY,
  REAUTH_PASSWORD_LABEL,
  REAUTH_TITLE,
  reauthLine,
  reauthTouchBusy,
  reauthTouchKey,
} from "./spend-copy.js";
import type { SpendReauthModel } from "./useSpendChange.js";

const FORM_ID = "vex-spend-reauth-form";
const PASSWORD_ID = "vex-spend-reauth-password";

export function SpendReauthDialog({ model }: { readonly model: SpendReauthModel }): JSX.Element {
  const close = (): void => {
    if (model.busy) return;
    model.cancel();
  };
  return (
    <Dialog
      open={model.open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogContent
        closeOnBackdropClick={false}
        // Esc here is this dialog's alone: never the sheet's under it.
        onCancel={(event) => event.stopPropagation()}
        data-vex-spend-reauth={model.open ? (model.busy ? "busy" : "open") : "closed"}
      >
        {model.open ? <ReauthForm model={model} onClose={close} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ReauthForm({
  model,
  onClose,
}: {
  readonly model: SpendReauthModel;
  readonly onClose: () => void;
}): JSX.Element {
  const { status } = useBiometricStatus();
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const [longEnough, setLongEnough] = useState(false);
  const [touching, setTouching] = useState(false);
  const { announce, region } = useLiveAnnouncer();

  // Offered on this machine, turned on, and able to answer now.
  const touch = status !== null && status.offered && status.enabled && status.state === "ready";
  const touchName = touch ? biometricName(status.kind) : null;
  const kind = model.change?.kind === "pause" ? "resume" : "limits";

  const wipe = (): void => {
    if (passwordRef.current !== null) passwordRef.current.value = "";
    setLongEnough(false);
  };

  // Wiped as the form leaves, whichever way it closes. The node is held from
  // mount: React detaches the ref before this cleanup runs.
  useEffect(() => {
    const field = passwordRef.current;
    return () => {
      if (field !== null) field.value = "";
    };
  }, []);

  // A wrong password, the throttle or a failed touch: said, and the field
  // cleared and focused for the next try.
  useEffect(() => {
    if (model.error === null) return;
    wipe();
    announce("error", model.error);
    passwordRef.current?.focus();
  }, [model.error, announce]);

  // Touch ID, once per opening (this form mounts fresh for each one).
  const autoPromptedRef = useRef(false);
  const touchRef = useRef(confirmWithTouch);
  useEffect(() => {
    touchRef.current = confirmWithTouch;
  });
  useEffect(() => {
    if (!touch || autoPromptedRef.current) return;
    const prompt = (): void => {
      if (autoPromptedRef.current) return;
      autoPromptedRef.current = true;
      if ((passwordRef.current?.value.length ?? 0) > 0) return;
      void touchRef.current();
    };
    if (document.hasFocus()) {
      prompt();
      return;
    }
    window.addEventListener("focus", prompt);
    return () => {
      window.removeEventListener("focus", prompt);
    };
  }, [touch]);

  async function submitPassword(): Promise<void> {
    const password = passwordRef.current?.value ?? "";
    if (model.busy || password.length < PASSWORD_MIN_LENGTH) return;
    try {
      await model.submit({ kind: "password", password });
    } finally {
      wipe();
    }
  }

  async function confirmWithTouch(): Promise<void> {
    if (model.busy) return;
    setTouching(true);
    wipe();
    try {
      await model.submit({ kind: "biometric" });
    } finally {
      setTouching(false);
    }
  }

  return (
    <>
      {region}
      <DialogHeader>
        <DialogTitle>{REAUTH_TITLE}</DialogTitle>
        <DialogDescription data-vex-spend-reauth-line="">{reauthLine(kind, touchName)}</DialogDescription>
      </DialogHeader>
      <DialogBody className="gap-4">
        <form
          id={FORM_ID}
          noValidate
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            // Never the form of the sheet or dialog this was opened from.
            event.stopPropagation();
            void submitPassword();
          }}
        >
          <Label htmlFor={PASSWORD_ID}>{REAUTH_PASSWORD_LABEL}</Label>
          <PasswordField
            id={PASSWORD_ID}
            ref={passwordRef}
            autoComplete="current-password"
            autoFocus
            disabled={model.busy}
            aria-invalid={model.error !== null ? true : undefined}
            aria-describedby={model.error !== null ? `${PASSWORD_ID}-error` : undefined}
            onChange={(event) => setLongEnough(event.target.value.length >= PASSWORD_MIN_LENGTH)}
            data-vex-spend-reauth-password=""
          />
          {model.error !== null ? (
            <p id={`${PASSWORD_ID}-error`} className="text-xs text-danger" data-vex-spend-reauth-error="">
              {model.error}
            </p>
          ) : null}
        </form>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="quiet" onClick={onClose} disabled={model.busy} data-vex-spend-reauth-cancel="">
          {CANCEL_KEY}
        </Button>
        {touchName !== null ? (
          <Button
            type="button"
            variant="quiet"
            disabled={model.busy}
            onClick={() => {
              void confirmWithTouch();
            }}
            data-vex-spend-reauth-touch=""
          >
            {touching ? reauthTouchBusy(touchName) : reauthTouchKey(touchName)}
          </Button>
        ) : null}
        <Button
          type="submit"
          form={FORM_ID}
          disabled={model.busy || !longEnough}
          data-vex-spend-reauth-confirm=""
        >
          {model.busy && !touching ? REAUTH_CONFIRM_BUSY_KEY : REAUTH_CONFIRM_KEY}
        </Button>
      </DialogFooter>
    </>
  );
}
