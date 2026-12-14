/**
 * "CONFIRM IT'S YOU" (docs/design/H3-DESKTOP.md section 4.27; the kit dialog
 * of section 5.2, drawn like Settings > Vault's Recovery code dialog).
 *
 * Opened by `useSpendChange` when main answers `spend.reauth_required`: the
 * change widens what Vex may spend (a limit raised or turned off, Pause all
 * turned off). The master password field, and Touch ID ("Windows Hello" on
 * Windows) where the biometric status says it is offered, on and ready;
 * submitting sends the SAME change again with `reauth`.
 *
 * TOUCH ID STARTS BY ITSELF, as on the lock screen: once per opening, as soon
 * as it is offered and the window has focus (an unfocused window waits for
 * its first focus). A failed or cancelled touch is not followed by another
 * automatic start: the fingerprint key and the password are the ways on.
 *
 * SILENT ON A MAC, the lock screen's way (owner request 2026-12-14: "like the
 * lock screen, no popup, just touch the sensor"): main draws the system's own
 * Touch ID glyph over the fingerprint cell in the password's field, after
 * Show, and the sensor listens with no system sheet (`useSpendChange`'s
 * `listen`, `reauth.place`). The cell is the key's empty ground while the
 * glyph is there, so nothing draws twice; it follows the cell through a
 * resize or a zoom (`moveEmbedded`). It waits for the dialog's rise to
 * settle, so the glyph lands where the cell rests. The password stays fully
 * usable: Confirm first stops the glyph (`cancelEmbedded`, which spends
 * nothing) and waits for its answer (a few seconds at most), holding Cancel
 * and Esc while it does, so a password and a touch never both count, and a
 * wrong password puts the glyph back. Cancel, Esc and Close stop the glyph
 * at once, and an answer that still arrives for a closed or earlier opening
 * is not applied. After a cancel, a failure
 * or an error the cell holds the fingerprint key and main's sentence is one
 * quiet line under the field; a press listens again. There is no "Waiting"
 * key and no USE TOUCH ID in the foot: the glyph is the cue and the cell is
 * the key.
 *
 * THE SHEET (Windows Hello, which always shows its own prompt, and a bridge
 * without the silent touch): USE TOUCH ID in the foot, "Waiting for Touch
 * ID…" while the system's prompt is open, and not started by itself when a
 * password is already being typed. On a Mac where the glyph cannot be shown
 * (an older addon, a view the system refused) main shows the sheet itself,
 * in the same call.
 *
 * THE PASSWORD lives only in its uncontrolled field: a length boolean is the
 * only state, the value is read once at submit, handed to the bridge and the
 * field is wiped when the call returns, after a wrong one and on close. A
 * touch carries nothing but where its cell is: main asks the OS itself.
 *
 * Cancel, Esc and Close leave the limits as they were: nothing was written.
 * While main works the keys are held and Esc is ignored. The dialog's `cancel`
 * is stopped at its own edge, so Esc here never also closes a sheet or dialog
 * it was opened from.
 */

import { useCallback, useEffect, useRef, useState, type JSX } from "react";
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
import {
  embeddedCellRect,
  FingerprintMark,
  hasSilentTouchBridge,
  useGlyphFollowsCell,
} from "../secrets/embedded-touch.js";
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
import type { SpendReauthModel, SpendTouchOutcome } from "./useSpendChange.js";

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

/** Resolves once the dialog's rise has settled (at once where nothing animates). */
async function settled(node: Element | null): Promise<void> {
  const dialog = node?.closest("dialog") ?? null;
  if (dialog === null || typeof dialog.getAnimations !== "function") return;
  await Promise.all(dialog.getAnimations().map((animation) => animation.finished.catch(() => undefined)));
}

/** How long Confirm waits for a stopped glyph's answer before it goes on without it. */
export const GLYPH_STOP_WAIT_MS = 4_000;

/** Stops a silent touch for this dialog; spends nothing. Never throws. */
function cancelGlyph(): Promise<unknown> {
  return Promise.resolve(window.vex?.biometricUnlock?.cancelEmbedded?.({ purpose: "reauth" })).catch(() => undefined);
}

function ReauthForm({
  model,
  onClose,
}: {
  readonly model: SpendReauthModel;
  readonly onClose: () => void;
}): JSX.Element {
  const biometric = useBiometricStatus();
  const { status } = biometric;
  const passwordRef = useRef<HTMLInputElement | null>(null);
  const [longEnough, setLongEnough] = useState(false);
  const [touching, setTouching] = useState(false);
  const { announce, region } = useLiveAnnouncer();

  // Offered on this machine, turned on, and able to answer now.
  const touch = status !== null && status.offered && status.enabled && status.state === "ready";
  const touchName = touch ? biometricName(status.kind) : null;
  // THE SILENT TOUCH (macOS): the system's glyph over the field's cell.
  const silent = touch && status.kind === "touch_id" && hasSilentTouchBridge();
  const kind = model.change?.kind === "pause" ? "resume" : "limits";

  // The opening this form belongs to: every submit and touch names it, so an
  // answer can never apply to a later opening.
  const [opening] = useState(model.opening);
  const [listening, setListening] = useState(false);
  const listeningRef = useRef(false);
  // Bumped by every start and every stop of our own: an answer for an older
  // attempt is ignored.
  const attemptRef = useRef(0);
  const listenCallRef = useRef<Promise<SpendTouchOutcome> | null>(null);
  const [touchLine, setTouchLine] = useState<string | null>(null);
  const cellRef = useRef<HTMLElement | null>(null);
  const holdCell = useCallback((node: HTMLElement | null): void => {
    cellRef.current = node;
  }, []);
  useGlyphFollowsCell(listening, cellRef, "reauth");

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

  // A wrong password, the throttle or a failed sheet touch: said, and the
  // field cleared and focused for the next try.
  useEffect(() => {
    if (model.error === null) return;
    wipe();
    announce("error", model.error);
    passwordRef.current?.focus();
  }, [model.error, announce]);

  /** After a touch that did not confirm: the status may have moved (five tries, an OS error). */
  function rereadStatus(): void {
    void Promise.resolve(window.vex?.biometricUnlock?.status?.())
      .then((result) => {
        if (result?.ok === true) biometric.setStatus(result.data);
      })
      .catch(() => undefined);
  }

  async function listenSilently(): Promise<void> {
    if (model.busy || listeningRef.current) return;
    await settled(cellRef.current);
    const cell = cellRef.current;
    const rect = cell === null ? null : embeddedCellRect(cell);
    if (rect === null || model.busy || listeningRef.current) return;
    attemptRef.current += 1;
    const attempt = attemptRef.current;
    listeningRef.current = true;
    setListening(true);
    setTouchLine(null);
    const call = model.listen({ rect }, opening);
    listenCallRef.current = call;
    const outcome = await call;
    // Stopped by us (a password, the dialog going away) or replaced.
    if (attempt !== attemptRef.current) return;
    listeningRef.current = false;
    listenCallRef.current = null;
    setListening(false);
    if (outcome.kind === "refused" && outcome.line.length > 0) {
      setTouchLine(outcome.line);
      announce("info", outcome.line);
      rereadStatus();
    }
  }

  /**
   * Stops the glyph if it listens and waits for its answer, at most
   * GLYPH_STOP_WAIT_MS: main has been told to stop it, refuses it if it had
   * not started yet, and stops it again before it checks a password, so going
   * on without the answer is safe. Whatever the answer, it applies only if
   * this opening is still open (`useSpendChange`).
   */
  async function stopListening(): Promise<void> {
    if (!listeningRef.current) return;
    attemptRef.current += 1;
    listeningRef.current = false;
    setListening(false);
    const call = listenCallRef.current;
    listenCallRef.current = null;
    // The stop and the answer together are bounded: neither a stuck stop nor
    // a stuck answer leaves the dialog busy.
    const stopped = cancelGlyph().then(() => (call === null ? undefined : call.then(() => undefined, () => undefined)));
    let timer = 0;
    await Promise.race([
      stopped,
      new Promise<void>((resolve) => {
        timer = window.setTimeout(resolve, GLYPH_STOP_WAIT_MS);
      }),
    ]);
    window.clearTimeout(timer);
  }

  // The glyph goes when the dialog does. Cancel, Esc and Close already
  // stopped it (`model.cancel`); this catches any other way out. Deferred a
  // task, so StrictMode's rehearsal unmount (which remounts at once) does not
  // stop a glyph that stays.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.setTimeout(() => {
        if (!mountedRef.current && listeningRef.current) {
          listeningRef.current = false;
          attemptRef.current += 1;
          void cancelGlyph();
        }
      }, 0);
    };
  }, []);

  // Touch ID, once per opening (this form mounts fresh for each one).
  const autoPromptedRef = useRef(false);
  const touchRef = useRef(confirmWithTouch);
  const silentListenRef = useRef(listenSilently);
  const silentRef = useRef(silent);
  useEffect(() => {
    touchRef.current = confirmWithTouch;
    silentListenRef.current = listenSilently;
    silentRef.current = silent;
  });
  useEffect(() => {
    if (!touch || autoPromptedRef.current) return;
    const prompt = (): void => {
      if (autoPromptedRef.current) return;
      autoPromptedRef.current = true;
      // The glyph is not modal: it listens even beside a typed password.
      if (silentRef.current) {
        void silentListenRef.current();
        return;
      }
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

  // After a wrong password the glyph listens again, as it did before Confirm
  // (a right one closes the dialog in the same render, so this never runs).
  const relistenRef = useRef(false);
  useEffect(() => {
    if (model.busy || !relistenRef.current) return;
    relistenRef.current = false;
    if (silent) void listenSilently();
  });

  async function submitPassword(): Promise<void> {
    const password = passwordRef.current?.value ?? "";
    if (model.busy || password.length < PASSWORD_MIN_LENGTH) return;
    // One of the two: the glyph stops first, inside Confirm's hold, so Cancel
    // and Esc wait. A touch that landed as it stopped already confirmed the
    // change, and then the password is not sent.
    const wasListening = listeningRef.current;
    relistenRef.current = wasListening;
    try {
      await model.submit({ kind: "password", password }, opening, wasListening ? stopListening : undefined);
    } finally {
      wipe();
    }
  }

  async function confirmWithTouch(): Promise<void> {
    if (model.busy) return;
    setTouching(true);
    wipe();
    try {
      await model.submit({ kind: "biometric" }, opening);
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
          <div className="vex-spend-reauth__field" data-vex-spend-reauth-field={silent ? "touch" : "password"}>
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
            {/* THE SILENT GLYPH'S CELL, after Show (macOS), drawn as the lock
              screen's: while the sensor listens main draws the system's own
              Touch ID glyph over this empty cell; otherwise the fingerprint
              key in the same cell listens again. */}
            {silent ? (
              listening ? (
                <span
                  ref={holdCell}
                  aria-hidden="true"
                  className="vex-unl__touch-key vex-unl__touch-glyph vex-spend-reauth__cell"
                  data-vex-spend-reauth-glyph="listening"
                />
              ) : (
                <button
                  ref={holdCell}
                  type="button"
                  aria-label={reauthTouchKey(biometricName(status.kind))}
                  title={reauthTouchKey(biometricName(status.kind))}
                  disabled={model.busy}
                  onClick={() => void listenSilently()}
                  className="vex-unl__touch-key vex-spend-reauth__cell"
                  data-vex-spend-reauth-glyph="idle"
                >
                  <FingerprintMark />
                </button>
              )
            ) : null}
          </div>
          {model.error !== null ? (
            <p id={`${PASSWORD_ID}-error`} className="text-xs text-danger" data-vex-spend-reauth-error="">
              {model.error}
            </p>
          ) : touchLine !== null ? (
            <p className="vex-spend-reauth__touch-note" data-vex-spend-reauth-touch-note="">
              {touchLine}
            </p>
          ) : null}
        </form>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="quiet" onClick={onClose} disabled={model.busy} data-vex-spend-reauth-cancel="">
          {CANCEL_KEY}
        </Button>
        {touchName !== null && !silent ? (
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
