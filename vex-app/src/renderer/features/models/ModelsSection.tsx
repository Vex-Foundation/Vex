/**
 * Settings > Models (VEX Cloud's Models page, spec 14.14, in Desktop's kit):
 * how chats are paid for, on one page with two sides.
 *
 * ```
 * head          "Models" and the lead (the switch names the side, so the head
 *               draws no status word; the Settings nav row keeps it)
 * switch        VEX INFERENCE (RECOMMENDED tag) | OWN KEY (the default key's mark)
 * tabpanel      VexInferenceSide: the account, balance, Quick top-up, the sections
 *               OwnKeysSide: Your API keys, Add key, Fallback
 * ```
 *
 * The switch only changes the view. It opens on the side chats run on now
 * (or the one a deep link names); which provider runs chats changes only by
 * the side's own key ("Use Vex Inference for chats", "Use my keys for chats",
 * or the first key added while nothing else is set up).
 *
 * The section keeps its internal id `inference`, so every existing deep link
 * (`inferenceSettingsRoute`) still lands here: `vexcloud` opens the Vex
 * Inference side, any other provider the Own key side.
 */

import { useId, useRef, useState, type JSX, type KeyboardEvent } from "react";
import type { EnvState } from "@shared/schemas/onboarding.js";
import type { ProviderName } from "@shared/schemas/provider.js";
import type { OwnKeyProviderId } from "@shared/schemas/own-model-keys.js";
import { ProviderMark } from "../../components/common/ProviderMark.js";
import { Tag } from "../../components/ui/stamp.js";
import { useOwnKeys } from "../../lib/api/own-keys.js";
import { SettingsHead } from "../appShell/screens/SettingsScreen/SettingsHead.js";
import { VexInferenceSide } from "../vexCloud/models/VexInferenceSide.js";
import { OwnKeyMark } from "./OwnKeyMark.js";
import { OwnKeysSide } from "./OwnKeysSide.js";
import { initialSide, sideRoute, type ModelsSide } from "./own-key-view.js";

export const MODELS_LEAD = "How chats are paid for: your Vex Inference account, or your own API keys.";

const SIDES: readonly ModelsSide[] = ["vex", "keys"];

export function ModelsSection({
  env,
  requested,
  addKey = null,
  onSideChange,
}: {
  readonly env: EnvState | null;
  /** The provider a deep link named; `null` opens the side chats run on. */
  readonly requested: ProviderName | null;
  /** Opens Add key on this provider (the picker's Connect), on the Own key side. */
  readonly addKey?: OwnKeyProviderId | null;
  readonly onSideChange?: (provider: ProviderName) => void;
}): JSX.Element {
  const active = env?.provider.configured === true ? env.provider.name : null;
  const [side, setSide] = useState<ModelsSide>(() => (addKey !== null ? "keys" : initialSide(requested, active)));
  const ownKeys = useOwnKeys();
  const defaultKey = ownKeys.data?.ok === true ? ownKeys.data.data.keys.find((key) => key.isDefault) : undefined;
  const baseId = useId();
  const tabRefs = useRef<Record<ModelsSide, HTMLButtonElement | null>>({ vex: null, keys: null });

  const choose = (next: ModelsSide): void => {
    setSide(next);
    onSideChange?.(sideRoute(next));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    const index = SIDES.indexOf(side);
    const next =
      event.key === "Home"
        ? SIDES[0]
        : event.key === "End"
          ? SIDES[SIDES.length - 1]
          : SIDES[(index + (event.key === "ArrowRight" ? 1 : SIDES.length - 1)) % SIDES.length];
    if (next === undefined) return;
    choose(next);
    tabRefs.current[next]?.focus();
  };

  const tabId = (value: ModelsSide): string => `${baseId}-tab-${value}`;
  const panelId = `${baseId}-panel`;

  return (
    <div className="vex-mdl" data-vex-models="" data-vex-models-side={side}>
      <SettingsHead title="Models" status={null} lead={MODELS_LEAD} />
      <div role="tablist" aria-label="Models source" className="vex-mdl-switch" onKeyDown={onKeyDown}>
        <button
          ref={(node) => {
            tabRefs.current.vex = node;
          }}
          id={tabId("vex")}
          type="button"
          role="tab"
          aria-selected={side === "vex"}
          aria-controls={panelId}
          tabIndex={side === "vex" ? 0 : -1}
          className="vex-mdl-switch__tab"
          data-vex-models-tab="vex"
          onClick={() => choose("vex")}
        >
          <ProviderMark provider="vexcloud" size={16} />
          <span>Vex Inference</span>
          <Tag className="vex-mdl-tag">Recommended</Tag>
        </button>
        <button
          ref={(node) => {
            tabRefs.current.keys = node;
          }}
          id={tabId("keys")}
          type="button"
          role="tab"
          aria-selected={side === "keys"}
          aria-controls={panelId}
          tabIndex={side === "keys" ? 0 : -1}
          className="vex-mdl-switch__tab"
          data-vex-models-tab="keys"
          onClick={() => choose("keys")}
        >
          <OwnKeyMark provider={defaultKey?.provider ?? "openrouter"} size={16} />
          <span>Own key</span>
        </button>
      </div>
      <div role="tabpanel" id={panelId} aria-labelledby={tabId(side)} className="vex-mdl-panel">
        {side === "vex" ? <VexInferenceSide /> : <OwnKeysSide addKey={addKey} />}
      </div>
    </div>
  );
}
