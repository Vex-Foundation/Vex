/**
 * Composer seats (B18/B20/B21): the MODEL CELL that leads the composer row
 * (docs/design/H3-DESKTOP.md section 1.8), the options control the Lighter
 * desk keeps in its strip ("{model} HIGH"), and the legacy-plan chip.
 *
 * THE MODEL CELL is the model choice. In the box it holds the edged model
 * key: the provider's mark, the model id in mono and the chevron; the
 * picker's panel holds the levels (`ComposerModelMenu`). In a resolved agent
 * session the panel picks the session's model; on the welcome it lists them
 * and sets the level; in a mission session the key opens Settings, Models,
 * where the default model and the keys live. Its accessible name says the
 * model and its provider in words either way. The desk keeps its mark-only
 * cell (section 4.9).
 *
 * THE OPTIONS CONTROL is the desk's "DeepSeek V4.1 Flash 1017 HIGH": the
 * model the next turn runs on, as words, then the reasoning effort as its
 * caps word, the effort key (`ReasoningEffortSelect`, named "Reasoning
 * effort", its menu opening upward). The box has no options control: the
 * key names the model and the panel holds the levels.
 *
 * SHRINK CONTRACT (codex Bug 3). The frame and the name may shrink
 * (`min-w-0`, no `shrink-0`), and the model label owns the ellipsis. Labels
 * truncate FIRST; the trailing cluster never concedes.
 */

import { lazy, Suspense, type JSX, type ReactNode } from "react";
import { useUiStore } from "../../../stores/uiStore.js";
import { inferenceSettingsRoute } from "../../../stores/uiStore/shell-route.js";
import { useSessionPlan } from "../../../lib/api/sessions.js";
import { useAvailableModels } from "../../../lib/api/models.js";
import { Tooltip } from "../../../components/ui/tooltip.js";
import { providerNameSchema, type ProviderName } from "@shared/schemas/provider.js";
import { modelDisplayName } from "./model-display-name.js";
import {
  ComposerModelMenu,
  MODEL_CHIP_CLASS,
  ModelChipFace,
  type ComposerModelMenuProps,
} from "./ComposerModelMenu.js";
import { ComposerModelGlyph, MODEL_CELL_KEY_CLASS } from "./ComposerModelGlyph.js";
import { servedByName } from "./served-by.js";

// Lazy: the plan modal pulls the markdown pipeline - a heavy graph the
// composer must not pay for until the review actually opens.
const PlanDisplayModal = lazy(async () => ({
  default: (await import("../PlanDisplayModal.js")).PlanDisplayModal,
}));

/** The legacy plan seat: 30 high, 13 sans in ink 2 on the quiet frame. */
const SEAT_CHIP =
  "vex-composer-chip inline-flex h-[30px] min-w-0 items-center gap-1.5 px-2 font-sans text-[13px] leading-5 text-ink-secondary transition-colors duration-100 hover:bg-interactive-hover hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

export { modelDisplayName };

/**
 * The catalogue's entry for the model: its name (else its id), the routing
 * prefix trimmed, and the provider that serves it (`providerId`, the same
 * `AGENT_PROVIDER` read the env state reports), or null when the catalogue
 * has not resolved or names a provider this build does not know.
 */
function useModelEntry(modelId: string): {
  readonly name: string;
  readonly provider: ProviderName | null;
  readonly servedName: string | null;
} {
  const models = useAvailableModels();
  const entry =
    models.data?.ok === true
      ? models.data.data.models.find((model) => model.modelId === modelId)
      : undefined;
  const name =
    entry !== undefined && typeof entry.displayName === "string" && entry.displayName.length > 0
      ? entry.displayName
      : modelId;
  const provider = providerNameSchema.safeParse(entry?.providerId);
  return {
    name: modelDisplayName(name),
    provider: provider.success ? provider.data : null,
    servedName: servedByName(entry),
  };
}

/**
 * The display-only model key, in the model cell where the model cannot be
 * picked here (a mission session, or before the catalogue answers): the
 * key's face without the chevron, and a press opens Settings, Models.
 */
function ModelSettingsKey({
  modelId,
  face,
}: {
  readonly modelId: string;
  readonly face: "chip" | "cell";
}): JSX.Element {
  const setShellRoute = useUiStore((s) => s.setShellRoute);
  const { provider, servedName } = useModelEntry(modelId);
  // The mark shows WHO serves the model (Vex Inference or OpenRouter); the
  // accessible name and the tooltip say it in words. An unknown provider
  // draws the line model glyph and claims nothing.
  const served = servedName === null ? "" : ` on ${servedName}`;
  return (
    <Tooltip label={`${modelId}${served} - change it in Settings`} side="top" delayMs={300}>
      <button
        type="button"
        data-vex-area="composer-model-chip"
        aria-label={`Model: ${modelId}${served}. Opens Settings, Models.`}
        className={face === "cell" ? MODEL_CELL_KEY_CLASS : MODEL_CHIP_CLASS}
        onClick={() => setShellRoute(inferenceSettingsRoute(null))}
      >
        {face === "cell" ? (
          <ComposerModelGlyph provider={provider} />
        ) : (
          <ModelChipFace modelId={modelId} provider={provider} chevron={false} />
        )}
      </button>
    </Tooltip>
  );
}

/**
 * The model cell: the picker for a session that can pick (and the welcome),
 * else the key to Settings. With no model resolved yet the cell stands
 * empty, so the row keeps its cells.
 */
export function ComposerModelCell({
  modelId,
  menu,
  face = "chip",
}: {
  readonly modelId: string | null;
  /** The picker (F06); absent shows the Settings key. */
  readonly menu?: Omit<ComposerModelMenuProps, "modelId" | "face">;
  /** `chip` (the box) or `cell` (the desk's mark-only cell). */
  readonly face?: "chip" | "cell";
}): JSX.Element {
  if (modelId === null) {
    return <div aria-hidden data-vex-area="composer-model-cell" className="vex-composer-model" />;
  }
  return menu !== undefined ? (
    <ComposerModelMenu modelId={modelId} face={face} {...menu} />
  ) : (
    <ModelSettingsKey modelId={modelId} face={face} />
  );
}

/** The model the next turn runs on, as words: the catalogue's name, else the id. */
function ModelName({ modelId }: { readonly modelId: string }): JSX.Element {
  const { name } = useModelEntry(modelId);
  return (
    <span
      data-vex-model-label
      title={modelId}
      className="vex-composer-options__model min-w-0 max-w-48 truncate font-sans text-[13px] leading-5 text-ink-primary"
    >
      {name}
    </span>
  );
}

/** The words before the effort key in D2's model cell ("Reasoning: High"). */
export const REASONING_PREFIX = "Reasoning:";

/**
 * The options control: the model's name, then the effort key (the menu, or
 * its quiet placeholder while the catalogue loads). D2 sets it in the bottom
 * row's model cell (docs/design/H3-DESKTOP.md section 6.5), the name over
 * "Reasoning: High", the effort key's own word and chevron after the words;
 * the words stand only before a real effort key (`reasoning`), never before
 * a value nobody has read yet. Renders nothing when neither half has
 * anything to show.
 */
export function ComposerOptions({
  modelId,
  effort,
  reasoning = false,
}: {
  readonly modelId: string | null;
  /** The effort key, or `null` when the model has no reasoning selector. */
  readonly effort: ReactNode | null;
  /** `effort` is the real effort key, so "Reasoning:" may stand before it. */
  readonly reasoning?: boolean;
}): JSX.Element | null {
  if (modelId === null && effort === null) return null;
  return (
    <div
      data-vex-area="composer-options"
      className="vex-composer-options min-w-0"
    >
      {modelId === null ? null : <ModelName modelId={modelId} />}
      {effort === null ? null : (
        <span className="vex-composer-options__reasoning min-w-0">
          {reasoning ? (
            <span className="vex-composer-options__prefix" aria-hidden="true">
              {REASONING_PREFIX}
            </span>
          ) : null}
          {effort}
        </span>
      )}
    </div>
  );
}


/**
 * Legacy Plan Mode chip: renders only for a session that still carries an
 * enabled pre-retirement plan (the same gate as the mission rail badge) and
 * opens the read-only `PlanDisplayModal`.
 */
export function ComposerPlanChip({
  sessionId,
  missionStatus,
  open,
  onOpenChange,
}: {
  readonly sessionId: string | null;
  readonly missionStatus: string | null;
  /** Controlled by the composer so the /plan command drives the same modal. */
  readonly open: boolean;
  readonly onOpenChange: (next: boolean) => void;
}): JSX.Element | null {
  const planQuery = useSessionPlan(sessionId);
  const plan = planQuery.data?.ok ? planQuery.data.data : null;
  if (sessionId === null || plan === null || !plan.enabled) return null;
  return (
    <>
      <button
        type="button"
        data-vex-area="composer-plan-chip"
        data-accepted={plan.accepted ? "true" : "false"}
        aria-label="Review the legacy action plan"
        className={SEAT_CHIP}
        onClick={() => onOpenChange(true)}
      >
        <span data-vex-plan-label className="min-w-0 truncate">
          Plan{plan.accepted ? "" : " · unaccepted"}
        </span>
      </button>
      {open ? (
        <Suspense fallback={null}>
          <PlanDisplayModal
            sessionId={sessionId}
            missionStatus={missionStatus}
            open={open}
            onOpenChange={onOpenChange}
          />
        </Suspense>
      ) : null}
    </>
  );
}
