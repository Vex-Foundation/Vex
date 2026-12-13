/**
 * The lock screen's "Use your recovery code" view (docs/design/H3-DESKTOP.md
 * section 4.26), in the form's place in the column when a code is set up and
 * the person pressed "I forgot my password".
 *
 * The code field is uncontrolled, like the password's (skill §14): only
 * whether it is empty crosses into React state. A typo or a pasted seed
 * phrase is caught here, before main is asked (`parseRecoveryCode`); main
 * reads the code again and decides. A wrong code and the throttle's countdown
 * are one ink line under the field, as for a wrong password: the code passes
 * the same throttle. On success main holds the vault until a new password is
 * chosen, and the parent shows that screen next.
 *
 * "I don't have my code - set up a new vault" leads to the existing reset
 * panel, unchanged.
 */

import { useEffect, useRef, useState, type FormEvent, type JSX } from "react";
import { parseRecoveryCode, RECOVERY_CODE_PARSE_COPY } from "@shared/vault-recovery-code.js";
import { Button } from "../../../components/ui/button.js";
import { Label } from "../../../components/ui/label.js";
import { StageSquare } from "../../../components/onboarding/StageFrame.js";
import { getErrorCopy } from "../../../lib/errors/error-copy.js";
import { cn } from "../../../lib/utils.js";
import {
  BACK_KEY,
  NO_CODE_KEY,
  RECOVER_BUSY_KEY,
  RECOVER_HINT,
  RECOVER_KEY,
  RECOVER_LABEL,
  RECOVER_LINE,
  RECOVER_TITLE,
} from "./recovery-copy.js";

export interface RecoveryCodeViewProps {
  /** The vault is open and held: the new-password screen comes next. */
  readonly onOpened: () => void;
  readonly onBack: () => void;
  /** The person has no code: the existing "Set up a new vault?" panel. */
  readonly onNoCode: () => void;
}

interface ThrottleState {
  readonly message: string;
  readonly retryAtMs: number;
}

const FIELD_ID = "vex-unlock-recovery-code";

export function RecoveryCodeView({ onOpened, onBack, onNoCode }: RecoveryCodeViewProps): JSX.Element {
  const codeRef = useRef<HTMLInputElement | null>(null);
  const [hasInput, setHasInput] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [throttle, setThrottle] = useState<ThrottleState | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (throttle === null) return;
    if (throttle.retryAtMs <= Date.now()) {
      setThrottle(null);
      return;
    }
    const id = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= throttle.retryAtMs) {
        window.clearInterval(id);
        setThrottle(null);
      }
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [throttle]);

  const remainingMs = throttle !== null ? Math.max(0, throttle.retryAtMs - now) : 0;
  const throttleActive = throttle !== null && remainingMs > 0;
  const disabled = pending || throttleActive;

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (disabled) return;
    const code = codeRef.current?.value ?? "";
    const parsed = parseRecoveryCode(code);
    if (!parsed.ok) {
      setError(RECOVERY_CODE_PARSE_COPY[parsed.reason]);
      codeRef.current?.focus();
      return;
    }
    setPending(true);
    setError(null);
    try {
      const result = await window.vex.vaultRecovery.recover({ code });
      if (!result.ok) {
        if (result.error.code === "secrets.unlock_throttled" && typeof result.error.retryAfterMs === "number") {
          setThrottle({ message: getErrorCopy(result.error).message, retryAtMs: Date.now() + result.error.retryAfterMs });
          setNow(Date.now());
          return;
        }
        // Main's own sentence: a wrong code, a stale or damaged record.
        setError(result.error.message);
        codeRef.current?.focus();
        return;
      }
      if (codeRef.current !== null) codeRef.current.value = "";
      setHasInput(false);
      onOpened();
    } catch {
      setError("Vex could not reach the vault. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-labelledby="vex-unlock-recovery-title" className="vex-unl__form" data-vex-unlock-recovery="code">
      <h1 id="vex-unlock-recovery-title" className="vex-lock__title">
        {RECOVER_TITLE}
      </h1>
      <p className="vex-lock__lead">{RECOVER_LINE}</p>
      <form
        onSubmit={(event) => {
          void onSubmit(event);
        }}
        className="vex-unl__fields"
        noValidate
      >
        <Label htmlFor={FIELD_ID} className="vex-unl__lab">
          {RECOVER_LABEL}
        </Label>
        <div className="vex-unl__field" data-throttled={throttleActive ? "" : undefined}>
          <input
            id={FIELD_ID}
            ref={codeRef}
            type="text"
            className="vex-unl__code"
            placeholder={RECOVER_HINT}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            maxLength={200}
            aria-invalid={error !== null ? true : undefined}
            disabled={disabled}
            onInput={(event) => {
              setHasInput(event.currentTarget.value.length > 0);
              if (error !== null) setError(null);
            }}
          />
          <span aria-hidden className={cn("vex-unl__stroke vex-sign-stroke", pending && "vex-sign-stroke--signing")} />
        </div>
        {throttleActive ? (
          <div className="vex-unl__alert" data-vex-unlock-alert="throttle">
            <StageSquare kind="ink" />
            <span role="alert" data-vex-unlock-throttle="active">
              {throttle.message} <span className="vex-num">({Math.ceil(remainingMs / 1000)}s)</span>
            </span>
          </div>
        ) : error !== null ? (
          <div className="vex-unl__alert" data-vex-unlock-alert="recovery">
            <StageSquare kind="failed" />
            <span role="alert">{error}</span>
          </div>
        ) : null}
        <div className="vex-unl__acts">
          <Button type="button" variant="ink" disabled={pending} onClick={onBack} className="vex-pre-key" data-vex-unlock-recovery-back="">
            {BACK_KEY}
          </Button>
          <Button
            type="submit"
            variant="armed"
            data-armed={hasInput}
            data-busy={pending ? "" : undefined}
            disabled={disabled}
            className="vex-unl__go"
            data-vex-unlock-recovery-open=""
          >
            {pending ? (
              RECOVER_BUSY_KEY
            ) : (
              <>
                {RECOVER_KEY}
                <span aria-hidden>→</span>
              </>
            )}
          </Button>
        </div>
      </form>
      <button type="button" disabled={pending} onClick={onNoCode} className="vex-unl__forgot" data-vex-unlock-recovery-none="">
        {NO_CODE_KEY}
        <span aria-hidden>→</span>
      </button>
    </section>
  );
}
