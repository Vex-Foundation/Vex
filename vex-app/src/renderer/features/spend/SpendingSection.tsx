/**
 * SETTINGS > SPENDING (owner decision, 2026-12-14; docs/design/H3-DESKTOP.md
 * section 4.27; `vex-app/docs/SPEND_LIMITS.md`): the person's limits on what
 * Vex may spend on its own in Full access, in the Security and wallets group
 * after Vault.
 *
 * Its head is the section's name, its status word ("$100 / $500", "Paused"
 * or "Off") and the one line "Vex asks you before any trade above these, and
 * only you can change them." Then four calm rows (section 1.9's `.vex-pref`,
 * a rule over each, nothing boxed, no blue key on the page):
 *
 *   Per trade        the amount or "No limit", and a quiet Edit key
 *   Per day          the same
 *   Last 24 hours    "$320 of $500" over a thin meter
 *   Pause all        the switch
 *
 * Edit opens the limit's dialog (`SpendLimitDialog`). Turning Pause all on
 * lands at once; turning it off, like raising a limit, comes back from main
 * as `spend.reauth_required` and opens "Confirm it's you"
 * (`SpendReauthDialog`). The view is the api module's live query: main
 * broadcasts every change, so another window's edit or a trade's spend shows
 * here without a reload.
 *
 * While the limits cannot be read the rows are not drawn: a guessed limit is
 * worse than none, and the guard asks for every money action meanwhile.
 */

import { useId, useState, type JSX } from "react";
import type { SpendLimitsView } from "@shared/schemas/spend-limits.js";
import { Button } from "../../components/ui/button.js";
import { CellMeter } from "../../components/ui/cell-meter.js";
import { useSpendLimits } from "../../lib/api/spend-limits.js";
import { SettingsHead } from "../appShell/screens/SettingsScreen/SettingsHead.js";
import { spendingRegisterStatus } from "../appShell/screens/SettingsScreen/settings-sections.js";
import { SpendLimitDialog } from "./SpendLimitDialog.js";
import { SpendReauthDialog } from "./SpendReauthDialog.js";
import {
  EDIT_KEY,
  limitWord,
  PAUSE_HELP,
  PAUSE_HELP_ON,
  PAUSE_TITLE,
  PER_DAY_HELP,
  PER_DAY_TITLE,
  PER_TRADE_HELP,
  PER_TRADE_TITLE,
  SPENDING_LEAD,
  SPENDING_LOADING,
  SPENDING_RETRY_KEY,
  SPENDING_SECTION_NAME,
  SPENDING_UNREADABLE,
  type SpendLimitField,
  USAGE_METER_CELLS,
  usageCells,
  usageLine,
  USED_HELP,
  USED_TITLE,
} from "./spend-copy.js";
import { useSpendChange } from "./useSpendChange.js";

export function SpendingSection(): JSX.Element {
  const query = useSpendLimits();
  const view = query.data?.ok === true ? query.data.data : null;
  const spend = useSpendChange();
  const [editing, setEditing] = useState<SpendLimitField | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function setPaused(paused: boolean): Promise<void> {
    if (view === null) return;
    setMessage(null);
    const outcome = await spend.send({ kind: "pause", paused }, view.revision);
    if (outcome.kind === "refused") setMessage(outcome.message);
  }

  const notice = message ?? spend.notice;

  return (
    <div className="flex w-full flex-col gap-4" data-vex-settings-spending={view === null ? "unread" : view.paused ? "paused" : "running"}>
      <SettingsHead title={SPENDING_SECTION_NAME} status={spendingRegisterStatus(view)} lead={SPENDING_LEAD} />
      {notice !== null ? (
        <p role="alert" className="vex-pref__alert vex-spend__notice" data-vex-spend-notice="">
          {notice}
        </p>
      ) : null}
      {view === null ? (
        <SpendingUnread
          failed={query.isError || query.data?.ok === false}
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : (
        <div className="vex-spend" data-vex-spend-rows="">
          <LimitRow
            field="perTrade"
            title={PER_TRADE_TITLE}
            help={PER_TRADE_HELP}
            value={view.perTradeUsd}
            disabled={spend.pending}
            onEdit={() => {
              spend.clearNotice();
              setMessage(null);
              setEditing("perTrade");
            }}
          />
          <LimitRow
            field="daily"
            title={PER_DAY_TITLE}
            help={PER_DAY_HELP}
            value={view.dailyUsd}
            disabled={spend.pending}
            onEdit={() => {
              spend.clearNotice();
              setMessage(null);
              setEditing("daily");
            }}
          />
          <UsageRow view={view} />
          <PauseRow
            paused={view.paused}
            disabled={spend.pending || spend.reauth.open}
            onToggle={() => {
              void setPaused(!view.paused);
            }}
          />
        </div>
      )}
      <SpendLimitDialog field={editing} view={view} spend={spend} onClose={() => setEditing(null)} />
      <SpendReauthDialog model={spend.reauth} />
    </div>
  );
}

function SpendingUnread({ failed, onRetry }: { readonly failed: boolean; readonly onRetry: () => void }): JSX.Element {
  if (!failed) {
    return (
      <p className="vex-pref__help" role="status" data-vex-spend-unread="loading">
        {SPENDING_LOADING}
      </p>
    );
  }
  return (
    <section className="vex-pref vex-pref--top" data-vex-spend-unread="failed">
      <div>
        <p className="vex-pref__help vex-spend__unread">{SPENDING_UNREADABLE}</p>
      </div>
      <div className="vex-pref__control">
        <Button variant="quiet" size="sm" onClick={onRetry} data-vex-spend-retry="">
          {SPENDING_RETRY_KEY}
        </Button>
      </div>
    </section>
  );
}

function LimitRow({
  field,
  title,
  help,
  value,
  disabled,
  onEdit,
}: {
  readonly field: SpendLimitField;
  readonly title: string;
  readonly help: string;
  readonly value: number | null;
  readonly disabled: boolean;
  readonly onEdit: () => void;
}): JSX.Element {
  return (
    <section aria-label={title} className="vex-pref vex-pref--top" data-vex-spend-row={field}>
      <div>
        <h3 className="vex-pref__title">{title}</h3>
        <p className="vex-pref__help">{help}</p>
      </div>
      <div className="vex-pref__control">
        <span className="vex-pref__word vex-num" data-vex-spend-value={value === null ? "none" : String(value)}>
          {limitWord(value)}
        </span>
        <Button
          variant="quiet"
          size="sm"
          disabled={disabled}
          aria-label={`${EDIT_KEY} ${title.toLowerCase()} limit`}
          onClick={onEdit}
          data-vex-spend-edit-key={field}
        >
          {EDIT_KEY}
        </Button>
      </div>
    </section>
  );
}

function UsageRow({ view }: { readonly view: SpendLimitsView }): JSX.Element {
  const line = usageLine(view);
  const over = view.dailyUsd !== null && view.usedLast24hUsd >= view.dailyUsd;
  return (
    <section aria-label={USED_TITLE} className="vex-pref vex-pref--top" data-vex-spend-row="used">
      <div>
        <h3 className="vex-pref__title">{USED_TITLE}</h3>
        <p className="vex-pref__help">{USED_HELP}</p>
      </div>
      <div className="vex-pref__control vex-spend__usage">
        <span className="vex-pref__word vex-num" data-vex-spend-used="">
          {line}
        </span>
        {view.dailyUsd === null ? null : (
          <CellMeter
            className="vex-spend__meter"
            value={usageCells(view)}
            max={USAGE_METER_CELLS}
            over={over}
            label={`${USED_TITLE}: ${line}`}
            data-vex-spend-meter=""
          />
        )}
      </div>
    </section>
  );
}

function PauseRow({
  paused,
  disabled,
  onToggle,
}: {
  readonly paused: boolean;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}): JSX.Element {
  const switchId = useId();
  return (
    <section aria-label={PAUSE_TITLE} className="vex-pref vex-pref--top" data-vex-spend-row="pause">
      <div>
        <label htmlFor={switchId} className="vex-pref__title" data-vex-pref-row-press="">
          {PAUSE_TITLE}
        </label>
        <p className="vex-pref__help">{paused ? PAUSE_HELP_ON : PAUSE_HELP}</p>
      </div>
      <div className="vex-pref__control">
        <button
          id={switchId}
          type="button"
          role="switch"
          aria-checked={paused}
          aria-label={PAUSE_TITLE}
          disabled={disabled}
          onClick={onToggle}
          className="vex-switch"
          data-vex-spend-pause-switch=""
        />
      </div>
    </section>
  );
}
