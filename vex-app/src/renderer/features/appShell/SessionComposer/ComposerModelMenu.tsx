/**
 * The composer's model picker (F06), Cloud's picker in desktop's kit
 * (docs/design/H3-DESKTOP.md section 1.8; Cloud's `InferenceModelPicker`
 * and `InferencePickerPanel`).
 *
 * THE KEY is an edged cell: the model maker's mark (`ModelMakerGlyph`), the
 * id without its maker prefix in mono and a chevron pointing up, where the
 * panel rises, as VEX Cloud's key. Named with the full id and who serves it:
 * "Model: {id} on {provider}. Reasoning: {level}. Opens the model menu."
 * The Lighter desk keeps its approved mark-only cell (`face="cell"`,
 * section 4.9), with the same maker mark.
 *
 * THE PANEL rises over the transcript across the composer's whole width
 * (into `panelHost`, a slot on the composer's top edge; without one it hangs
 * from the key). Top to bottom:
 *   - the search field ("Search models");
 *   - the head row: the source the list is of (VEX INFERENCE with its
 *     Recommended tag, or the own key's provider with "Billed by your
 *     provider, not in VEX"), then INPUT per 1M, OUTPUT per 1M and
 *     REASONING. In a chat, the source is the switch (VEX Cloud's per-chat
 *     key, `ComposerModelSources.tsx`): pressed, "Run this chat on" lists
 *     the default, the other saved keys and Vex Inference, those that
 *     cannot run now disabled with the reason. Choosing one shows its own
 *     models and moves the chat to its default row at once (the key's own
 *     model); a row then picks another of its models;
 *   - when the chat's saved source cannot run now, a line saying so: the
 *     chat runs on the default until a pick replaces it;
 *   - the list, the only part that scrolls: the Default group first, then a
 *     group per maker under its mark and caps name; each row the model id,
 *     its window, the two prices in mono, the model's default level and the
 *     check on the session's model, the chosen-row fill;
 *   - with several own keys, the other keys in the order they stand in for
 *     the source shown ("When the default key fails", or "When this key
 *     fails" for a chosen key: the default key first), then Vex Inference
 *     when Fallback is on. A chat on Vex Inference runs alone;
 *   - the reasoning block of the session's model: "Reasoning for {model}",
 *     a segment of only the levels it offers, its default tagged, and "Only
 *     the levels this model offers. Its default is {level}.", then PRICES
 *     AND LEVELS (Settings, Models) for Vex Inference;
 *   - the foot: MANAGE KEYS, Settings, Models on the Own key side.
 *
 * A pick is LOCAL until the next send (`uiStore.modelPickBySession`), like
 * the level; the send carries it and main checks it. Picking keeps the panel
 * open so the level can follow (Cloud's rule); Escape and a press outside
 * close it. The panel is closed and the key disabled while a turn runs or a
 * decision waits, so a pick never changes under a running turn and the panel
 * never stands over a waiting money card. On the welcome (`onPick` null) the
 * list shows what a chat can run on but picks nothing: a chat starts on the
 * default.
 *
 * Shrink warning: a model whose window is below what the conversation
 * already holds says so on its row; the engine compacts before the next
 * reply, so nothing else changes.
 *
 * ARIA as `SelectMenu`: the search is a combobox over the listbox, focus on
 * it, the active row by `aria-activedescendant`, arrows, Enter and Escape.
 * The levels are a radio group. No inline styles (CSP `style-src 'self'`).
 */

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { sameModelSource, type ModelOptionDto, type ModelSource } from "@shared/schemas/models.js";
import type { OwnKeysState } from "@shared/schemas/own-model-keys.js";
import { ownKeyProviderInfo } from "@shared/schemas/own-model-keys.js";
import { providerNameSchema, type ProviderName } from "@shared/schemas/provider.js";
import {
  selectDefaultReasoningEffort,
  type ReasoningCapability,
  type ReasoningEffort,
} from "@shared/schemas/reasoning.js";
import { cn } from "../../../lib/utils.js";
import { useOwnKeys } from "../../../lib/api/own-keys.js";
import { useAvailableModels } from "../../../lib/api/models.js";
import { Tag } from "../../../components/ui/stamp.js";
import { LineIcon } from "../../../components/icons/line/index.js";
import { ModelBrandIcon } from "../../wizard/steps/provider/ModelBrandIcon.js";
import { OwnKeyMark } from "../../models/OwnKeyMark.js";
import { keyName, maskedKey, type ModelsSide } from "../../models/own-key-view.js";
import {
  backupsFor,
  chatSourceRows,
  SourceMark,
  sourceRow,
  SourceSwitchList,
  staleSourceText,
  type ChatSourceRow,
} from "./ComposerModelSources.js";
import {
  formatContextLength,
  formatUsdPerMillion,
} from "../../wizard/steps/provider/formatModelMeta.js";
import { modelDisplayName } from "./model-display-name.js";
import {
  ComposerModelGlyph,
  MODEL_CELL_KEY_CLASS,
  ModelMakerGlyph,
  shortModelId,
} from "./ComposerModelGlyph.js";
import { servedByName } from "./served-by.js";

/** The levels' words in the segment and the Reasoning column (caps by CSS). */
export const LEVEL_LABEL: Readonly<Record<ReasoningEffort, string>> = {
  none: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh",
  max: "Max",
};

export interface ComposerModelReasoning {
  readonly capability: ReasoningCapability;
  /** The level the next turn carries (always in the model's set). */
  readonly value: ReasoningEffort;
  readonly onChange: (effort: ReasoningEffort) => void;
}

export interface ComposerModelMenuProps {
  /** The model the next turn runs on (pending pick, session model or default). */
  readonly modelId: string;
  /** The rows of `source`'s list. */
  readonly options: readonly ModelOptionDto[];
  /** Picks a row of a source's list; `null` lists the rows without picking (the welcome). */
  readonly onPick: ((option: ModelOptionDto, source: ModelSource | null) => void) | null;
  /** What the chat runs on (`null`: the default). */
  readonly source?: ModelSource | null;
  /** The chat's saved source cannot run now, and why. */
  readonly staleSource?: { readonly source: ModelSource; readonly reason: "key_removed" | "key_unverified" | "signed_out" } | null;
  /** A turn is running or a decision waits: closed and not openable. */
  readonly disabled: boolean;
  /** The conversation's current size in tokens, for the shrink warning; `null` when unknown. */
  readonly conversationTokens: number | null;
  /** Settings, Models on one side (MANAGE KEYS, PRICES AND LEVELS). */
  readonly onOpenSettings: (side: ModelsSide) => void;
  /** The level block of the session's model; `null` when it has no levels. */
  readonly reasoning?: ComposerModelReasoning | null;
  /** Where the panel rises: the composer's top edge. Absent, it hangs from the key. */
  readonly panelHost?: HTMLElement | null;
  /** `chip` (the box's edged key) or `cell` (the desk's mark-only cell). */
  readonly face?: "chip" | "cell";
}

/** The vendor prefix a row groups under (`anthropic/claude-…` -> `anthropic`). */
function vendorOf(option: ModelOptionDto): string {
  const slash = option.modelId.indexOf("/");
  return slash > 0 ? option.modelId.slice(0, slash) : option.brand;
}

/** The id a row shows: without its vendor prefix, which its group names. */
function rowId(option: ModelOptionDto): string {
  return shortModelId(option.modelId);
}

function matches(option: ModelOptionDto, query: string): boolean {
  if (query.length === 0) return true;
  const needle = query.toLowerCase();
  return (
    option.modelId.toLowerCase().includes(needle) ||
    option.displayName.toLowerCase().includes(needle)
  );
}

interface Group {
  readonly vendor: string;
  readonly rows: readonly ModelOptionDto[];
}

/** Default first (its own group), then vendors in first-seen order. */
function groupRows(rows: readonly ModelOptionDto[]): readonly Group[] {
  const groups = new Map<string, ModelOptionDto[]>();
  for (const row of rows) {
    const key = row.isDefault ? "" : vendorOf(row);
    const list = groups.get(key);
    if (list === undefined) groups.set(key, [row]);
    else list.push(row);
  }
  const all = [...groups.entries()].map(([vendor, list]) => ({ vendor, rows: list }));
  return [...all.filter((group) => group.vendor === ""), ...all.filter((group) => group.vendor !== "")];
}

/** A model's default level, or `null` when it has no levels. */
function defaultLevel(capability: ReasoningCapability | null): ReasoningEffort | null {
  return capability === null ? null : selectDefaultReasoningEffort(capability);
}

function servedBy(option: ModelOptionDto | null): ProviderName | null {
  const parsed = providerNameSchema.safeParse(option?.providerId);
  return parsed.success ? parsed.data : null;
}

export function ComposerModelMenu({
  modelId,
  options,
  onPick,
  disabled,
  conversationTokens,
  onOpenSettings,
  reasoning = null,
  panelHost = null,
  face = "chip",
  source = null,
  staleSource = null,
}: ComposerModelMenuProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const keyRef = useRef<HTMLButtonElement | null>(null);

  const current = options.find((option) => option.modelId === modelId) ?? null;
  const provider = servedBy(current);
  const servedName = servedByName(current);
  const served = servedName === null ? "" : ` on ${servedName}`;
  const level = reasoning === null ? "" : ` Reasoning: ${LEVEL_LABEL[reasoning.value]}.`;
  const words = `Model: ${modelId}${served}.${level}`;

  // A run that starts, or a decision that arrives, while the panel is open
  // closes it.
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useEffect((): (() => void) | undefined => {
    if (!open) return undefined;
    const onDocMouseDown = (event: MouseEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (rootRef.current?.contains(target) === true) return;
      if (panelRef.current?.contains(target) === true) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [open]);

  const close = (): void => {
    setOpen(false);
    keyRef.current?.focus();
  };

  const toggle = (): void => {
    if (open) {
      setOpen(false);
      return;
    }
    if (disabled || options.length === 0) return;
    setOpen(true);
  };

  const panel = open ? (
    <ModelPanelSource
      panelRef={panelRef}
      hosted={panelHost !== null}
      modelId={modelId}
      provider={provider}
      options={options}
      onPick={onPick}
      source={source}
      staleSource={staleSource}
      conversationTokens={conversationTokens}
      reasoning={reasoning}
      onClose={close}
      onOpenSettings={(side) => {
        setOpen(false);
        onOpenSettings(side);
      }}
    />
  ) : null;

  return (
    <div ref={rootRef} className={cn(face === "cell" ? "flex-none" : "vex-mpk-root", panelHost === null && "relative")} data-vex-model-face={face}>
      <button
        ref={keyRef}
        type="button"
        data-vex-area="composer-model-chip"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${words} Opens the model menu.`}
        title={words}
        disabled={disabled}
        onClick={toggle}
        className={face === "cell" ? MODEL_CELL_KEY_CLASS : MODEL_CHIP_CLASS}
      >
        {face === "cell" ? <ModelMakerGlyph modelId={modelId} /> : <ModelChipFace modelId={modelId} chevron />}
      </button>
      {panel !== null && panelHost !== null ? createPortal(panel, panelHost) : panel}
    </div>
  );
}

/** The edged key's frame (`.vex-mpk-key`, console.css); focus is the 2px ring inside it. */
export const MODEL_CHIP_CLASS =
  "vex-mpk-key focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus";

/**
 * The edged key's face: the maker's mark, the id without its maker prefix in
 * mono (the full id is in the key's name), and the chevron where the panel
 * rises.
 */
export function ModelChipFace({
  modelId,
  chevron,
}: {
  readonly modelId: string;
  readonly chevron: boolean;
}): JSX.Element {
  return (
    <>
      <ModelMakerGlyph modelId={modelId} />
      <span data-vex-model-id className="vex-mpk-key__id">
        {shortModelId(modelId)}
      </span>
      {chevron ? <LineIcon name="chevron-up" size={14} className="vex-mpk-key__chev" /> : null}
    </>
  );
}

interface PanelProps {
  readonly panelRef: React.RefObject<HTMLDivElement | null>;
  readonly hosted: boolean;
  readonly modelId: string;
  readonly provider: ProviderName | null;
  readonly options: readonly ModelOptionDto[];
  readonly onPick: ((option: ModelOptionDto, source: ModelSource | null) => void) | null;
  readonly source: ModelSource | null;
  readonly staleSource: ComposerModelMenuProps["staleSource"];
  readonly conversationTokens: number | null;
  readonly reasoning: ComposerModelReasoning | null;
  readonly onClose: () => void;
  readonly onOpenSettings: (side: ModelsSide) => void;
}

interface ViewProps {
  readonly keys: OwnKeysState | null;
  /** The source whose list the panel shows (`null`: the default). */
  readonly view: ModelSource | null;
  readonly onView: (source: ModelSource | null) => void;
  /** Why the viewed source's list cannot be shown; `null` when it can. */
  readonly listError: string | null;
}

/**
 * The key list is read while the panel is open; the switch moves the panel
 * to another source's list, read from main (`ViewedSourcePanel`), and the
 * chat to its default row once that list is in.
 */
function ModelPanelSource(props: PanelProps): JSX.Element {
  const query = useOwnKeys();
  const keys = query.data?.ok === true ? query.data.data : null;
  const [view, setView] = useState<ModelSource | null>(props.source);
  const [movePending, setMovePending] = useState(false);
  // The chat moved (a pick landed, a send cleared it): the panel follows.
  // Keyed by the source's name, so a refetch of the same source keeps the view.
  const current = props.source;
  const currentName = current === null ? "default" : current.kind === "vex" ? "vex" : `key:${current.keyId}`;
  useEffect(() => {
    setView(current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the name, not the object
  }, [currentName]);
  const onView = (next: ModelSource | null): void => {
    setView(next);
    setMovePending(props.onPick !== null && !sameModelSource(next, props.source));
  };
  const common = { ...props, keys, view, onView };
  return sameModelSource(view, props.source) ? (
    <ModelPanel {...common} listError={null} />
  ) : (
    <ViewedSourcePanel {...common} movePending={movePending} onMoved={() => setMovePending(false)} />
  );
}

/** Another source's list, read from main; the chat moves to its default row once it is in. */
function ViewedSourcePanel({
  movePending,
  onMoved,
  ...props
}: PanelProps & Omit<ViewProps, "listError"> & { readonly movePending: boolean; readonly onMoved: () => void }): JSX.Element {
  const query = useAvailableModels(props.view);
  const result = query.data;
  const rows = result?.ok === true ? result.data.models : null;
  const { onPick, view } = props;
  useEffect(() => {
    if (!movePending || rows === null || onPick === null) return;
    const first = rows.find((row) => row.isDefault) ?? rows[0];
    onMoved();
    if (first !== undefined) onPick(first, view);
  }, [movePending, rows, onPick, view, onMoved]);
  const listError = result === undefined ? null : result.ok ? null : result.error.message;
  return <ModelPanel {...props} options={rows ?? []} listError={listError} />;
}

function ModelPanel({
  panelRef,
  hosted,
  modelId,
  provider,
  options,
  onPick,
  conversationTokens,
  reasoning,
  onClose,
  onOpenSettings,
  keys,
  view,
  onView,
  listError,
  staleSource,
}: PanelProps & ViewProps): JSX.Element {
  const listboxId = useId();
  const [switching, setSwitching] = useState(false);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(() => {
    const at = groupRows(options)
      .flatMap((group) => group.rows)
      .findIndex((option) => option.modelId === modelId);
    return at < 0 ? 0 : at;
  });

  const visible = useMemo(() => options.filter((option) => matches(option, query.trim())), [options, query]);
  const groups = useMemo(() => groupRows(visible), [visible]);
  // Flat order for keyboard travel, the same order the groups draw.
  const flat = useMemo(() => groups.flatMap((group) => group.rows), [groups]);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  const sources = chatSourceRows(keys);
  // The switch is a chat's: the welcome starts on the default.
  const canSwitch = onPick !== null && sources.length > 1;
  const shown: ChatSourceRow | null = sourceRow(sources, view);
  const vex = view === null ? (keys === null ? provider === "vexcloud" : keys.active === "vex") : view.kind === "vex";
  const defaultKey = keys?.keys.find((key) => key.id === keys.defaultId) ?? null;
  const backups = backupsFor(keys, view);
  const staleName =
    staleSource?.source.kind === "key"
      ? (sources.find((row) => row.key?.id === (staleSource.source.kind === "key" ? staleSource.source.keyId : ""))?.name ?? null)
      : null;

  const choose = (option: ModelOptionDto | undefined): void => {
    if (option === undefined || onPick === null) return;
    onPick(option, view);
  };

  const sourceHead =
    shown !== null && (view !== null || !vex) ? (
      <>
        <SourceMark row={shown} />
        {shown.name}
        {shown.isDefault ? (
          <>
            {" "}
            <Tag quiet>Default</Tag>
          </>
        ) : null}
      </>
    ) : vex ? (
      <>
        Vex Inference <Tag>Recommended</Tag>
      </>
    ) : defaultKey !== null ? (
      <>
        <OwnKeyMark provider={defaultKey.provider} size={14} />
        Your {keyName(defaultKey)} key <Tag quiet>Default</Tag>
      </>
    ) : (
      <>Your key</>
    );

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const count = flat.length;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (count > 0) setActiveIndex((i) => (i + 1) % count);
        break;
      case "ArrowUp":
        event.preventDefault();
        if (count > 0) setActiveIndex((i) => (i - 1 + count) % count);
        break;
      case "Enter":
        // Never submits the composer form around it.
        event.preventDefault();
        choose(flat[activeIndex]);
        break;
      case "Escape":
        event.preventDefault();
        onClose();
        break;
      default:
        break;
    }
  };

  const optionId = (index: number): string => `${listboxId}-option-${index}`;
  let flatIndex = -1;

  return (
    <div
      ref={panelRef}
      data-vex-area="composer-model-menu"
      data-vex-model-source={vex ? "vex" : "keys"}
      data-vex-model-view={view === null ? "default" : view.kind === "vex" ? "vex" : view.keyId}
      // Escape anywhere in the panel closes it, the level segment included.
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
      className={cn("vex-mpk", hosted ? "vex-mpk--hosted" : "vex-mpk--hung")}
    >
      <input
        ref={searchRef}
        type="text"
        role="combobox"
        aria-label="Search models"
        aria-expanded
        aria-controls={listboxId}
        aria-activedescendant={flat.length > 0 ? optionId(activeIndex) : undefined}
        placeholder="Search models"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
        }}
        onKeyDown={onSearchKeyDown}
        className="vex-mpk__search"
      />

      <div className="vex-mpk__heads vex-mpk__grid">
        {canSwitch ? (
          <button
            type="button"
            data-vex-model-source-head
            aria-expanded={switching}
            aria-label={`Runs on ${shown?.name ?? "the default"}. Change what this chat runs on.`}
            onClick={() => setSwitching((was) => !was)}
            className="vex-mpk__source vex-mpk__source--switch"
          >
            {sourceHead}
            <LineIcon name={switching ? "chevron-up" : "chevron-down"} size={14} className="vex-mpk__source-chev" />
          </button>
        ) : (
          <span data-vex-model-source-head aria-hidden="true" className="vex-mpk__source">
            {sourceHead}
          </span>
        )}
        <span data-col="in" aria-hidden="true">
          Input<small>per 1M</small>
        </span>
        <span data-col="out" aria-hidden="true">
          Output<small>per 1M</small>
        </span>
        <span data-col="eff" aria-hidden="true">
          Reasoning
        </span>
        <span />
      </div>
      {vex ? null : <p className="vex-mpk__sub">Billed by your provider, not in VEX.</p>}
      {onPick === null ? (
        <p data-vex-model-welcome className="vex-mpk__sub">
          A new chat starts on the default. Pick another model once the chat has started.
        </p>
      ) : null}
      {staleSource !== null && staleSource !== undefined && onPick !== null ? (
        <p data-vex-model-stale role="status" className="vex-mpk__sub vex-mpk__stale">
          {staleSourceText(staleSource.reason, staleName)}
        </p>
      ) : null}

      <div className="vex-mpk__scroll vex-scroll-elevated">
        {switching ? (
          <SourceSwitchList
            rows={sources}
            view={view}
            onChoose={(next) => {
              setSwitching(false);
              onView(next);
              searchRef.current?.focus();
            }}
          />
        ) : null}
        <ul id={listboxId} role="listbox" aria-label="Models" hidden={switching} className="vex-mpk__list">
          {listError !== null ? (
            <li role="presentation" data-vex-model-list-error className="vex-mpk__none">
              {listError}
            </li>
          ) : flat.length === 0 ? (
            <li role="presentation" className="vex-mpk__none">
              {options.length === 0 ? "Reading this source's models." : "No model matches."}
            </li>
          ) : null}
          {groups.map((group) => {
            const label = group.vendor === "" ? "Default" : group.vendor;
            return (
              <li key={group.vendor === "" ? "default" : group.vendor} role="presentation">
                <div role="presentation" className="vex-mpk__group">
                  {group.vendor === "" ? null : (
                    <ModelBrandIcon modelId={group.rows[0]?.modelId ?? ""} size={14} />
                  )}
                  {label}
                </div>
                <ul role="group" aria-label={label}>
                  {group.rows.map((option) => {
                    flatIndex += 1;
                    const index = flatIndex;
                    const active = index === activeIndex;
                    const selected = option.modelId === modelId;
                    const shrinks =
                      conversationTokens !== null &&
                      option.contextLength !== null &&
                      option.contextLength < conversationTokens;
                    const rowLevel = defaultLevel(option.reasoning);
                    return (
                      <li
                        key={option.modelId}
                        id={optionId(index)}
                        role="option"
                        aria-selected={selected}
                        aria-disabled={onPick === null ? true : undefined}
                        data-vex-model-option={option.modelId}
                        data-active={active ? "" : undefined}
                        onMouseEnter={() => setActiveIndex(index)}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => choose(option)}
                        className="vex-mpk__row vex-mpk__grid"
                      >
                        <span className="vex-mpk__name">
                          {group.vendor === "" ? <ModelBrandIcon modelId={option.modelId} size={14} /> : null}
                          <span className="vex-mpk__id">{rowId(option)}</span>
                          {option.contextLength !== null ? (
                            <span className="vex-mpk__cap">{formatContextLength(option.contextLength)}</span>
                          ) : null}
                          {option.isDefault ? <span className="sr-only">Default</span> : null}
                          {shrinks ? (
                            <span data-vex-model-shrink className="vex-mpk__shrink">
                              This conversation is longer than this model holds. Vex compacts it before the next reply.
                            </span>
                          ) : null}
                        </span>
                        <Price label="Input" value={option.pricingInputPerMillion} />
                        <Price label="Output" value={option.pricingOutputPerMillion} />
                        <span className="vex-mpk__eff">{rowLevel === null ? "" : LEVEL_LABEL[rowLevel]}</span>
                        <span aria-hidden="true" className="vex-mpk__check">
                          {selected ? <LineIcon name="check" size={14} /> : null}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </li>
            );
          })}
        </ul>

        {backups !== null && !switching ? (
          <div data-vex-model-backups className="vex-mpk__backups">
            <p className="vex-mpk__group">{backups.title}</p>
            <p className="vex-mpk__sub">
              {view === null
                ? "Tried in this order, only when the default refused the turn before any charge."
                : "Tried in this order, only when this key refused the turn before any charge."}
            </p>
            <ul aria-label={backups.title}>
              {backups.keys.map((key) => (
                <li key={key.id} data-vex-model-backup={key.provider} className="vex-mpk__backup vex-mpk__grid">
                  <span className="vex-mpk__name">
                    <OwnKeyMark provider={key.provider} size={14} />
                    <span>{keyName(key)}</span>
                    <span className="vex-mpk__cap">
                      {key.model} · {maskedKey(key)}
                    </span>
                  </span>
                  <span className="vex-mpk__own">{ownKeyProviderInfo(key.provider).local ? "Local" : "Your key"}</span>
                </li>
              ))}
              {backups.fallback !== null ? (
                <li data-vex-model-backup="vexcloud" className="vex-mpk__backup vex-mpk__grid">
                  <span className="vex-mpk__name">
                    <ComposerModelGlyph provider="vexcloud" />
                    <span>Vex Inference</span>
                    <span className="vex-mpk__cap">{backups.fallback}</span>
                  </span>
                  <span className="vex-mpk__own">Fallback</span>
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}
      </div>

      {reasoning !== null ? (
        <ReasoningBlock
          modelId={modelId}
          reasoning={reasoning}
          prices={vex ? () => onOpenSettings("vex") : null}
        />
      ) : null}

      <div className="vex-mpk__foot">
        <button type="button" className="vex-mpk__link" onClick={() => onOpenSettings("keys")}>
          Manage keys
        </button>
        {vex && reasoning === null ? (
          <button type="button" className="vex-mpk__link" onClick={() => onOpenSettings("vex")}>
            Prices and levels
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** One price column: the screen reader's word, then the figure in mono. */
function Price({ label, value }: { readonly label: string; readonly value: string | null }): JSX.Element {
  if (value === null) return <span className="vex-mpk__px" />;
  const text = formatUsdPerMillion(value);
  return (
    <span className="vex-mpk__px">
      <span className="sr-only">
        {label} {text} per 1M
      </span>
      <span aria-hidden="true">{text}</span>
    </span>
  );
}

/** The levels of the session's model, the default tagged inside its segment. */
function ReasoningBlock({
  modelId,
  reasoning,
  prices,
}: {
  readonly modelId: string;
  readonly reasoning: ComposerModelReasoning;
  /** PRICES AND LEVELS, for Vex Inference. */
  readonly prices: (() => void) | null;
}): JSX.Element {
  const levels = reasoning.capability.supportedEfforts;
  const fallbackLevel = levels[0];
  const preset = selectDefaultReasoningEffort(reasoning.capability);
  const segRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const name = modelDisplayName(modelId);

  const move = (from: number, step: number): void => {
    const next = (from + step + levels.length) % levels.length;
    const effort = levels[next];
    if (effort === undefined) return;
    reasoning.onChange(effort);
    segRefs.current[next]?.focus();
  };

  return (
    <div data-vex-area="composer-model-reasoning" className="vex-mpk__why">
      <p className="vex-mpk__why-head">
        Reasoning for <b>{name}</b>
      </p>
      <div role="radiogroup" aria-label={`Reasoning for ${modelId}`} className="vex-mpk__seg">
        {levels.map((effort, index) => {
          const checked = effort === reasoning.value;
          const stop = checked || (!levels.includes(reasoning.value) && effort === fallbackLevel);
          return (
            <button
              key={effort}
              ref={(node) => {
                segRefs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={stop ? 0 : -1}
              data-vex-level={effort}
              onClick={() => reasoning.onChange(effort)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                  event.preventDefault();
                  move(index, 1);
                } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                  event.preventDefault();
                  move(index, -1);
                }
              }}
              className="vex-mpk__seg-item"
            >
              {LEVEL_LABEL[effort]}
              {effort === preset ? (
                <>
                  {" "}
                  <span data-vex-level-default className="vex-mpk__seg-default">
                    Default
                  </span>
                </>
              ) : null}
            </button>
          );
        })}
      </div>
      <p className="vex-mpk__why-note">
        Only the levels this model offers. Its default is {LEVEL_LABEL[preset].toLowerCase()}.
        {prices !== null ? (
          <>
            {" "}
            <button type="button" className="vex-mpk__link" onClick={prices}>
              Prices and levels
            </button>
          </>
        ) : null}
      </p>
    </div>
  );
}
