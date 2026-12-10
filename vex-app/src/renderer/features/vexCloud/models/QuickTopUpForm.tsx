/**
 * Quick top-up (Cloud's `QuickTopUp.tsx` layout; owner, 2026-10-31: "too
 * many steps for users"): the EDITING view of the deposit form in
 * Settings > Models, the Vex Inference side. It is drawn by `DepositTab`'s
 * own form (`variant="quick"`), which keeps the whole money path: the same
 * wallet rule (only a wallet linked to the account can deposit), the same
 * amount reading, and the same `review` press, which asks main to prepare
 * the deposit and then shows the EXISTING approval card (deposit address,
 * fee bound, expiry, the two-press confirm). Nothing here sends.
 *
 * ```
 * section[data-vex-quick-top-up]   "Quick top-up", its lead
 *   row     From your wallet       the wallet, its VEX, Change (the existing wallet select)
 *   row     Amount                 $5 · $10 · $25 · Max · Other, each with its VEX; Other shows the field
 *   line                           the amount and its value, or the reason it cannot go
 *   go      Your wallet asks       "1 transaction", then the TOP UP key
 *   flow                           Already linked, Send, Credit, Finalize
 * ```
 *
 * The presets ONLY fill the amount text the form already owns; the amount
 * is then read and gated exactly as a typed one.
 */

import { useId, useMemo, useState, type JSX } from "react";
import type { VexCloudAccount } from "@shared/schemas/vex-cloud.js";
import type { VexCloudDepositWallet } from "@shared/schemas/vex-cloud-funding.js";
import { formatMicroUsd, formatMicroUsdEstimate, formatVexExact, weiToMicroUsdFloor } from "@shared/vex-cloud-money.js";
import { Button } from "../../../components/ui/button.js";
import { Swatch, type SwatchState } from "../../../components/ui/swatch.js";
import { WalletSelect } from "../../appShell/SessionWalletSelect.js";
import { NOT_AVAILABLE, rateOf, shortAddress, type AmountReading } from "../funding/funding-model.js";
import {
  amountSteps,
  presetOf,
  presetText,
  stepLabel,
  STEP_PRESETS,
  type AmountPreset,
} from "./top-up-model.js";

export const QUICK_TOP_UP_TITLE = "Quick top-up";
export const QUICK_TOP_UP_LEAD = "VEX from your wallet straight to your Vex Inference account.";
export const FINALIZE_DETAIL = "After the chain finalizes, about 16 minutes";

export interface QuickTopUpFormProps {
  readonly account: VexCloudAccount;
  readonly wallets: readonly VexCloudDepositWallet[];
  readonly isLinked: (address: string) => boolean;
  readonly walletAddress: string | null;
  readonly onWalletChange: (address: string | null) => void;
  readonly amountText: string;
  readonly onAmountText: (text: string) => void;
  /** The selected wallet when it can deposit (linked), else `null`. */
  readonly selected: VexCloudDepositWallet | null;
  readonly reading: AmountReading;
  readonly disabledReason: string | null;
  readonly preparing: boolean;
  readonly onReview: () => void;
  readonly onCancelPreparing: (() => void) | null;
  readonly message: string | null;
  readonly unlinkedNote: string;
}

interface FlowStep {
  readonly id: string;
  readonly state: SwatchState;
  readonly word: string;
  readonly detail: string | null;
}

export function QuickTopUpForm(props: QuickTopUpFormProps): JSX.Element {
  const { account, wallets, isLinked, selected, reading } = props;
  const amountId = useId();
  const [changing, setChanging] = useState(false);
  const [other, setOther] = useState(false);
  const rateX18 = rateOf(account.rate);
  const steps = useMemo(
    () => amountSteps(BigInt(account.limits.minDepositMicroUsd), rateX18),
    [account.limits.minDepositMicroUsd, rateX18],
  );
  const maxWei = selected?.vexWei == null ? null : BigInt(selected.vexWei);
  const matched = presetOf(props.amountText, steps, maxWei);
  // Text no preset fills (typed before, kept after a Reject) shows in the Other field, never hidden.
  const chosen: AmountPreset | null = other || (props.amountText.trim().length > 0 && matched === null) ? "other" : matched;
  const unlinked = wallets.filter((wallet) => !isLinked(wallet.address));
  const locked = props.preparing;

  const pick = (preset: AmountPreset): void => {
    if (preset === "other") {
      setOther(true);
      return;
    }
    const text = presetText(preset, steps, maxWei);
    if (text === null) return;
    setOther(false);
    props.onAmountText(text);
  };

  const presets: Array<{ readonly value: AmountPreset; readonly label: string; readonly sub: string | null; readonly usable: boolean }> = [
    ...STEP_PRESETS.flatMap((value, index) => {
      const step = steps[index];
      return step === undefined
        ? []
        : [
            {
              value,
              label: stepLabel(step.usdMicro),
              sub: step.wei === null ? null : `${formatVexExact(step.wei)} VEX`,
              usable: step.wei !== null,
            },
          ];
    }),
    {
      value: "max",
      label: "Max",
      sub:
        maxWei === null || maxWei <= 0n
          ? null
          : rateX18 === null
            ? `${formatVexExact(maxWei)} VEX`
            : formatMicroUsdEstimate(weiToMicroUsdFloor(maxWei, rateX18)),
      usable: maxWei !== null && maxWei > 0n,
    },
    { value: "other", label: "Other", sub: null, usable: true },
  ];

  const amountWei = reading.wei;
  const keyLabel = amountWei === null ? "Top up" : `Top up ${formatVexExact(amountWei)} VEX`;
  // The line under the amount: nothing before an amount is chosen, then the
  // amount and its value, or the reason the key is held (the form's own).
  const line =
    props.amountText.trim().length === 0 && props.disabledReason === "Enter an amount."
      ? null
      : props.disabledReason;

  const cap = formatMicroUsd(BigInt(account.limits.provisionalCapMicroUsd));
  const flow: readonly FlowStep[] = [
    selected === null
      ? { id: "linked", state: "idle", word: "Link", detail: "Sign in again to link this wallet" }
      : { id: "linked", state: "done", word: "Already linked", detail: null },
    { id: "sent", state: props.preparing ? "ongoing" : "idle", word: "Send", detail: "1 transaction" },
    { id: "credited", state: "idle", word: "Credit", detail: `Up to ${cap} usable at once` },
    { id: "final", state: "idle", word: "Finalize", detail: FINALIZE_DETAIL },
  ];

  return (
    <section className="vex-qtop" aria-labelledby={`${amountId}-title`} data-vex-quick-top-up="" data-testid="deposit-form">
      <header className="vex-qtop__h">
        <h3 id={`${amountId}-title`} className="vex-qtop__t">
          {QUICK_TOP_UP_TITLE}
        </h3>
        <p className="vex-qtop__lead">{QUICK_TOP_UP_LEAD}</p>
      </header>

      <div className="vex-qtop__row" data-vex-quick-top-up-from="">
        <span className="vex-qtop__cap">From your wallet</span>
        <div className="vex-qtop__from">
          {selected === null ? (
            <span className="vex-qtop__muted">
              {wallets.length === 0 ? "No EVM wallet yet." : "No linked wallet chosen."}
            </span>
          ) : (
            <>
              <span className="vex-qtop__who">
                <span className="vex-qtop__name">{selected.label}</span>
                <span className="vex-num font-mono">{shortAddress(selected.address)}</span>
              </span>
              <span className="vex-qtop__held vex-num font-mono">
                {selected.vexWei === null ? `VEX ${NOT_AVAILABLE}` : `${formatVexExact(BigInt(selected.vexWei))} VEX`}
              </span>
            </>
          )}
          {wallets.length > 1 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={locked}
              aria-expanded={changing}
              onClick={() => setChanging((open) => !open)}
              data-vex-quick-top-up-change=""
            >
              Change
            </Button>
          ) : null}
        </div>
      </div>
      {changing ? (
        <div className="vex-qtop__choice">
          <WalletSelect
            label="Wallet to deposit from"
            caption="EVM"
            value={props.walletAddress}
            allowNone={false}
            options={wallets.map((wallet) => ({
              id: wallet.address,
              address: wallet.address,
              label: `${wallet.label} · ${wallet.vexWei === null ? `VEX ${NOT_AVAILABLE}` : `${formatVexExact(BigInt(wallet.vexWei))} VEX`}`,
              ...(!isLinked(wallet.address) && { disabled: true, note: "not linked" }),
            }))}
            onChange={(next) => {
              props.onWalletChange(next);
              setChanging(false);
            }}
          />
          {unlinked.length === 0 ? null : (
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0" data-testid="deposit-unlinked">
              {unlinked.map((wallet) => (
                <li key={wallet.address} className="text-[13px] text-ink-secondary">
                  {wallet.label} <span className="vex-num font-mono">{shortAddress(wallet.address)}</span>: {props.unlinkedNote}
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      <div className="vex-qtop__row">
        <span className="vex-qtop__cap" aria-hidden="true">
          Amount
        </span>
        <div className="vex-qtop__amt">
          <div role="radiogroup" aria-label="Amount" className="vex-qtop__presets">
            {presets.map((preset) => (
              <button
                key={preset.value}
                type="button"
                role="radio"
                aria-checked={chosen === preset.value}
                aria-label={preset.sub === null ? preset.label : `${preset.label}, ${preset.sub}`}
                data-selected={chosen === preset.value ? "" : undefined}
                data-vex-quick-top-up-preset={preset.value}
                disabled={locked || !preset.usable}
                className="vex-qtop__preset"
                onClick={() => pick(preset.value)}
              >
                <span className="vex-qtop__preset-l">{preset.label}</span>
                {preset.sub === null ? null : <span className="vex-qtop__preset-s vex-num">{preset.sub}</span>}
              </button>
            ))}
          </div>
          {chosen === "other" ? (
            <div className="vex-qtop__other">
              <label htmlFor={amountId} className="sr-only">
                You send
              </label>
              <input
                id={amountId}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                spellCheck={false}
                value={props.amountText}
                placeholder="0"
                onChange={(event) => props.onAmountText(event.target.value)}
                disabled={locked}
                aria-describedby={`${amountId}-line`}
                className="vex-qtop__input vex-num"
              />
              <span className="vex-qtop__unit" data-testid="token-chip">
                VEX
              </span>
            </div>
          ) : null}
          <p id={`${amountId}-line`} className="vex-qtop__line" aria-live="polite" data-testid="deposit-disabled-reason">
            {line === null ? (
              amountWei === null || props.disabledReason !== null ? null : (
                <span>
                  <span className="vex-num font-mono">{formatVexExact(amountWei)} VEX</span>
                  {" · "}
                  {reading.usdLine ?? `USD estimate: ${NOT_AVAILABLE}`}
                </span>
              )
            ) : (
              <span className="vex-qtop__err">
                <Swatch state="error" size={10} />
                {line}
              </span>
            )}
          </p>
        </div>
      </div>

      <div className="vex-qtop__go">
        <span className="vex-qtop__asks">
          <span className="vex-qtop__cap">Your wallet asks</span> 1 transaction
        </span>
        <div className="flex items-center gap-2">
          {props.preparing && props.onCancelPreparing !== null ? (
            <Button type="button" variant="ink" onClick={props.onCancelPreparing}>
              Cancel
            </Button>
          ) : null}
          <Button
            type="button"
            onClick={props.onReview}
            disabled={props.disabledReason !== null || props.preparing}
            data-vex-quick-top-up-key=""
          >
            {props.preparing ? "Checking…" : keyLabel}
          </Button>
        </div>
      </div>

      <figure className="vex-tflow" aria-label="Top-up progress" data-vex-quick-top-up-flow="">
        <div className="vex-tflow__ends">
          <span>Your wallet</span>
          <span>Vex Inference account</span>
        </div>
        <ol className="vex-tflow__steps">
          {flow.map((step) => (
            <li key={step.id} className="vex-tflow__step" data-step={step.id} data-state={step.state}>
              <span aria-hidden="true" className="vex-tflow__line" />
              <Swatch state={step.state} size={10} />
              <span className="vex-tflow__word">{step.word}</span>
              {step.detail === null ? null : <span className="vex-tflow__detail">{step.detail}</span>}
            </li>
          ))}
        </ol>
      </figure>

      {props.message === null ? null : (
        <p role="alert" className="m-0 px-4 pb-3 text-[13px] text-ink-primary" data-testid="deposit-message">
          {props.message}
        </p>
      )}
    </section>
  );
}
