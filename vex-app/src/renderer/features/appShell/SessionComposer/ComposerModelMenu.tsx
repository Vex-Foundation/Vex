/**
 * The composer's model picker (F06), Cloud's picker in desktop's kit
 * (docs/design/H3-DESKTOP.md section 1.8; Cloud's `InferenceModelPicker`
 * and `InferencePickerPanel`).
 *
 * THE KEY is an edged cell: the model maker's mark (`ModelMakerGlyph`), the
 * id without its maker prefix in mono and a chevron pointing up, where the
 * panel rises, as VEX Cloud's key. Named with the full id and who serves it:
 * "Model: {id} on {provider}. Reasoning: {level}. Opens the model menu."
 * The Lighter desk's chip (`face="name"`, owner decision 2026-12-13) is the
 * same edged key with the model's short display name in the sans in place of
 * the id ("DeepSeek V4.1 Flash", `modelShortName`), in the desk composer's
 * second row; the mark-only cell (`face="cell"`) stays for any caller that
 * asks for it.
 *
 * THE PANEL rises over the transcript across the composer's whole width
 * (into `panelHost`, a slot on the composer's top edge; without one it hangs
 * from the key). Top to bottom:
 *   - the search field ("Search models"), over every group below;
 *   - the head row: MODEL, INPUT per 1M, OUTPUT per 1M and REASONING;
 *   - the list, the only part that scrolls, cut at the head row's rule. It
 *     opens with "Your keys are billed by your provider, not in VEX." while a
 *     key is listed and, when the chat's saved source cannot run now, a line
 *     saying so (the chat runs on the default until a pick replaces it);
 *     then ONE LIST of every source that can run now
 *     (`ComposerModelSources.tsx`): the source the chat runs on first,
 *     its row checked and in view, then the default when it is another
 *     source (on the welcome, the default first), each under its head (its
 *     mark, "Your OpenRouter key" and DEFAULT, or Vex Inference and
 *     RECOMMENDED; an OpenRouter key adds the makers it reaches, "Includes
 *     OpenAI, Google, Meta, Qwen and more"); then each other verified key in
 *     Settings order, then Vex Inference with a sign-in. A group is its
 *     key's rows alone, no maker heads: its default row first, each row
 *     led by its maker's mark. A source of more than thirty rows shows a
 *     curated short list (`model-short-list.ts`: its default, the picked
 *     row, then one top model per major maker, ten at most) and "Show all N
 *     models from X", which expands it in place; a search covers every row
 *     regardless. Each row the maker's mark, the model id, its window, the
 *     two prices in mono, the model's default level and the check on the
 *     session's model, the chosen-row fill. Picking a row of any source sets the chat's source and model in
 *     one step (VEX Cloud's per-chat key), so there is no source switch. A
 *     source's list is read when the panel opens; while it reads its group
 *     says "Loading models…", and a list that fails says "Could not load
 *     models." in its own group alone;
 *   - NEEDS A CHECK, a saved key whose check failed or never ran ("Groq
 *     key", Check failed or Not checked, Check, to the saved keys); then ADD
 *     A DIRECT KEY: Vex Inference without a sign-in (Connect, to its
 *     sign-in) and each hosted provider with no key (Connect: Add key open
 *     on that provider). One muted line per source, no models; a search
 *     matches a line on its provider's name;
 *   - with several own keys, the other keys in the order they stand in for
 *     the chat's source ("When the default key fails", or "When this key
 *     fails" for a chosen key: the default key first), then Vex Inference
 *     when Fallback is on. A chat on Vex Inference runs alone;
 *   - the reasoning block of the session's model: "Reasoning for {model}",
 *     a segment of only the levels it offers, its default tagged, and "Only
 *     the levels this model offers. Its default is {level}.", then PRICES
 *     AND LEVELS (Settings, Models) for Vex Inference;
 *   - the foot: MANAGE KEYS, Settings, Models on the Own key side.
 *
 * A pick is LOCAL until the next send (`uiStore.modelPickBySession`, or the
 * welcome's `welcomeModelPick` until the new chat's first turn), like the
 * level; the send carries it and main checks it. Picking a model closes the
 * panel and focus goes back to the key (owner decision, 2026-12-13); picking
 * a level keeps it open. Escape and a press outside close it too. The panel is closed and the key disabled while a turn runs or a
 * decision waits, so a pick never changes under a running turn and the panel
 * never stands over a waiting money card.

 * Shrink warning: a model whose window is below what the conversation
 * already holds says so on its row; the engine compacts before the next
 * reply, so nothing else changes.
 *
 * ARIA as `SelectMenu`: the search is a combobox over the listbox, focus on
 * it, the active row by `aria-activedescendant`, arrows, Enter and Escape;
 * the arrows and Enter reach the runnable rows and "Show all", an
 * `aria-disabled` option (it never becomes the pick) whose press and Enter
 * expand its source: a button could not be the search's active descendant,
 * which must stand in the listbox it controls, and a listbox holds only
 *  options and groups. The setup sections stand outside the listbox: plain
 * lists whose lines hold a button and no model, so they are no options, the
 * arrows pass them by and Tab reaches their links. The levels are a radio
 * group. No inline styles (CSP `style-src 'self'`).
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
import { ownKeyProviderInfo, type OwnKeyProviderId } from "@shared/schemas/own-model-keys.js";
import { providerNameSchema, type ProviderName } from "@shared/schemas/provider.js";
import {
  selectDefaultReasoningEffort,
  type ReasoningCapability,
  type ReasoningEffort,
} from "@shared/schemas/reasoning.js";
import { cn } from "../../../lib/utils.js";
import { useOwnKeys } from "../../../lib/api/own-keys.js";
import { useAvailableModelsFor } from "../../../lib/api/models.js";
import { Tag } from "../../../components/ui/stamp.js";
import { LineIcon } from "../../../components/icons/line/index.js";
import { ModelBrandIcon } from "../../wizard/steps/provider/ModelBrandIcon.js";
import { OwnKeyMark } from "../../models/OwnKeyMark.js";
import { keyName, maskedKey, type ModelsSide } from "../../models/own-key-view.js";
import {
  backupsFor,
  keySourceName,
  pickerSources,
  SourceMark,
  sourceId,
  staleSourceText,
  unsetAction,
  unsetSearchName,
  unsetStateWord,
  type RunnableSource,
  type UnsetSource,
} from "./ComposerModelSources.js";
import { defaultFirst, isCut, makersLine, shortList } from "./model-short-list.js";
import {
  formatContextLength,
  formatUsdPerMillion,
} from "../../wizard/steps/provider/formatModelMeta.js";
import { modelDisplayName, modelShortName } from "./model-display-name.js";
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

/** How the model key is drawn: the box's chip, the desk's named chip, or the mark-only cell. */
export type ModelKeyFace = "chip" | "name" | "cell";

export interface ComposerModelMenuProps {
  /** The model the next turn runs on (pending pick, session model or default). */
  readonly modelId: string;
  /** The rows of `source`'s list. */
  readonly options: readonly ModelOptionDto[];
  /** Picks a row of a source's list, with the source it runs on (`null`: the default). */
  readonly onPick: (option: ModelOptionDto, source: ModelSource | null) => void;
  /** What the chat runs on (`null`: the default). */
  readonly source?: ModelSource | null;
  /** The chat's saved source cannot run now, and why. */
  readonly staleSource?: { readonly source: ModelSource; readonly reason: "key_removed" | "key_unverified" | "signed_out" } | null;
  /** A turn is running or a decision waits: closed and not openable. */
  readonly disabled: boolean;
  /** The conversation's current size in tokens, for the shrink warning; `null` when unknown. */
  readonly conversationTokens: number | null;
  /** Settings, Models on one side (MANAGE KEYS, PRICES AND LEVELS). */
  /** Opens Settings, Models on a side; `addKey` opens Add key on that provider. */
  readonly onOpenSettings: (side: ModelsSide, addKey?: OwnKeyProviderId | null) => void;
  /** The level block of the session's model; `null` when it has no levels. */
  readonly reasoning?: ComposerModelReasoning | null;
  /** Where the panel rises: the composer's top edge. Absent, it hangs from the key. */
  readonly panelHost?: HTMLElement | null;
  /**
   * `chip` (the box's edged key, the id), `name` (the desk's edged key, the
   * short display name) or `cell` (the mark-only cell).
   */
  readonly face?: ModelKeyFace;
}

/** The id a row shows: without its vendor prefix, which its maker's mark names. */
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
    <ModelPanel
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
      onOpenSettings={(...open) => {
        setOpen(false);
        onOpenSettings(...open);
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
        {face === "cell" ? (
          <ModelMakerGlyph modelId={modelId} />
        ) : (
          <ModelChipFace
            modelId={modelId}
            chevron
            {...(face === "name" ? { label: modelShortName(current?.displayName ?? modelId) } : {})}
          />
        )}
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
  label,
}: {
  readonly modelId: string;
  readonly chevron: boolean;
  /** The words in place of the id: the desk chip's short display name, in the sans. */
  readonly label?: string;
}): JSX.Element {
  return (
    <>
      <ModelMakerGlyph modelId={modelId} />
      {label === undefined ? (
        <span data-vex-model-id className="vex-mpk-key__id">
          {shortModelId(modelId)}
        </span>
      ) : (
        <span data-vex-model-label className="vex-mpk-key__name">
          {label}
        </span>
      )}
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
  readonly onPick: (option: ModelOptionDto, source: ModelSource | null) => void;
  readonly source: ModelSource | null;
  readonly staleSource: ComposerModelMenuProps["staleSource"];
  readonly conversationTokens: number | null;
  readonly reasoning: ComposerModelReasoning | null;
  readonly onClose: () => void;
  /** Opens Settings, Models on a side; `addKey` opens Add key on that provider. */
  readonly onOpenSettings: (side: ModelsSide, addKey?: OwnKeyProviderId | null) => void;
}

/** One runnable source's rows, as far as its list has answered. */
interface SourceRows {
  readonly entry: RunnableSource;
  readonly rows: readonly ModelOptionDto[];
  readonly status: "ready" | "loading" | "failed";
}

type ListQuery = ReturnType<typeof useAvailableModelsFor>[number];

/** A source's list as the panel shows it: its rows, still loading, or failed. */
function rowsOf(query: ListQuery | undefined): Pick<SourceRows, "rows" | "status"> {
  const data = query?.data;
  if (data === undefined) return { rows: [], status: query?.isError === true ? "failed" : "loading" };
  return data.ok ? { rows: data.data.models, status: "ready" } : { rows: [], status: "failed" };
}

/**
 * What the keyboard can reach: a runnable source's model, or a long
 * source's "Show all", which expands that source in place.
 */
type Reachable =
  | { readonly kind: "row"; readonly key: string; readonly source: ModelSource | null; readonly option: ModelOptionDto }
  | { readonly kind: "more"; readonly key: string; readonly sectionId: string; readonly reveals: string | null };

function rowKey(sectionId: string, modelId: string): string {
  return `${sectionId}|${modelId}`;
}

/**
 * The panel: every source that can run now, the chat's own first, each
 * under its head; then the sources to check or set up, a line each. The default's list is the one the
 * composer already holds; every other source's list is read when the panel
 * opens, each on its own, and cached for a minute, so a slow or failing
 * source never holds the others. Picking a row of any runnable source sets
 * the chat's source and model in one step.
 */
function ModelPanel({
  panelRef,
  hosted,
  modelId,
  provider,
  options,
  onPick,
  source,
  staleSource,
  conversationTokens,
  reasoning,
  onClose,
  onOpenSettings,
}: PanelProps): JSX.Element {
  const listboxId = useId();
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const keysQuery = useOwnKeys();
  const keys = keysQuery.data?.ok === true ? keysQuery.data.data : null;

  // What the chat runs on now: a saved source that cannot run reads as the default.
  const runsOn = staleSource !== null && staleSource !== undefined && sameModelSource(staleSource.source, source) ? null : source;
  const vex = runsOn?.kind === "vex" || (runsOn === null && (keys === null ? provider === "vexcloud" : keys.active === "vex"));
  const { runnable, unset } = useMemo(() => pickerSources(keys, runsOn), [keys, runsOn]);
  // Without the key list, the chat's own list alone, under the head it names.
  const entries: readonly RunnableSource[] =
    runnable.length > 0
      ? runnable
      : [{ id: sourceId(runsOn), source: runsOn, name: vex ? "Vex Inference" : "Your key", key: null, isDefault: runsOn === null }];
  const lists = useAvailableModelsFor(entries.map((entry) => entry.source));
  const sources: readonly SourceRows[] = entries.map((entry, index) => {
    const read = rowsOf(lists[index]);
    // The default's list is the composer's own until its query answers here.
    if (read.status !== "ready" && entry.source === null && runsOn === null && options.length > 0) {
      return { entry, rows: options, status: "ready" };
    }
    return { entry, ...read };
  });

  const needle = query.trim();
  // Sources expanded past their short list, for this open of the panel.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const drawn = sources
    .map((section) => {
      const visible = section.rows.filter((option) => matches(option, needle));
      // A search covers every row; only an untouched huge list is shortened.
      const capped = needle.length === 0 && !expanded.has(section.entry.id) && isCut(visible.length);
      const shown = capped
        ? shortList(visible, (option) => option.modelId === modelId && sameModelSource(section.entry.source, runsOn))
        : defaultFirst(visible);
      const reveals = capped ? (visible.find((option) => !shown.includes(option))?.modelId ?? null) : null;
      return { ...section, shown, capped, total: visible.length, reveals };
    })
    .filter((section) => needle.length === 0 || section.shown.length > 0);
  // No models to match: a line matches on its provider's name.
  const lines = unset.filter(
    (entry) => needle.length === 0 || unsetSearchName(entry).toLowerCase().includes(needle.toLowerCase()),
  );
  // A key the user already has but whose check failed or never ran, apart
  // from the sources to add: it needs a check, not a key.
  const needsCheck = lines.filter((entry) => entry.reason === "check_failed" || entry.reason === "not_checked");
  const toAdd = lines.filter((entry) => !needsCheck.includes(entry));

  // Keyboard travel: the runnable rows, in the order they draw.
  const flat: readonly Reachable[] = drawn.flatMap((section): Reachable[] => [
    ...section.shown.map(
      (option): Reachable => ({
        kind: "row",
        key: rowKey(section.entry.id, option.modelId),
        source: section.entry.source,
        option,
      }),
    ),
    ...(section.capped
      ? [{ kind: "more" as const, key: rowKey(section.entry.id, "|more"), sectionId: section.entry.id, reveals: section.reveals }]
      : []),
  ]);
  const [activeKey, setActiveKey] = useState<string | null>(() => rowKey(sourceId(runsOn), modelId));
  const found = activeKey === null ? -1 : flat.findIndex((row) => row.key === activeKey);
  const activeIndex = found < 0 ? 0 : found;
  const optionId = (index: number): string => `${listboxId}-option-${index}`;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    searchRef.current?.focus();
  }, []);
  // The active row stays in view while the arrows move it, and the chat's
  // own row is in view when the panel opens. Only the panel's list scrolls,
  // never the chat behind it. A row the pointer makes active never scrolls
  // the list: it is under the pointer already, and a scroll there would put
  // the next row under it, make that one active and scroll again.
  const follow = useRef(true);
  const hover = (row: Reachable | undefined): void => {
    follow.current = false;
    setActiveKey(row?.key ?? null);
  };
  const move = (key: string | null): void => {
    follow.current = true;
    setActiveKey(key);
  };
  useEffect(() => {
    if (!follow.current) return;
    const box = scrollRef.current;
    const row = document.getElementById(optionId(activeIndex));
    if (box === null || row === null) return;
    const edge = box.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    if (rect.top < edge.top) box.scrollTop -= edge.top - rect.top;
    else if (rect.bottom > edge.bottom) box.scrollTop += rect.bottom - edge.bottom;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the active row only
  }, [activeIndex]);

  const staleName =
    staleSource?.source.kind === "key"
      ? (() => {
          const keyId = staleSource.source.keyId;
          const key = keys?.keys.find((entry) => entry.id === keyId);
          return key === undefined ? null : keySourceName(key);
        })()
      : null;
  const backups = backupsFor(keys, runsOn);
  const anyKey = entries.some((entry) => entry.name !== "Vex Inference");

  const choose = (row: Reachable | undefined): void => {
    if (row === undefined) return;
    if (row.kind === "more") {
      // Expands the source in place; the first row it hid becomes active.
      setExpanded((was) => new Set([...was, row.sectionId]));
      setActiveKey(row.reveals === null ? null : rowKey(row.sectionId, row.reveals));
      return;
    }
    setActiveKey(row.key);
    onPick(row.option, row.source);
    // A pick closes the panel (owner decision, 2026-12-13): the level stays
    // one press away on the key.
    onClose();
  };

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const count = flat.length;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (count > 0) move(flat[(activeIndex + 1) % count]?.key ?? null);
        break;
      case "ArrowUp":
        event.preventDefault();
        if (count > 0) move(flat[(activeIndex - 1 + count) % count]?.key ?? null);
        break;
      case "Enter":
        // Never submits the composer form around it.
        event.preventDefault();
        follow.current = true;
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

  let flatIndex = -1;
  const rowCells = (option: ModelOptionDto, selected: boolean): JSX.Element => {
    const shrinks =
      conversationTokens !== null && option.contextLength !== null && option.contextLength < conversationTokens;
    const rowLevel = defaultLevel(option.reasoning);
    return (
      <>
        <span className="vex-mpk__name">
          <ModelBrandIcon modelId={option.modelId} size={14} />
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
      </>
    );
  };

  return (
    <div
      ref={panelRef}
      data-vex-area="composer-model-menu"
      data-vex-model-source={vex ? "vex" : "keys"}
      data-vex-model-view={sourceId(runsOn)}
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
          move(null);
        }}
        onKeyDown={onSearchKeyDown}
        className="vex-mpk__search"
      />

      <div aria-hidden="true" className="vex-mpk__heads vex-mpk__grid">
        <span data-col="model">Model</span>
        <span data-col="in">
          Input<small>per 1M</small>
        </span>
        <span data-col="out">
          Output<small>per 1M</small>
        </span>
        <span data-col="eff">Reasoning</span>
        <span />
      </div>
      {/* The notes scroll with the list: a row scrolled up is cut at the
          column heads' rule, never under a line of text. */}
      <div ref={scrollRef} className="vex-mpk__scroll vex-scroll-elevated">
        {anyKey ? <p className="vex-mpk__sub">Your keys are billed by your provider, not in VEX.</p> : null}
        {staleSource !== null && staleSource !== undefined ? (
          <p data-vex-model-stale role="status" className="vex-mpk__sub vex-mpk__stale">
            {staleSourceText(staleSource.reason, staleName)}
          </p>
        ) : null}
        <ul id={listboxId} role="listbox" aria-label="Models" className="vex-mpk__list">
          {needle.length > 0 && flat.length === 0 ? (
            <li role="presentation" className="vex-mpk__none">
              No model matches.
            </li>
          ) : null}
          {drawn.map((section) => {
            const { entry } = section;
            return (
              <li key={entry.id} role="presentation" data-vex-model-section={entry.id} className="vex-mpk__section">
                <div role="presentation" className="vex-mpk__srchead">
                  <SourceHeadMark entry={entry} />
                  <span>{entry.name}</span>
                  {entry.key !== null && !entry.isDefault ? <span className="vex-mpk__cap">{maskedKey(entry.key)}</span> : null}
                  {entry.key === null && entry.name === "Vex Inference" ? (
                    <Tag>Recommended</Tag>
                  ) : entry.isDefault ? (
                    <Tag quiet>Default</Tag>
                  ) : null}
                </div>
                {entry.key?.provider === "openrouter" ? (
                  <div role="presentation" data-vex-model-makers className="vex-mpk__sub vex-mpk__srcsub">
                    {makersLine(section.status === "ready" ? section.rows : null)}
                  </div>
                ) : null}
                <ul role="group" aria-label={entry.name} className="vex-mpk__list">
                  {section.status === "loading" && section.rows.length === 0 ? (
                    <li role="presentation" data-vex-model-section-loading className="vex-mpk__none vex-mpk__none--row">
                      Loading models…
                    </li>
                  ) : null}
                  {section.status === "failed" ? (
                    <li role="presentation" data-vex-model-section-error className="vex-mpk__none vex-mpk__none--row">
                      Could not load models.
                    </li>
                  ) : null}
                  {section.shown.map((option) => {
                    flatIndex += 1;
                    const index = flatIndex;
                    const reach = flat[index];
                    const selected = option.modelId === modelId && sameModelSource(entry.source, runsOn);
                    return (
                      <li
                        key={`${entry.id}:${option.modelId}`}
                        id={optionId(index)}
                        role="option"
                        aria-selected={selected}
                        data-vex-model-option={option.modelId}
                        data-vex-model-option-source={entry.id}
                        data-active={index === activeIndex ? "" : undefined}
                        onMouseEnter={() => hover(reach)}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => choose(reach)}
                        className="vex-mpk__row vex-mpk__grid"
                      >
                        {rowCells(option, selected)}
                      </li>
                    );
                  })}
                  {section.capped
                    ? (() => {
                        flatIndex += 1;
                        const index = flatIndex;
                        const reach = flat[index];
                        const from = entry.key === null ? "Vex Inference" : keyName(entry.key);
                        // An option, not a button: the search keeps focus and
                        // walks the list by aria-activedescendant, which may
                        // only name a node of the listbox it controls, and a
                        // listbox holds options and groups alone. Disabled
                        // because it never becomes the pick; its press and
                        // Enter expand the source instead.
                        return (
                          <li
                            key={`${entry.id}:more`}
                            id={optionId(index)}
                            role="option"
                            aria-selected={false}
                            aria-disabled="true"
                            data-vex-model-more={entry.id}
                            data-active={index === activeIndex ? "" : undefined}
                            onMouseEnter={() => hover(reach)}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => choose(reach)}
                            className="vex-mpk__more"
                          >
                            Show all {section.total} models from {from}
                          </li>
                        );
                      })()
                    : null}
                </ul>
              </li>
            );
          })}
        </ul>

        <SetupLines
          id={`${listboxId}-check`}
          title="Needs a check"
          kind="check"
          lines={needsCheck}
          onOpenSettings={onOpenSettings}
        />
        <SetupLines
          id={`${listboxId}-add`}
          title="Add a direct key"
          kind="add"
          lines={toAdd}
          onOpenSettings={onOpenSettings}
        />

        {backups !== null ? (
          <div data-vex-model-backups className="vex-mpk__backups">
            <p className="vex-mpk__group">{backups.title}</p>
            <p className="vex-mpk__sub">
              {runsOn === null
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

/**
 * One section of lines with no models: a source to set up, each its mark,
 * its name and a quiet link. It stands outside the listbox: a line holds no
 * model to pick, only a way to Settings, so it is a list item with a button,
 * not an option; the arrows pass it by and Tab reaches the link (an option
 * could not hold a button, and a disabled option would call a working link
 * unavailable).
 */
function SetupLines({
  id,
  title,
  kind,
  lines,
  onOpenSettings,
}: {
  readonly id: string;
  readonly title: string;
  readonly kind: "check" | "add";
  readonly lines: readonly UnsetSource[];
  readonly onOpenSettings: (side: ModelsSide, addKey?: OwnKeyProviderId | null) => void;
}): JSX.Element | null {
  if (lines.length === 0) return null;
  return (
    <div data-vex-model-unset={kind} className="vex-mpk__unset">
      <p id={id} className="vex-mpk__unset-head">
        {title}
      </p>
      <ul aria-labelledby={id} className="vex-mpk__offlist">
        {lines.map((entry) => {
          const action = unsetAction(entry);
          const word = unsetStateWord(entry.reason);
          return (
            <li key={entry.id} data-vex-model-unset-source={entry.id} className="vex-mpk__offline">
              <span aria-hidden="true" className="vex-mpk__offmark">
                <SourceMark provider={entry.provider} />
              </span>
              <span>{entry.name}</span>
              {word === null ? null : <span className="vex-mpk__offword">{word}</span>}
              <button
                type="button"
                aria-label={`${action.label}: ${entry.name}`}
                className="vex-mpk__link vex-mpk__srclink"
                onClick={() => onOpenSettings(action.side, action.addKey)}
              >
                {action.label}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** A runnable source's mark: its key's provider, Vex Inference's, or none for an unread key. */
function SourceHeadMark({ entry }: { readonly entry: RunnableSource }): JSX.Element | null {
  if (entry.key !== null) return <SourceMark provider={entry.key.provider} />;
  return entry.name === "Vex Inference" ? <SourceMark provider={null} /> : null;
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
