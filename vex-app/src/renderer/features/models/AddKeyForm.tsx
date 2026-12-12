/**
 * Add key (Settings > Models, the Own key side): PROVIDER, then the address
 * (Custom only), API KEY, the model, and CANCEL / CHECK KEY. Main checks the
 * key with ONE real call before it saves anything; a refused key is never
 * stored, and the form says why.
 *
 * The provider select lists every provider `OWN_KEY_PROVIDERS` names, each
 * with its mark. The model field is the setup step's own picker: OpenRouter's
 * catalogue for OpenRouter, the provider's own model list for Anthropic and
 * Google Gemini (Load models, read with the key typed here), the endpoint's
 * own list (Load models) for every other provider. A model the price table
 * does not know asks for its context window on an endpoint; a direct
 * provider's list reports the window itself.
 *
 * SECRET HANDLING (the setup step's rule): the key lives only in an
 * uncontrolled field, is read at submit time, and the field is cleared before
 * the call is awaited. It is never put in React state or a query cache.
 */

import { useCallback, useId, useMemo, useRef, useState, type FormEvent, type JSX } from "react";
import {
  BASE_URL_REJECTION_COPY,
  MODEL_CONTEXT_WINDOW_MAX,
  MODEL_CONTEXT_WINDOW_MIN,
  checkOpenAICompatibleBaseUrl,
  type OpenAICompatibleModelOption,
  type ProviderModelOption,
} from "@shared/schemas/provider.js";
import {
  MIN_API_KEY_LENGTH,
  OWN_KEY_PROVIDERS,
  isNativeKeyProviderId,
  ownKeyProviderInfo,
  type OwnKeyProviderId,
  type OwnKeysAddInput,
  type OwnKeysState,
} from "@shared/schemas/own-model-keys.js";
import { PasswordField } from "../../components/common/PasswordField.js";
import { IconChevronDown } from "../../components/icons/index.js";
import { Button } from "../../components/ui/button.js";
import { Input } from "../../components/ui/input.js";
import { Menu } from "../../components/ui/menu.js";
import { listOpenAICompatibleModels, useProviderModels } from "../../lib/api/provider.js";
import { addOwnKey, listOwnKeyModels } from "../../lib/api/own-keys.js";
import { ModelPicker } from "../wizard/steps/provider/ModelPicker.js";
import { parseContextWindow } from "../wizard/steps/provider/OpenAICompatibleProviderForm.js";
import { OwnKeyMark } from "./OwnKeyMark.js";

interface LoadedModels {
  readonly models: readonly OpenAICompatibleModelOption[];
  readonly source: "endpoint" | "suggested";
}

function windowInBounds(value: number): boolean {
  return Number.isInteger(value) && value >= MODEL_CONTEXT_WINDOW_MIN && value <= MODEL_CONTEXT_WINDOW_MAX;
}

function pickerOption(option: OpenAICompatibleModelOption, provider: string): ProviderModelOption {
  return {
    modelId: option.modelId,
    displayName: option.modelId,
    providerId: provider,
    contextLength: option.contextLength,
    pricingInputPerMillion: option.pricingInputPerMillion,
    pricingOutputPerMillion: option.pricingOutputPerMillion,
  };
}

export function AddKeyForm({
  initialProvider = "openrouter",
  onAdded,
  onCancel,
}: {
  /** The provider the form opens on (the picker's Connect names one). */
  readonly initialProvider?: OwnKeyProviderId;
  readonly onAdded: (state: OwnKeysState) => void;
  readonly onCancel: () => void;
}): JSX.Element {
  const ids = {
    provider: useId(),
    address: useId(),
    key: useId(),
    keyHelp: useId(),
    model: useId(),
    window: useId(),
  };
  const [provider, setProvider] = useState<OwnKeyProviderId>(initialProvider);
  const [menuOpen, setMenuOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [model, setModel] = useState("");
  const [windowText, setWindowText] = useState("");
  const [loaded, setLoaded] = useState<LoadedModels | null>(null);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef<HTMLInputElement | null>(null);

  const info = ownKeyProviderInfo(provider);
  const routerModels = useProviderModels(info.modelSource === "openrouter", "openrouter");
  const routerList = routerModels.data?.ok === true ? routerModels.data.data.models : [];

  const addressCheck = info.needsAddress ? checkOpenAICompatibleBaseUrl(address) : null;
  const addressProblem =
    addressCheck !== null && !addressCheck.ok && address.trim().length > 0
      ? BASE_URL_REJECTION_COPY[addressCheck.reason]
      : null;
  const addressReady = !info.needsAddress || addressCheck?.ok === true;

  const selected = useMemo(
    () => loaded?.models.find((option) => option.modelId === model.trim()) ?? null,
    [loaded, model],
  );
  const needsWindow =
    info.modelSource === "endpoint" && model.trim().length > 0 && (selected === null || selected.contextLength === null);
  const parsedWindow = parseContextWindow(windowText);

  const pickerModels = useMemo(
    () =>
      info.modelSource === "openrouter"
        ? routerList
        : (loaded?.models ?? []).map((option) => pickerOption(option, provider)),
    [info.modelSource, loaded, provider, routerList],
  );

  const chooseProvider = (next: string): void => {
    setMenuOpen(false);
    const found = OWN_KEY_PROVIDERS.find((entry) => entry.id === next);
    if (found === undefined || found.id === provider) return;
    // Nothing from one vendor carries to another: not the list, the model,
    // the address or a typed key.
    setProvider(found.id);
    setModel("");
    setAddress("");
    setWindowText("");
    setLoaded(null);
    setListError(null);
    setError(null);
    if (keyRef.current) keyRef.current.value = "";
  };

  const loadModels = useCallback(async (): Promise<void> => {
    setListError(null);
    if (provider === "openrouter") return;
    if (!addressReady) {
      setListError("Enter a valid endpoint address first.");
      return;
    }
    const typedKey = keyRef.current?.value.trim() ?? "";
    if (info.modelSource === "native" && typedKey.length > 0 && typedKey.length < MIN_API_KEY_LENGTH) {
      setListError(`That key looks too short. A key has at least ${MIN_API_KEY_LENGTH} characters.`);
      return;
    }
    setLoading(true);
    try {
      const result = isNativeKeyProviderId(provider)
        ? await listOwnKeyModels({ provider, ...(typedKey.length > 0 && { apiKey: typedKey }) })
        : await listOpenAICompatibleModels({
            preset: provider,
            ...(info.needsAddress && { baseUrl: address.trim() }),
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
  }, [address, addressReady, info.modelSource, info.needsAddress, provider]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    const modelId = model.trim();
    const typedKey = keyRef.current?.value.trim() ?? "";
    if (!addressReady) {
      setError(addressProblem ?? "Enter the endpoint address.");
      return;
    }
    if (info.keyRequirement === "required" && typedKey.length === 0) {
      setError(`Enter your ${info.name} API key.`);
      return;
    }
    if (typedKey.length > 0 && typedKey.length < MIN_API_KEY_LENGTH) {
      setError(`That key looks too short. A key has at least ${MIN_API_KEY_LENGTH} characters.`);
      return;
    }
    if (modelId.length === 0 || modelId.length > 200 || typedKey.length > 200) {
      setError("Pick a model, or type a model id shorter than 200 characters.");
      return;
    }
    if (needsWindow && parsedWindow === null) {
      setError(
        `Enter the model's context window in tokens (${MODEL_CONTEXT_WINDOW_MIN.toLocaleString("en-US")} to ${MODEL_CONTEXT_WINDOW_MAX.toLocaleString("en-US")}).`,
      );
      return;
    }
    // A direct provider's own list reports the window; it travels with the
    // key so a model the price table does not know still runs inside it.
    const listedWindow = info.modelSource === "native" ? (selected?.contextLength ?? null) : null;
    const input: OwnKeysAddInput = {
      provider,
      model: modelId,
      ...(info.needsAddress && { baseUrl: address.trim() }),
      ...(typedKey.length > 0 && { apiKey: typedKey }),
      ...(needsWindow && parsedWindow !== null && { contextWindow: parsedWindow }),
      ...(listedWindow !== null && windowInBounds(listedWindow) && { contextWindow: listedWindow }),
    };
    // Cleared before the await: the key is never held past this point.
    if (keyRef.current) keyRef.current.value = "";
    setChecking(true);
    try {
      const result = await addOwnKey(input);
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      onAdded(result.data);
    } finally {
      setChecking(false);
    }
  };

  const busy = checking || loading;
  const providerItems = OWN_KEY_PROVIDERS.map((entry) => ({
    id: entry.id,
    label: entry.local ? `${entry.name} (on this computer)` : entry.name,
    icon: <OwnKeyMark provider={entry.id} size={16} />,
  }));

  return (
    <form
      className="vex-mdl-add"
      aria-label="Add key"
      data-vex-models-add-key=""
      noValidate
      onSubmit={(event) => {
        void onSubmit(event);
      }}
    >
      <h3 className="vex-mdl-add__title">Add key</h3>

      <div className="vex-mdl-field">
        <span className="vex-mdl-label" id={ids.provider}>
          Provider
        </span>
        <Menu
          open={menuOpen}
          items={providerItems}
          selectedId={provider}
          onSelect={chooseProvider}
          onClose={() => setMenuOpen(false)}
          className="vex-mdl-provider-menu"
          anchor={
            <button
              type="button"
              className="vex-mdl-select"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-labelledby={ids.provider}
              aria-describedby={`${ids.provider}-value`}
              disabled={busy}
              data-vex-models-provider-select=""
              onClick={() => setMenuOpen((open) => !open)}
            >
              <OwnKeyMark provider={provider} size={16} />
              <span id={`${ids.provider}-value`} className="vex-mdl-select__value">
                {info.name}
              </span>
              <IconChevronDown size={14} aria-hidden />
            </button>
          }
        />
        {info.local ? (
          <p className="vex-mdl-help">
            Runs on this computer, so nothing is billed. Local models are often weak at tool calling: Vex refuses any
            malformed tool call before it can reach an approval.
          </p>
        ) : null}
      </div>

      {info.needsAddress ? (
        <div className="vex-mdl-field">
          <label className="vex-mdl-label" htmlFor={ids.address}>
            Address
          </label>
          <Input
            id={ids.address}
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
          <p className="vex-mdl-help">
            {addressProblem ??
              "Any OpenAI-compatible base address. https for any host; plain http only for localhost or 127.0.0.1."}
          </p>
        </div>
      ) : null}

      <div className="vex-mdl-field">
        <label className="vex-mdl-label" htmlFor={ids.key}>
          API key{info.keyRequirement === "optional" ? " (optional)" : ""}
        </label>
        <PasswordField id={ids.key} ref={keyRef} aria-describedby={ids.keyHelp} disabled={checking} />
        <p className="vex-mdl-help" id={ids.keyHelp}>
          {info.local
            ? "Only if the endpoint asks for one. The key is stored encrypted and never shown again."
            : `${info.keyHint === null ? "" : `${info.keyHint} `}Your chats are sent to this provider and billed to your account there. The key is stored encrypted and never shown again.`}
        </p>
      </div>

      <div className="vex-mdl-field">
        <div className="vex-mdl-field__row">
          <label className="vex-mdl-label" htmlFor={ids.model}>
            Model
          </label>
          {info.modelSource !== "openrouter" ? (
            <button
              type="button"
              className="vex-wz-link"
              disabled={busy || !addressReady}
              onClick={() => {
                void loadModels();
              }}
            >
              {loading ? "Loading models…" : loaded === null ? "Load models" : "Reload models"}
            </button>
          ) : null}
        </div>
        <ModelPicker
          id={ids.model}
          value={model}
          models={pickerModels}
          loading={info.modelSource === "openrouter" ? routerModels.isLoading : loading}
          failed={info.modelSource === "openrouter" ? routerModels.data?.ok === false : listError !== null}
          failedMessage={info.modelSource === "openrouter" ? null : listError}
          disabled={checking}
          onChange={setModel}
          onRetry={() => {
            if (info.modelSource === "openrouter") void routerModels.refetch();
            else void loadModels();
          }}
          sourceName={info.name}
        />
        {info.modelSource === "endpoint" && loaded === null ? (
          <p className="vex-mdl-help">Load the endpoint&apos;s models, or type a model id.</p>
        ) : null}
        {info.modelSource === "native" && loaded === null ? (
          <p className="vex-mdl-help">
            Enter your key, then load {info.name}&apos;s models. Prices come from Vex&apos;s dated price table; a model
            it does not list shows Cost unknown.
          </p>
        ) : null}
      </div>

      {needsWindow ? (
        <div className="vex-mdl-field" data-vex-models-context-window="">
          <label className="vex-mdl-label" htmlFor={ids.window}>
            Context window (tokens)
          </label>
          <Input
            id={ids.window}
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
          <p className="vex-mdl-help">
            Vex does not know this model&apos;s context window. Enter it from the model&apos;s page. Vex keeps each
            turn inside it.
          </p>
        </div>
      ) : null}

      {error !== null ? (
        <p className="vex-mdl-error" role="alert" data-vex-models-add-error="">
          {error}
        </p>
      ) : null}

      <div className="vex-mdl-add__foot">
        <Button type="button" variant="quiet" onClick={onCancel} disabled={checking}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || model.trim().length === 0} data-vex-models-check-key="">
          {checking ? "Checking…" : "Check key"}
        </Button>
      </div>
      {checking ? (
        <p className="vex-mdl-help" role="status">
          Sending one short request to {info.name} to check the key and the model.
        </p>
      ) : null}
    </form>
  );
}
