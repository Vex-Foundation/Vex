/**
 * Set a price alert on one followed token or Lighter market: a condition, a
 * value (a price or a percent) and an optional note. A token's price is USD;
 * a Lighter market's is its own quote asset (USDC, USDG), labelled as such,
 * and a verified bundled market's level is per its unit ("per 1,000 PEPE"),
 * which the form states. The engine stores the level and refuses by name: a
 * level the price is already past, too many alerts, a value it cannot read.
 */

import { useId, useState, type FormEvent, type JSX } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ALERT_NOTE_MAX_CHARS, type PriceAlertCondition, type WatchlistItemDto } from "@shared/schemas/alerts.js";
import { Button } from "../../../components/ui/button.js";
import { SelectMenu } from "../../../components/ui/select-menu.js";
import { invalidateWatchlist } from "../../../lib/api/alerts.js";
import { CONDITION_OPTIONS, alertUnitWords, isLighterAsset, valueHint } from "./watchlist-format.js";

function isCondition(value: string): value is PriceAlertCondition {
  return CONDITION_OPTIONS.some((option) => option.value === value);
}

function isLevel(condition: PriceAlertCondition): boolean {
  return condition === "above" || condition === "below";
}

/** The value field's label: "Price (USDG)" for a Lighter level, else "Value". */
function valueLabel(item: WatchlistItemDto, condition: PriceAlertCondition): string {
  if (!isLighterAsset(item) || !isLevel(condition)) return "Value";
  return item.quoteAsset === null ? "Price" : `Price (${item.quoteAsset})`;
}

/** The placeholder: a Lighter level is in its quote asset, never "USD". */
function placeholderFor(item: WatchlistItemDto, condition: PriceAlertCondition): string {
  if (!isLighterAsset(item) || !isLevel(condition)) return valueHint(condition);
  const quote = item.quote?.price;
  return quote === undefined ? `${item.quoteAsset ?? "Quote"} price` : `${item.quoteAsset ?? "Quote"} price, now ${quote}`;
}

export function SetAlertForm({
  item,
  onDone,
}: {
  readonly item: WatchlistItemDto;
  readonly onDone: () => void;
}): JSX.Element {
  const queryClient = useQueryClient();
  const valueId = useId();
  const noteId = useId();
  const conditionLabelId = useId();
  const [condition, setCondition] = useState<PriceAlertCondition>("above");
  const [value, setValue] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const unit = alertUnitWords(item);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (value.trim() === "" || busy) return;
    setBusy(true);
    setRefusal(null);
    const shared = {
      condition,
      value: value.trim(),
      ...(note.trim() === "" ? {} : { note: note.trim() }),
    };
    // A Lighter row stores its environment as `chain` and its catalogue
    // symbol as `label`; the engine resolves it again by those two.
    const input = isLighterAsset(item)
      ? { venue: "lighter" as const, environment: item.chain === "rhc" ? "rhc" as const : "core" as const, market: item.label, ...shared }
      : { chain: item.chain, tokenAddress: item.address, label: item.label, ...shared };
    void window.vex.alerts
      .setPriceAlert(input)
      .then((result) => {
        setBusy(false);
        if (!result.ok) {
          setRefusal(result.error.message);
          return;
        }
        if (!result.data.ok) {
          setRefusal(result.data.message);
          return;
        }
        void invalidateWatchlist(queryClient);
        onDone();
      });
  };

  return (
    <form
      className="flex flex-col gap-2 border-t border-rule-quiet pt-3"
      aria-label={`Set an alert on ${item.label}`}
      onSubmit={submit}
      data-testid="watchlist-alert-form"
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <span id={conditionLabelId} className="text-[12px] font-medium text-ink-tertiary">
            When
          </span>
          <SelectMenu
            value={condition}
            options={CONDITION_OPTIONS}
            onChange={(next) => {
              if (isCondition(next)) setCondition(next);
            }}
            ariaLabelledBy={conditionLabelId}
            className="w-40"
          />
        </div>
        <div className="flex w-40 flex-col gap-1.5">
          <label htmlFor={valueId} className="text-[12px] font-medium text-ink-tertiary">
            {valueLabel(item, condition)}
          </label>
          <input
            id={valueId}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={placeholderFor(item, condition)}
            data-testid="watchlist-alert-value"
            className="h-10 border border-rule bg-surface-field px-3 font-mono text-[13px] text-ink-primary outline-none focus:border-accent-primary"
          />
        </div>
        <div className="flex min-w-[12rem] flex-1 flex-col gap-1.5">
          <label htmlFor={noteId} className="text-[12px] font-medium text-ink-tertiary">
            Note (optional)
          </label>
          <input
            id={noteId}
            type="text"
            maxLength={ALERT_NOTE_MAX_CHARS}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className="h-10 border border-rule bg-surface-field px-3 text-[13px] text-ink-primary outline-none focus:border-accent-primary"
          />
        </div>
        <Button type="submit" disabled={busy || value.trim() === ""} aria-busy={busy}>
          {busy ? "Setting…" : "Set alert"}
        </Button>
        <Button type="button" variant="quiet" onClick={onDone}>
          Cancel
        </Button>
      </div>
      {unit !== null && isLevel(condition) ? (
        <p className="m-0 text-[12px] text-ink-secondary" data-testid="watchlist-alert-unit">
          {`The price is ${unit}, as ${item.label} is quoted on Lighter.`}
        </p>
      ) : null}
      {refusal === null ? null : (
        <p role="alert" className="m-0 text-[13px] text-ink-primary" data-testid="watchlist-alert-refusal">
          {refusal}
        </p>
      )}
    </form>
  );
}
