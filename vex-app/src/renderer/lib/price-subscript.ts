/**
 * A price as a row can show it, and the full value behind it.
 *
 * Under 0.0001 a price is a run of zeros the eye has to count
 * ("$0.00000004428"), so the run becomes its count as a subscript after the
 * first zero, keeping four significant digits: "$0.0₇4428". From 0.0001 up
 * the shared token price formatter answers as before. `full` is the value
 * written out, for the title and the modal, never rounded to four digits.
 */

import { formatTokenPriceUsd } from "./format.js";

/** Below this, the zeros become a subscript count. */
export const SUBSCRIPT_BELOW = 0.0001;

const SUBSCRIPT_DIGITS = ["₀", "₁", "₂", "₃", "₄", "₅", "₆", "₇", "₈", "₉"] as const;

function subscript(n: number): string {
  return String(n)
    .split("")
    .map((digit) => SUBSCRIPT_DIGITS[Number(digit)] ?? digit)
    .join("");
}

export interface PriceParts {
  /** What a row shows: "$96412.50", "$0.0₇4428". */
  readonly text: string;
  /** The value written out: "$96,412.5", "$0.00000004428". */
  readonly full: string;
  /** True when `text` stands for its zeros with a subscript count. */
  readonly subscript: boolean;
}

export interface PriceUnit {
  /** Before the figure: "$" for USD; none for a quote asset named after it. */
  readonly prefix?: string;
  /** After the figure: " USDC". */
  readonly suffix?: string;
}

const USD: PriceUnit = { prefix: "$" };

/** Every digit the value has, up to 15 significant, with group commas. */
function fullDigits(abs: number): string {
  return abs.toLocaleString("en-US", { maximumSignificantDigits: 15, useGrouping: true });
}

export function priceParts(value: number | null | undefined, unit: PriceUnit = USD): PriceParts {
  const prefix = unit.prefix ?? "";
  const suffix = unit.suffix ?? "";
  if (value === null || value === undefined || !Number.isFinite(value)) return { text: "-", full: "-", subscript: false };
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  const full = `${sign}${prefix}${fullDigits(abs)}${suffix}`;
  if (abs === 0 || abs >= SUBSCRIPT_BELOW) {
    // The shared formatter writes "$" itself; reuse its digits only.
    const shared = formatTokenPriceUsd(abs).replace(/^\$/, "");
    return { text: `${sign}${prefix}${shared}${suffix}`, full, subscript: false };
  }
  // 4.428e-8: four significant digits, and the exponent after rounding.
  const [mantissa = "0", exponentText = "0"] = abs.toExponential(3).split("e");
  const exponent = Number(exponentText);
  if (exponent >= -4) {
    // Rounded up to 0.0001 itself: no run of zeros left to count.
    const shared = formatTokenPriceUsd(Number(`${mantissa}e${exponentText}`)).replace(/^\$/, "");
    return { text: `${sign}${prefix}${shared}${suffix}`, full, subscript: false };
  }
  const zeros = -exponent - 1;
  const digits = mantissa.replace(".", "").replace(/0+$/, "") || "0";
  return { text: `${sign}${prefix}0.0${subscript(zeros)}${digits}${suffix}`, full, subscript: true };
}
