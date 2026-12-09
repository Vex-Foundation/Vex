/**
 * Editable model combobox with a bounded catalogue panel: OpenRouter's and
 * Vex Inference's catalogues, and the user's own endpoint's list (which names
 * its source and marks a model whose tool support is unknown).
 *
 * R3: the open panel is `.vex-wz-picker` (a blue frame under its field, no top
 * edge). A row carries the name, the mono id under it and the mono meta at the
 * right; the highlighted row takes the selection wash with a blue name. The
 * listbox roles, ids and keyboard are unchanged.
 *
 * A failed list read is said once. Without `failedMessage` the open panel
 * says the catalogue is unavailable, as before. With it (the user's own
 * endpoint, whose read can fail for many reasons) the picker says that
 * message under the field, open or closed, with its Retry key, and the panel
 * says nothing more about it.
 */

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
} from "react";
import {
  IconChevronDown,
  IconRefresh,
} from "../../../../components/icons/index.js";
import type { ProviderModelOption } from "@shared/schemas/provider.js";
import { Input } from "../../../../components/ui/input.js";
import { cn } from "../../../../lib/utils.js";
import { formatModelMeta } from "./formatModelMeta.js";
import { ModelBrandIcon } from "./ModelBrandIcon.js";

const MAX_VISIBLE_RESULTS = 50;

function searchableText(model: ProviderModelOption): string {
  return `${model.displayName} ${model.modelId} ${model.providerId}`.toLowerCase();
}

export interface ModelPickerProps {
  readonly id: string;
  readonly value: string;
  readonly models: ReadonlyArray<ProviderModelOption>;
  readonly loading: boolean;
  readonly failed: boolean;
  /** Why the list read failed, said once under the field while `failed`. */
  readonly failedMessage?: string | null;
  readonly disabled?: boolean;
  readonly onChange: (modelId: string) => void;
  readonly onRetry: () => void;
  /** Where the list comes from, as users read it. Defaults to OpenRouter. */
  readonly sourceName?: string;
  /** A short note beside a row (and the selected model), e.g. "tool support unknown". */
  readonly noteFor?: (model: ProviderModelOption) => string | null;
}

export function ModelPicker({
  id,
  value,
  models,
  loading,
  failed,
  failedMessage = null,
  disabled = false,
  onChange,
  onRetry,
  sourceName = "OpenRouter",
  noteFor,
}: ModelPickerProps): JSX.Element {
  const listboxId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const query = value.trim().toLowerCase();
  const filtered = useMemo(() => {
    const matches =
      query.length === 0
        ? models
        : models.filter((model) => searchableText(model).includes(query));
    return matches.slice(0, MAX_VISIBLE_RESULTS);
  }, [models, query]);
  const selected = useMemo(
    () => models.find((model) => model.modelId === value.trim()) ?? null,
    [models, value],
  );

  useEffect(() => setActiveIndex(0), [query, models]);
  useEffect((): (() => void) | undefined => {
    if (!open) return undefined;
    const onDocumentMouseDown = (event: MouseEvent): void => {
      const root = rootRef.current;
      if (root !== null && !root.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocumentMouseDown);
    return () => document.removeEventListener("mousedown", onDocumentMouseDown);
  }, [open]);

  const choose = useCallback(
    (model: ProviderModelOption): void => {
      onChange(model.modelId);
      setOpen(false);
    },
    [onChange],
  );

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>): void => {
      const count = filtered.length;
      switch (event.key) {
        case "ArrowDown":
          event.preventDefault();
          if (!open) setOpen(true);
          else if (count > 0) setActiveIndex((index) => (index + 1) % count);
          break;
        case "ArrowUp":
          event.preventDefault();
          if (!open) setOpen(true);
          else if (count > 0) {
            setActiveIndex((index) => (index - 1 + count) % count);
          }
          break;
        case "Home":
          if (open && count > 0) {
            event.preventDefault();
            setActiveIndex(0);
          }
          break;
        case "End":
          if (open && count > 0) {
            event.preventDefault();
            setActiveIndex(count - 1);
          }
          break;
        case "Enter": {
          const active = filtered[activeIndex];
          if (open && active !== undefined) {
            event.preventDefault();
            choose(active);
          }
          break;
        }
        case "Escape":
          if (open) {
            event.preventDefault();
            setOpen(false);
          }
          break;
        case "Tab":
          if (open) setOpen(false);
          break;
        default:
          break;
      }
    },
    [activeIndex, choose, filtered, open],
  );

  const showPanel = open && !disabled;
  const active = filtered[activeIndex];
  const failureLine = failed && failedMessage !== null;
  const failureSentence =
    failedMessage === null || /[.!?]$/.test(failedMessage.trim()) ? failedMessage : `${failedMessage.trim()}.`;
  return (
    <div ref={rootRef} className="relative">
      <div className="relative">
        <Input
          id={id}
          role="combobox"
          aria-haspopup="listbox"
          aria-autocomplete="list"
          aria-expanded={showPanel}
          aria-controls={showPanel ? listboxId : undefined}
          aria-activedescendant={
            showPanel && active !== undefined
              ? `${listboxId}-option-${activeIndex}`
              : undefined
          }
          type="text"
          autoComplete="off"
          spellCheck={false}
          placeholder={
            loading ? "Loading tool-capable models…" : "Search models or enter an id"
          }
          value={value}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            onChange(event.target.value);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
          className="pr-10 font-mono vex-num text-[14px]"
        />
        <IconChevronDown
          size={15}
          className={cn(
            "pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-tertiary transition-transform",
            showPanel && "rotate-180",
          )} />
      </div>

      {selected !== null && !showPanel ? (
        <p className="mt-1.5 flex items-center gap-1.5 text-[12.5px] text-ink-tertiary">
          <ModelBrandIcon modelId={selected.modelId} size={13} />
          <span>{selected.displayName}</span>
          {formatModelMeta(selected) ? (
            <span className="font-mono vex-num">
              · {formatModelMeta(selected)}
            </span>
          ) : null}
          {noteFor?.(selected) ? (
            <span data-vex-model-note="">· {noteFor(selected)}</span>
          ) : null}
        </p>
      ) : null}

      {failureLine ? (
        <div className="mt-1.5 flex items-center justify-between gap-3" data-vex-provider-list-error="">
          <p role="alert" className="text-[12.5px] text-ink-primary">
            {failureSentence} Manual entry still works.
          </p>
          <button type="button" onClick={onRetry} className="vex-wz-link shrink-0">
            <IconRefresh size={12} />
            Retry
          </button>
        </div>
      ) : null}

      {showPanel ? (
        <div
          id={listboxId}
          role="listbox"
          aria-label={`${sourceName} models`}
          className="vex-wz-picker absolute left-0 right-0 top-full z-20 max-h-56 overflow-y-auto"
        >
          {loading ? (
            <p className="px-3 py-2.5 text-[12.5px] text-ink-tertiary">
              Loading tool-capable models from {sourceName}…
            </p>
          ) : failed && !failureLine ? (
            <div className="flex items-center justify-between gap-3 px-3 py-2.5">
              <p className="text-[12.5px] text-ink-secondary">
                Catalogue unavailable. Manual entry still works.
              </p>
              <button
                type="button"
                onClick={onRetry}
                className="vex-wz-link shrink-0"
              >
                <IconRefresh size={12} />
                Retry
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <p className="px-3 py-2.5 text-[12.5px] text-ink-tertiary">
              No match. Press Enter to use this model id.
            </p>
          ) : (
            filtered.map((model, index) => {
              const isActive = index === activeIndex;
              const isSelected = model.modelId === value.trim();
              const note = noteFor?.(model) ?? null;
              const meta = [formatModelMeta(model), note].filter((part) => part !== null && part.length > 0).join(" · ");
              return (
                <div
                  key={model.modelId}
                  id={`${listboxId}-option-${index}`}
                  role="option"
                  aria-selected={isSelected}
                  data-active={isActive ? "" : undefined}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(model)}
                  className="vex-wz-picker__o cursor-pointer"
                >
                  <span className="vex-wz-picker__t flex min-w-0 items-center gap-2">
                    <ModelBrandIcon
                      modelId={model.modelId}
                      size={16}
                      className="shrink-0"
                    />
                    <span className="truncate">{model.displayName}</span>
                  </span>
                  <span className="vex-wz-picker__m min-w-0 truncate pl-6">
                    {model.modelId}
                  </span>
                  {meta ? (
                    <span className="vex-wz-picker__x text-right">{meta}</span>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}
