/**
 * Quick top-up and the balance card of Settings > Models, the Vex Inference
 * side: the pure decisions, so the screen's figures are testable without the
 * DOM. Cloud's `QuickTopUp.tsx` `amountSteps` and `AccountBodyView.tsx`
 * `spendableNow`, in Desktop's integer money (`@shared/vex-cloud-money.js`).
 *
 * The presets only FILL the amount text. What a filled amount may do is
 * decided exactly as for a typed one: `readAmount` (the minimum, the wallet's
 * VEX), then main's prepare, then the existing approval card.
 */

import type { VexCloudAccount } from "@shared/schemas/vex-cloud.js";
import { formatMicroUsd, formatVexExact, microUsdToWeiCeil, weiToMicroUsdFloor } from "@shared/vex-cloud-money.js";

const VEX = 10n ** 18n;

/** The steps as multiples of the gateway's minimum: $5, $10 and $25 at a $5 minimum. */
const STEP_TIMES = [1n, 2n, 5n] as const;

/** Each step's VEX is rounded up to this, so a step never reads like 14,577.26 VEX. */
export const STEP_ROUND_WEI = 100n * VEX;

export const STEP_PRESETS = ["step1", "step2", "step3"] as const;
export type StepPreset = (typeof STEP_PRESETS)[number];
export type AmountPreset = StepPreset | "max" | "other";

/** A dollar step and its VEX at the account's rate; `wei` is `null` without a rate. */
export interface TopUpStep {
  readonly usdMicro: bigint;
  readonly wei: bigint | null;
}

/**
 * The three dollar steps of the gateway's minimum. Rounding the VEX up keeps
 * every step at or above the minimum at the rate the card shows. No minimum
 * (or a minimum of 0): no steps, the card offers Max and Other only.
 */
export function amountSteps(minimumMicroUsd: bigint | null, rateX18: bigint | null): TopUpStep[] {
  if (minimumMicroUsd === null || minimumMicroUsd <= 0n) return [];
  return STEP_TIMES.map((times) => {
    const usdMicro = minimumMicroUsd * times;
    if (rateX18 === null) return { usdMicro, wei: null };
    const wei = microUsdToWeiCeil(usdMicro, rateX18);
    return { usdMicro, wei: ((wei + STEP_ROUND_WEI - 1n) / STEP_ROUND_WEI) * STEP_ROUND_WEI };
  });
}

/** Wei as the plain decimal text the amount field reads ("3682.7486"). */
export function plainVex(wei: bigint): string {
  return formatVexExact(wei).replaceAll(",", "");
}

/** "$5" for a whole-dollar step, "$7.50" otherwise. */
export function stepLabel(usdMicro: bigint): string {
  return formatMicroUsd(usdMicro).replace(/\.00$/, "");
}

/** The amount text a preset fills, or `null` when it has none (no rate, an empty wallet, Other). */
export function presetText(
  preset: AmountPreset,
  steps: readonly TopUpStep[],
  maxWei: bigint | null,
): string | null {
  if (preset === "other") return null;
  if (preset === "max") return maxWei === null || maxWei <= 0n ? null : plainVex(maxWei);
  const step = steps[STEP_PRESETS.indexOf(preset)];
  return step === undefined || step.wei === null ? null : plainVex(step.wei);
}

/** Which preset the typed text equals, so the row shows it chosen; `null` for any other text. */
export function presetOf(
  text: string,
  steps: readonly TopUpStep[],
  maxWei: bigint | null,
): Exclude<AmountPreset, "other"> | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  for (const preset of STEP_PRESETS) {
    if (presetText(preset, steps, maxWei) === trimmed) return preset;
  }
  return presetText("max", steps, maxWei) === trimmed ? "max" : null;
}

/**
 * Spendable now (Cloud's `spendableNow`, without an allowance: Desktop has
 * none): Available plus the deposit credit not final yet, both usable for AI.
 * The dollar value is the sum of the backend's estimates, else the same
 * figure at the account's rate, else `null` (the screen says so).
 */
export function spendableNow(
  account: Pick<VexCloudAccount, "balances">,
  rateX18: bigint | null,
): { readonly wei: bigint; readonly usdMicro: bigint | null } {
  const { available, provisional } = account.balances;
  const wei = BigInt(available.wei) + BigInt(provisional.wei);
  if (available.usdMicroEstimate !== null && provisional.usdMicroEstimate !== null) {
    return { wei, usdMicro: BigInt(available.usdMicroEstimate) + BigInt(provisional.usdMicroEstimate) };
  }
  return { wei, usdMicro: rateX18 === null ? null : weiToMicroUsdFloor(wei, rateX18) };
}

/** `14:32` UTC from an ISO time, or `null` for an unparseable one. */
export function utcHm(iso: string): string | null {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(11, 16);
}
