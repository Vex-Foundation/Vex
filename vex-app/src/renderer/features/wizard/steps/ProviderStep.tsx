/**
 * Wizard Step 6 - Provider configuration (M10; PR6 redesign - glass).
 *
 * OpenRouter inline flow. Single "Verify and save" action does
 * verify-then-persist atomically (codex turn 2 RED #1):
 *
 *   1. Renderer reads apiKey from uncontrolled DOM ref + model from
 *      regular React state.
 *   2. Clears `apiKeyRef.current.value = ""` SYNCHRONOUSLY before
 *      the await (skill §14 - never park secrets in observer state).
 *   3. Calls `providerPersist({apiKey, model, provider:"openrouter"})`.
 *      Main process verifies via OpenRouter SDK (16-token chat
 *      completion, hard 15s timeout) BEFORE storing OPENROUTER_API_KEY
 *      in the encrypted vault and writing non-secret model/provider
 *      values to `.env`.
 *   4. On success → advance to the Review step (Phase 2: Mode + Wake
 *      are session-config, not wizard steps).
 *   5. On error → render specialised UI copy per VexErrorCode (fixed
 *      strings; SDK raw messages NEVER surfaced - codex turn 3
 *      YELLOW).
 *
 * Configured branch: when `envState.provider.configured` is true the
 * whole screen is delegated to `ConfiguredProviderPanel`, which shows
 * the three configured facts (key status, model, routing) and hosts an
 * inline delta editor able to save a model/endpoint change WITHOUT the
 * operator re-typing the API key. "Reconfigure" there falls back to
 * THIS file's full first-run form, unchanged.
 *
 * AGENT_MODEL is NOT a secret - model ids are public catalogue
 * entries - so it stays in React state. The OPENROUTER_API_KEY input
 * is the ONLY secret in this step.
 *
 * PR6 - `ModelBrandIcon` parses the `<provider>/<model>` prefix and
 * shows a matching brand SVG from `@thesvg/react` (DeepSeek, Anthropic,
 * OpenAI, …) both next to the model input AND in the skip-card summary.
 *
 * Chrome lives in `WizardStepPanel` - `data-vex-wizard-provider`
 * forwarded onto the panel root. The `<form>` carries the existing
 * `data-vex-wizard-provider-form="openrouter"` attribute via the
 * panel's typed `formProps.providerFormAttr` slot.
 */

import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { type ProviderName, type ProviderPersistInput } from "@shared/schemas/provider.js";
import { type WizardStepId } from "@shared/schemas/wizard.js";
import { Button } from "../../../components/ui/button.js";
import { Label } from "../../../components/ui/label.js";
import { PasswordField } from "../../../components/common/PasswordField.js";
import { useEnvState } from "../../../lib/api/onboarding.js";
import {
  persistProvider,
  useProviderEndpoints,
  useProviderModels,
  useInvalidateEnvStateAfterProviderWrite,
} from "../../../lib/api/provider.js";
import {
  useStepAdvance,
  type WizardFlowMode,
} from "../../../lib/api/wizard.js";
import { WizardStepPanel } from "../WizardStepPanel.js";
import { type ServerError } from "./provider/error-ui.js";
import { ConfiguredProviderPanel } from "./provider/ConfiguredProviderPanel.js";
import { ModelBrandIcon } from "./provider/ModelBrandIcon.js";
import { ModelPicker } from "./provider/ModelPicker.js";
import { EndpointPicker } from "./provider/EndpointPicker.js";
import { ProviderErrorAlert } from "./provider/ProviderErrorAlert.js";
import { RAIL_WARNING_CHROME } from "./step-chrome.js";
import { defaultProviderChoice, ProviderChoice } from "./provider/ProviderChoice.js";
import { VexCloudProviderForm } from "./provider/VexCloudProviderForm.js";
import { OpenAICompatibleProviderForm } from "./provider/OpenAICompatibleProviderForm.js";

export interface ProviderStepProps {
  readonly completedSteps: ReadonlyArray<WizardStepId>;
  readonly onAdvance: (next: WizardStepId) => void;
  readonly flowMode: WizardFlowMode;
  /**
   * Settings: the provider choice to show (a deep link names Vex Inference to
   * open its account). Null or absent shows the active provider. Showing a
   * choice saves nothing and never switches the provider.
   */
  readonly requestedChoice?: ProviderName | null;
  /** Settings: the operator pressed a provider choice (the route follows it). */
  readonly onChoiceChange?: (choice: ProviderName) => void;
}

const VERIFY_AND_SAVE_MIN_DELAY_MS = 0;

export function ProviderStep({
  completedSteps,
  onAdvance,
  flowMode,
  requestedChoice = null,
  onChoiceChange,
}: ProviderStepProps): JSX.Element {
  const envQuery = useEnvState();
  const stepAdvance = useStepAdvance();
  const invalidateEnvState = useInvalidateEnvStateAfterProviderWrite();

  const [model, setModel] = useState<string>("");
  /** Pinned endpoint tag, or `null` for "Auto (recommended)". */
  const [endpointTag, setEndpointTag] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [clientError, setClientError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<ServerError | null>(null);
  const [successLatencyMs, setSuccessLatencyMs] = useState<number | null>(null);
  /** The operator pressed Reconfigure on the configured provider's screen. */
  const [showOverride, setShowOverride] = useState(false);
  /** The operator's explicit pick or the requested one; until then the active provider decides. */
  const [choiceOverride, setChoiceOverride] = useState<ProviderName | null>(requestedChoice);
  // A later request (a deep link into the open section) shows its choice; the
  // echo of the operator's own press changes nothing.
  useEffect(() => {
    setChoiceOverride(requestedChoice);
  }, [requestedChoice]);
  const apiKeyRef = useRef<HTMLInputElement | null>(null);

  const env = envQuery.data?.ok === true ? envQuery.data.data : null;
  const providerState = env?.provider ?? null;
  const configured = providerState?.configured ?? false;
  const effectiveName = providerState?.name ?? null;
  const effectiveModel = providerState?.modelLabel ?? null;
  const effectiveEndpointTag = providerState?.endpointTag ?? null;
  // Vex Inference is pre-selected only when no provider is named yet; a named
  // one (an OpenRouter setup included) is never switched by the default.
  const choice: ProviderName = choiceOverride ?? defaultProviderChoice(env);
  const onChoose = useCallback(
    (next: ProviderName) => {
      // Pressing the option already in view changes nothing.
      if (next === choice) return;
      setChoiceOverride(next);
      // Another provider shows its full form (the configured screen belongs
      // to the active provider only); coming back to the configured one shows
      // its configured screen again.
      setShowOverride(false);
      onChoiceChange?.(next);
    },
    [choice, onChoiceChange],
  );
  // The configured screen shows only the provider in effect; any other choice
  // is that provider's full form.
  const showConfigured = configured && choice === effectiveName && !showOverride;
  const providerModels = useProviderModels(choice === "openrouter" && !showConfigured);
  const providerModelsResult = providerModels.data;
  const catalogueModels =
    providerModelsResult?.ok === true ? providerModelsResult.data.models : [];
  const catalogueFailed =
    providerModels.isError || providerModelsResult?.ok === false;

  // The provider (endpoint) select appears only for an EXACT catalogue match.
  // A manually typed or unlisted model id has no endpoint list we can
  // authorise a pin against, so it stays Auto-only - and this also guarantees
  // one fetch per selected model instead of one per keystroke.
  const selectedCatalogueModelId =
    catalogueModels.find((option) => option.modelId === model.trim())
      ?.modelId ?? null;
  const providerEndpoints = useProviderEndpoints(selectedCatalogueModelId);
  const providerEndpointsResult = providerEndpoints.data;
  const endpointOptions =
    providerEndpointsResult?.ok === true
      ? providerEndpointsResult.data.endpoints
      : [];
  const suggestedEndpointTag =
    providerEndpointsResult?.ok === true
      ? providerEndpointsResult.data.suggestedEndpointTag
      : null;
  const endpointsFailed =
    providerEndpoints.isError || providerEndpointsResult?.ok === false;

  // Changing the model invalidates any pin: endpoint tags are per-model, and
  // carrying one across would submit a tag main will (correctly) reject.
  const onModelChange = useCallback((next: string) => {
    setModel(next);
    setEndpointTag(null);
  }, []);

  const openLogsFolder = useCallback(() => {
    // Fire-and-forget one-shot action: opening the OS file manager has no
    // renderer state to track; failures are logged main-side.
    void window.vex.support.openLogsFolder().catch(() => undefined);
  }, []);

  const advanceToReview = useCallback(async () => {
    setClientError(null);
    const result = await stepAdvance.advance({
      flowMode,
      completedSteps,
      current: "provider",
      forwardNext: "review",
      onAdvance,
    });
    if (!result.ok) setClientError(result.message);
  }, [stepAdvance, flowMode, completedSteps, onAdvance]);

  const onSubmit = useCallback(
    async (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      setClientError(null);
      setServerError(null);
      setSuccessLatencyMs(null);

      const apiKeyRaw = apiKeyRef.current?.value ?? "";
      const apiKey = apiKeyRaw.trim();
      const modelTrim = model.trim();

      if (apiKey.length === 0) {
        setClientError("Enter your OpenRouter API key.");
        return;
      }
      if (modelTrim.length === 0) {
        setClientError(
          "Enter the OpenRouter model id (e.g. anthropic/claude-sonnet-4.5).",
        );
        return;
      }
      if (apiKey.length > 200 || modelTrim.length > 200) {
        setClientError(
          "API key and model id must each be shorter than 200 characters.",
        );
        return;
      }

      // Snapshot, clear ref SYNCHRONOUSLY before await (skill §14).
      // Omitting `endpointTag` is the Auto contract: main REMOVES any
      // previously persisted pin rather than leaving a stale one behind.
      const payload: ProviderPersistInput = {
        provider: "openrouter",
        apiKey,
        model: modelTrim,
        ...(endpointTag !== null && { endpointTag }),
      };
      if (apiKeyRef.current) {
        apiKeyRef.current.value = "";
      }
      setSubmitting(true);
      try {
        if (VERIFY_AND_SAVE_MIN_DELAY_MS > 0) {
          await new Promise((r) => setTimeout(r, VERIFY_AND_SAVE_MIN_DELAY_MS));
        }
        const result = await persistProvider(payload);
        if (!result.ok) {
          // `details.causeCode` is the errno-shaped cause code attached by
          // main (mapSdkError) - narrow defensively like AgentCoreStep's
          // `details.violation`.
          const causeCodeRaw = result.error.details?.causeCode;
          setServerError({
            code: result.error.code,
            correlationId: result.error.correlationId ?? null,
            causeCode:
              typeof causeCodeRaw === "string" ? causeCodeRaw : null,
          });
          return;
        }
        invalidateEnvState();
        setSuccessLatencyMs(result.data.verifiedLatencyMs);
        await advanceToReview();
      } finally {
        setSubmitting(false);
      }
    },
    [advanceToReview, endpointTag, invalidateEnvState, model],
  );

  // ── Configured screen ────────────────────────────────────────────
  // Owned by `ConfiguredProviderPanel`: status rows + an inline delta editor
  // that can save a model/routing change WITHOUT re-entering the API key.
  // "Reconfigure" still falls through to the full first-run form below.
  if (choice === "vexcloud") {
    // Vex Cloud is its own branch whether configured or not: the account
    // panel IS the configured screen (state, balance, wallets), and the model
    // pick saves without a key.
    return (
      <VexCloudProviderForm
        env={env}
        flowMode={flowMode}
        choice={<ProviderChoice value={choice} onChange={onChoose} />}
        activeModel={effectiveName === "vexcloud" ? effectiveModel : null}
        onSaved={advanceToReview}
        onContinueWithout={
          flowMode === "first-pass"
            ? () => {
                void advanceToReview();
              }
            : null
        }
        advancePending={stepAdvance.isPending}
        advanceError={clientError}
      />
    );
  }

  if (choice === "openai-compatible" && !showConfigured) {
    // The user's own provider has its own form: preset, address, key, model
    // and (for a model the table does not know) its context window. It
    // prefills the active setup and keeps a stored key left empty.
    return (
      <OpenAICompatibleProviderForm
        env={env}
        flowMode={flowMode}
        choice={<ProviderChoice value={choice} onChange={onChoose} />}
        onSaved={advanceToReview}
        onContinueWithout={
          flowMode === "first-pass"
            ? () => {
                void advanceToReview();
              }
            : null
        }
        advancePending={stepAdvance.isPending}
        advanceError={clientError}
      />
    );
  }

  if (showConfigured) {
    return (
      <ConfiguredProviderPanel
        env={env}
        providerName={effectiveName}
        activeModel={effectiveModel}
        activeEndpointTag={effectiveEndpointTag}
        flowMode={flowMode}
        onContinue={() => {
          void advanceToReview();
        }}
        onReconfigure={() => setShowOverride(true)}
        choice={<ProviderChoice value={choice} onChange={onChoose} />}
        continuePending={stepAdvance.isPending}
        advanceError={clientError}
      />
    );
  }

  // ── Form ─────────────────────────────────────────────────────────
  // The inference provider is OPTIONAL at setup (configure later in
  // Settings), but it carries the strongest consequence: without a
  // provider the agent cannot run inference at all. In the forward setup
  // flow we let the operator advance, surfacing that warning prominently.
  const showConfigureLater = flowMode === "first-pass";
  return (
    <WizardStepPanel
      panelDataAttr={{ kind: "provider", value: "form" }}
      flowMode={flowMode}
      env={env}
      title="Inference provider"
      description="OpenRouter is the model backend the agent thinks with. The key buys inference only - your wallet keys and vault contents are never sent to the model provider. Optional here, but the agent cannot run until one is configured."
      formProps={{
        onSubmit: (e) => {
          void onSubmit(e);
        },
        noValidate: true,
        providerFormAttr: "openrouter",
      }}
      footer={
        <>
          {showConfigureLater ? (
            <Button
              type="button"
              variant="quiet"
              onClick={() => {
                void advanceToReview();
              }}
              disabled={submitting || stepAdvance.isPending}
              data-vex-provider-configure-later
            >
              {stepAdvance.isPending
                ? "Continuing..."
                : "Continue without a provider"}
            </Button>
          ) : null}
          <Button type="submit" disabled={submitting || stepAdvance.isPending}>
            {submitting
              ? "Verifying..."
              : stepAdvance.isPending
                ? "Continuing..."
                : "Verify and save"}
          </Button>
        </>
      }
    >
      <div className="vex-wz-stack">
        <ProviderChoice value={choice} onChange={onChoose} disabled={submitting} />
        {showConfigureLater ? (
          <p
            role="status"
            data-vex-provider-configure-later-alert
            className={RAIL_WARNING_CHROME}
          >
            The agent cannot run any inference without a provider - it will
            stay idle until you add an OpenRouter key and model. You can do
            this later from Settings, but nothing will run until then.
          </p>
        ) : null}
        <div className="vex-wz-group">
          <Label htmlFor="vex-provider-key">OpenRouter API key</Label>
          <PasswordField
            id="vex-provider-key"
            ref={apiKeyRef}
            placeholder="sk-or-..."
            autoFocus
          />
          <p className="vex-wz-hint">
            <span>
              Create or copy your key at{" "}
              <a
                href="https://openrouter.ai/keys"
                target="_blank"
                rel="noreferrer"
                className="text-accent-primary underline underline-offset-2 hover:text-accent-hover"
              >
                openrouter.ai/keys
              </a>
              . Stored on this machine in your local config and sent only
              to OpenRouter when you invoke the agent.
            </span>
          </p>
        </div>

        <div className="vex-wz-group">
          <Label
            htmlFor="vex-provider-model"
            className="flex items-center gap-2"
          >
            <ModelBrandIcon modelId={model} size={16} />
            Model id
          </Label>
          <ModelPicker
            id="vex-provider-model"
            value={model}
            models={catalogueModels}
            loading={providerModels.isLoading}
            failed={catalogueFailed}
            disabled={submitting || stepAdvance.isPending}
            onChange={onModelChange}
            onRetry={() => {
              void providerModels.refetch();
            }}
          />
          <p className="vex-wz-hint">
            <span>
              Browse tool-capable models or enter any OpenRouter model id. View
              the full catalogue at{" "}
              <a
                href="https://openrouter.ai/models"
                target="_blank"
                rel="noreferrer"
                className="text-accent-primary underline underline-offset-2 hover:text-accent-hover"
              >
                openrouter.ai/models
              </a>
              .
            </span>
          </p>
        </div>

        {selectedCatalogueModelId !== null ? (
          <EndpointPicker
            id="vex-provider-endpoint"
            value={endpointTag}
            endpoints={endpointOptions}
            suggestedEndpointTag={suggestedEndpointTag}
            loading={providerEndpoints.isLoading}
            failed={endpointsFailed}
            disabled={submitting || stepAdvance.isPending}
            onChange={setEndpointTag}
            onRetry={() => {
              void providerEndpoints.refetch();
            }}
          />
        ) : null}

        {clientError ? (
          <p className="text-sm text-danger" role="alert">
            {clientError}
          </p>
        ) : null}

        {serverError ? (
          <ProviderErrorAlert
            error={serverError}
            onOpenLogsFolder={openLogsFolder}
          />
        ) : null}

        {successLatencyMs !== null ? (
          <div
            role="status"
            data-vex-provider-success="true"
            className="text-sm text-success"
          >
            OpenRouter verified ({successLatencyMs}ms). Changes apply the
            next time the agent starts.
          </div>
        ) : null}
      </div>
    </WizardStepPanel>
  );
}
