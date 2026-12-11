/**
 * Fallback (Settings > Models, the Own key side): "Use the built-in model
 * when my keys fail", off by default. The built-in model is Vex Inference, so
 * the switch can be on only while Vex Inference is signed in; otherwise it is
 * held off and says why. When on, the row names the Vex Inference model that
 * fallback runs.
 *
 * What it does (the engine's key failover): a chat turn that none of the
 * verified keys could serve, each refusing in a way that charged nothing,
 * continues on Vex Inference and the turn says so. A mission never moves.
 */

import { useId, type JSX } from "react";
import type { OwnKeysState } from "@shared/schemas/own-model-keys.js";

export function FallbackRow({
  state,
  busy,
  onToggle,
}: {
  readonly state: OwnKeysState;
  readonly busy: boolean;
  readonly onToggle: (on: boolean) => void;
}): JSX.Element {
  const id = useId();
  const helpId = useId();
  const blocked = state.fallback.blocked === "vex_signed_out";
  const on = state.fallback.on;
  return (
    <section className="vex-mdl-box" aria-labelledby={`${id}-title`} data-vex-models-fallback="">
      <header className="vex-mdl-box__head">
        <h3 id={`${id}-title`} className="vex-mdl-box__title">
          Fallback
        </h3>
      </header>
      <div className="vex-mdl-fallback">
        <div className="vex-mdl-fallback__text">
          <label htmlFor={id} className="vex-mdl-fallback__name">
            Use the built-in model when my keys fail
          </label>
          <p className="vex-mdl-help" id={helpId}>
            {blocked
              ? "Sign in to Vex Inference on its side of this page to turn this on. The built-in model runs there."
              : "Off by default. When on and none of your keys works, chats continue on Vex Inference, paid from your VEX balance, and are sent to that provider instead. Missions never switch."}
          </p>
          {on && state.fallback.model !== null ? (
            <p className="vex-mdl-help" data-vex-models-fallback-model="">
              Built-in model: <span className="font-mono vex-num">{state.fallback.model}</span>
            </p>
          ) : null}
        </div>
        <button
          id={id}
          type="button"
          role="switch"
          className="vex-switch"
          aria-checked={on}
          aria-describedby={helpId}
          disabled={busy || (blocked && !on)}
          data-vex-models-fallback-switch=""
          onClick={() => onToggle(!on)}
        />
      </div>
    </section>
  );
}
