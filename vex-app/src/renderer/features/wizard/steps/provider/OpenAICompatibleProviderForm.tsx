/**
 * The provider step's "your own provider" branch: any OpenAI-compatible
 * endpoint, picked by preset (OpenAI, DeepSeek, Groq, Mistral, xAI, Ollama,
 * LM Studio) or by a custom address.
 *
 * What the user does: pick a preset, type the address (Custom only) and the
 * key (where one is needed), load the endpoint's models, pick one and save.
 * Main checks everything with ONE real tool-carrying call before anything is
 * written, then stores the key in the encrypted vault under this preset's
 * own name.
 *
 * Secret handling, the same rule as the OpenRouter form: the key lives only
 * in an UNCONTROLLED field, is read at call time, and is cleared from the
 * field synchronously before the save is awaited. It is never put in React
 * state, a query cache or a mutation. A stored key never comes back from
 * main: the form only learns that one exists.
 *
 * The context window: a model the bundled price table does not know (every
 * local or Custom model, and a hosted model newer than the table) has no
 * known window, so the form ASKS for it and sends it with the save; main
 * refuses the save without it. Without this, the engine would size every
 * turn to the global context limit instead of the model's real window.
 *
 * Prices: a model with no known price is marked "unpriced": its cost is
 * shown as unknown, never as $0. Known prices come from a dated table, and
 * the form says the date.
 */

import { useCallback, useId, useMemo, useRef, useState, type FormEvent, type JSX, type ReactNode } from "react";
import type { EnvState } from "@shared/schemas/onboarding.js";
import {
  BASE_URL_REJECTION_COPY,
  MODEL_CONTEXT_WINDOW_MAX,
  MODEL_CONTEXT_WINDOW_MIN,
  OPENAI_COMPATIBLE_PRESETS,
  checkOpenAICompatibleBaseUrl,
  listOpenAICompatiblePresets,
  type OpenAICompatibleModelOption,
  type OpenAICompatiblePresetId,
  type ProviderModelOption,
  type ProviderPersistInput,
} from "@shared/schemas/provider.js";
import { PasswordField } from "../../../../components/common/PasswordField.js";
import { Button } from "../../../../components/ui/button.js";
import { Input } from "../../../../components/ui/input.js";
import { Label } from "../../../../components/ui/label.js";
import { SelectMenu } from "../../../../components/ui/select-menu.js";
import {
  listOpenAICompatibleModels,
  persistProvider,
  useInvalidateEnvStateAfterProviderWrite,
} from "../../../../lib/api/provider.js";
import type { WizardFlowMode } from "../../../../lib/api/wizard.js";
import { WizardStepPanel } from "../../WizardStepPanel.js";
import { ModelPicker } from "./ModelPicker.js";

export interface OpenAICompatibleProviderFormProps {
  readonly env: EnvState | null;
  readonly flowMode: WizardFlowMode;
  /** The provider choice, rendered at the top. */
  readonly choice: ReactNode;
  readonly onSaved: () => Promise<void>;
  /** First-pass setup only: advance without a provider. */
  readonly onContinueWithout: (() => void) | null;
  readonly advancePending: boolean;
  readonly advanceError: string | null;
}

interface LoadedModels {
  readonly models: readonly OpenAICompatibleModelOption[];
  readonly source: "endpoint" | "suggested";
  readonly priceTableDate: string;
}

const UNKNOWN_TOOL_SUPPORT_NOTE = "tool support unknown";
const UNPRICED_NOTE = "unpriced";

/** A list row in the shape the shared model picker draws. */
function pickerOption(option: OpenAICompatibleModelOption, presetId: string): ProviderModelOption {
  return {
    modelId: option.modelId,
    displayName: option.modelId,
    providerId: presetId,
    contextLength: option.contextLength,
    pricingInputPerMillion: option.pricingInputPerMillion,
    pricingOutputPerMillion: option.pricingOutputPerMillion,
  };
}

/** The whole-number window the user typed, or `null` when it is not usable. */
export function parseContextWindow(raw: string): number | null {
  const text = raw.replace(/[\s,_]/g, "");
  if (!/^\d+$/.test(text)) return null;
  const value = Number.parseInt(text, 10);
  return value >= MODEL_CONTEXT_WINDOW_MIN && value <= MODEL_CONTEXT_WINDOW_MAX ? value : null;
}

export function OpenAICompatibleProviderForm({
  env,
  flowMode,
  choice,
  onSaved,
  onContinueWithout,
  advancePending,
  advanceError,
}: OpenAICompatibleProviderFormProps): JSX.Element {
  const invalidateEnvState = useInvalidateEnvStateAfterProviderWrite();
  const active = env?.provider.name === "openai-compatible" ? env.provider : null;
  const presetLabelId = useId();

  const [presetId, setPresetId] = useState<OpenAICompatiblePresetId>(active?.preset ?? "openai");
  const preset = OPENAI_COMPATIBLE_PRESETS[presetId];
  const sameAsActive = active?.preset === presetId;
  const [address, setAddress] = useState<string>(
    presetId === "custom" && sameAsActive ? (active?.baseUrl ?? "") : "",
  );
  const [model, setModel] = useState<string>(sameAsActive ? (active?.modelLabel ?? "") : "");
  const [windowText, setWindowText] = useState<string>(
    sameAsActive && active?.contextWindow != null ? String(active.contextWindow) : "",
  );
  const apiKeyRef = useRef<HTMLInputElement | null>(null);

  const [loaded, setLoaded] = useState<LoadedModels | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMs, setSavedMs] = useState<number | null>(null);

  const keyStored = sameAsActive && active?.keyStored === true;
  const addressCheck = preset.baseUrl === null ? checkOpenAICompatibleBaseUrl(address) : null;
  const addressProblem =
    addressCheck !== null && !addressCheck.ok && address.trim().length > 0
      ? BASE_URL_REJECTION_COPY[addressCheck.reason]
      : null;
  const addressReady = preset.baseUrl !== null || addressCheck?.ok === true;

  const selected = useMemo(
    () => loaded?.models.find((option) => option.modelId === model.trim()) ?? null,
    [loaded, model],
  );
  // Ask whenever the table does not vouch for the window: a listed model
  // with no window, or an id typed by hand that the list does not have.
  const needsWindow = model.trim().length > 0 && (selected === null || selected.contextLength === null);
  const parsedWindow = parseContextWindow(windowText);

  const pickerModels = useMemo(
    () => (loaded?.models ?? []).map((option) => pickerOption(option, presetId)),
    [loaded, presetId],
  );
  const noteFor = useCallback(
    (option: ProviderModelOption): string | null => {
      const row = loaded?.models.find((candidate) => candidate.modelId === option.modelId);
      if (row === undefined) return null;
      const notes: string[] = [];
      if (row.toolSupport === "unknown") notes.push(UNKNOWN_TOOL_SUPPORT_NOTE);
      if (row.pricingInputPerMillion === null || row.pricingOutputPerMillion === null) notes.push(UNPRICED_NOTE);
      return notes.length === 0 ? null : notes.join(" · ");
    },
    [loaded],
  );

  const choosePreset = useCallback(
    (next: string): void => {
      const id = next as OpenAICompatiblePresetId;
      if (!(id in OPENAI_COMPATIBLE_PRESETS)) return;
      setPresetId(id);
      // Nothing from one vendor carries to another: not the list, the model,
      // the address or a typed key.
      setLoaded(null);
      setListError(null);
      setError(null);
      setSavedMs(null);
      const keepActive = active?.preset === id;
      setModel(keepActive ? (active?.modelLabel ?? "") : "");
      setAddress(id === "custom" && keepActive ? (active?.baseUrl ?? "") : "");
      setWindowText(keepActive && active?.contextWindow != null ? String(active.contextWindow) : "");
      if (apiKeyRef.current) apiKeyRef.current.value = "";
    },
    [active],
  );

  const loadModels = useCallback(async (): Promise<void> => {
    setListError(null);
    if (!addressReady) {
      setListError("Enter a valid endpoint address first.");
      return;
    }
    const typedKey = apiKeyRef.current?.value.trim() ?? "";
    setLoading(true);
    try {
      const result = await listOpenAICompatibleModels({
        preset: presetId,
        ...(preset.baseUrl === null && { baseUrl: address.trim() }),
        ...(typedKey.length > 0 && { apiKey: typedKey }),
      });
      if (!result.ok) {
        setLoaded(null);
        setListError(result.error.message);
        return;
      }
      setLoaded(result.data);
    } finally {
      setLoading(false);
    }
  }, [address, addressReady, preset.baseUrl, presetId]);

  const onSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();
      setError(null);
      setSavedMs(null);
      const modelId = model.trim();
      const typedKey = apiKeyRef.current?.value.trim() ?? "";

      if (!addressReady) {
        setError(addressProblem ?? "Enter the endpoint address.");
        return;
      }
      if (preset.keyRequirement === "required" && typedKey.length === 0 && !keyStored) {
        setError(`Enter your ${preset.displayName} API key.`);
        return;
      }
      if (modelId.length === 0 || modelId.length > 200 || typedKey.length > 200) {
        setError("Enter a model id shorter than 200 characters.");
        return;
      }
      if (needsWindow && parsedWindow === null) {
        setError(
          `Enter the model's context window in tokens (${MODEL_CONTEXT_WINDOW_MIN.toLocaleString("en-US")} to ${MODEL_CONTEXT_WINDOW_MAX.toLocaleString("en-US")}).`,
        );
        return;
      }

      const payload: ProviderPersistInput = {
        provider: "openai-compatible",
        preset: presetId,
        model: modelId,
        ...(preset.baseUrl === null && { baseUrl: address.trim() }),
        ...(typedKey.length > 0 && { apiKey: typedKey }),
        ...(needsWindow && parsedWindow !== null && { contextWindow: parsedWindow }),
      };
      // Cleared before the await: the key is never held past this point.
      if (apiKeyRef.current) apiKeyRef.current.value = "";
      setSubmitting(true);
      try {
        const result = await persistProvider(payload);
        if (!result.ok) {
          // Main's copy names the preset and carries no key or address.
          setError(result.error.message);
          return;
        }
        invalidateEnvState();
        setSavedMs(result.data.verifiedLatencyMs);
        await onSaved();
      } finally {
        setSubmitting(false);
      }
    },
    [
      address,
      addressProblem,
      addressReady,
      invalidateEnvState,
      keyStored,
      model,
      needsWindow,
      onSaved,
      parsedWindow,
      preset.baseUrl,
      preset.displayName,
      preset.keyRequirement,
      presetId,
    ],
  );

  const busy = submitting || advancePending || loading;
  const presetOptions = listOpenAICompatiblePresets().map((option) => ({
    value: option.id,
    label: option.local ? `${option.displayName} (on this computer)` : option.displayName,
  }));
  const keyHint =
    preset.keyRequirement === "required"
      ? keyStored
        ? `Your ${preset.displayName} key is stored. Leave this empty to keep it.`
        : `Required. Stored in the encrypted vault on this computer and sent only to ${preset.displayName}.`
      : keyStored
        ? "A key is stored for this endpoint. Leave this empty to keep it."
        : "Only if the endpoint asks for one. Stored in the encrypted vault on this computer.";

  return (
    <WizardStepPanel
      panelDataAttr={{ kind: "provider", value: "form" }}
      flowMode={flowMode}
      env={env}
      title="Inference provider"
      description="Run the agent on your own model provider: a hosted API with your key, a model on this computer, or any OpenAI-compatible address. Your wallet keys and vault contents never leave this computer; only the conversation is sent to the model."
      formProps={{
        onSubmit: (event) => {
          void onSubmit(event);
        },
        noValidate: true,
        providerFormAttr: "openai-compatible",
      }}
      footer={
        <>
          {onContinueWithout !== null ? (
            <Button type="button" variant="quiet" onClick={onContinueWithout} disabled={busy}>
              {advancePending ? "Continuing..." : "Continue without a provider"}
            </Button>
          ) : null}
          <Button type="submit" disabled={busy || model.trim().length === 0}>
            {submitting ? "Checking..." : advancePending ? "Continuing..." : `Use ${preset.displayName}`}
          </Button>
        </>
      }
    >
      <div className="vex-wz-stack">
        {choice}

        <div className="vex-wz-group">
          <Label id={presetLabelId}>Provider</Label>
          <SelectMenu
            value={presetId}
            options={presetOptions}
            onChange={choosePreset}
            ariaLabelledBy={presetLabelId}
            disabled={busy}
          />
          {preset.local ? (
            <p className="vex-wz-hint" data-vex-provider-local-note="">
              <span>
                Runs on this computer, so nothing is billed. Local models are often weak at tool calling: Vex refuses
                any malformed tool call before it can reach an approval.
              </span>
            </p>
          ) : null}
        </div>

        <div className="vex-wz-group">
          <Label htmlFor="vex-provider-oac-address">Endpoint address</Label>
          {preset.baseUrl === null ? (
            <>
              <Input
                id="vex-provider-oac-address"
                type="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://llm.example.com/v1"
                value={address}
                disabled={busy}
                aria-invalid={addressProblem !== null}
                onChange={(event) => {
                  setAddress(event.target.value);
                  setLoaded(null);
                }}
                className="font-mono text-[14px]"
              />
              <p className="vex-wz-hint">
                <span>
                  {addressProblem ??
                    "Any OpenAI-compatible base address. https for any host; plain http only for localhost or 127.0.0.1."}
                </span>
              </p>
            </>
          ) : (
            <p id="vex-provider-oac-address" className="font-mono text-[13px] text-ink-secondary">
              {preset.baseUrl}
            </p>
          )}
        </div>

        <div className="vex-wz-group">
          <Label htmlFor="vex-provider-oac-key">
            {preset.displayName} API key{preset.keyRequirement === "optional" ? " (optional)" : ""}
          </Label>
          <PasswordField id="vex-provider-oac-key" ref={apiKeyRef} placeholder={keyStored ? "Stored" : ""} />
          <p className="vex-wz-hint">
            <span>{keyHint}</span>
          </p>
        </div>

        <div className="vex-wz-group">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="vex-provider-oac-model">Model</Label>
            <button
              type="button"
              className="vex-wz-link"
              disabled={busy || !addressReady}
              onClick={() => {
                void loadModels();
              }}
            >
              {loading ? "Loading models..." : loaded === null ? "Load models" : "Reload models"}
            </button>
          </div>
          <ModelPicker
            id="vex-provider-oac-model"
            value={model}
            models={pickerModels}
            loading={loading}
            failed={listError !== null}
            disabled={submitting || advancePending}
            onChange={setModel}
            onRetry={() => {
              void loadModels();
            }}
            sourceName={preset.displayName}
            noteFor={noteFor}
          />
          {listError !== null ? (
            <p className="text-sm text-ink-primary" role="alert" data-vex-provider-list-error="">
              {listError}
            </p>
          ) : null}
          <p className="vex-wz-hint">
            <span>
              {loaded === null
                ? "Load the endpoint's models, or type a model id."
                : loaded.source === "suggested"
                  ? "This endpoint has no model list. Suggestions are shown; any model id may be typed."
                  : `Models from ${preset.displayName} that can call tools.`}{" "}
              {loaded !== null
                ? `Windows and prices come from the models.dev table of ${loaded.priceTableDate}; your bill may differ. An unpriced model's cost is shown as unknown.`
                : null}
            </span>
          </p>
          {selected?.toolSupport === "unknown" ? (
            <p className="vex-wz-hint" data-vex-provider-tool-note="">
              <span>Tool support unknown: Vex cannot confirm this model calls tools well. The save makes one test call.</span>
            </p>
          ) : null}
        </div>

        {needsWindow ? (
          <div className="vex-wz-group" data-vex-provider-context-window="">
            <Label htmlFor="vex-provider-oac-window">Context window (tokens)</Label>
            <Input
              id="vex-provider-oac-window"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="e.g. 32768"
              value={windowText}
              disabled={busy}
              aria-invalid={windowText.trim().length > 0 && parsedWindow === null}
              onChange={(event) => setWindowText(event.target.value)}
              className="font-mono vex-num text-[14px]"
            />
            <p className="vex-wz-hint">
              <span>
                Vex does not know this model&apos;s context window. Enter it from the model&apos;s page (for Ollama,
                the context length the model runs with). Vex keeps each turn inside it.
              </span>
            </p>
          </div>
        ) : null}

        {error !== null || advanceError !== null ? (
          <p className="text-sm text-ink-primary" role="alert">
            {error ?? advanceError}
          </p>
        ) : null}
        {savedMs !== null ? (
          <div role="status" data-vex-provider-success="openai-compatible" className="text-sm text-ink-primary">
            {preset.displayName} saved ({savedMs}ms). Changes apply the next time the agent starts.
          </div>
        ) : null}
      </div>
    </WizardStepPanel>
  );
}
