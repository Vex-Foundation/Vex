/**
 * The plain sentences the agent reads when a spending limit sends an action
 * to an approval card. They name dollars and the person's own limits, never an
 * internal code.
 */

/** "$240", "$240.50", "$1,200". */
export function formatUsd(usd: number): string {
  const cents = Math.round(usd * 100);
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  })}`;
}

export function perTradeSentence(usd: number, limitUsd: number): string {
  return `This is ${formatUsd(usd)}, over your ${formatUsd(limitUsd)} per-trade limit, so it is waiting for your approval.`;
}

export function dailySentence(usd: number, dailyUsd: number, remainingUsd: number): string {
  return `This is ${formatUsd(usd)}, over what is left of your ${formatUsd(dailyUsd)} daily limit `
    + `(${formatUsd(remainingUsd)}), so it is waiting for your approval.`;
}

export function pausedSentence(): string {
  return "Pause all is on, so this waits for your approval.";
}

export function unpricedSentence(): string {
  return "Vex could not price this action before running it, so it waits for your approval.";
}

export function unreadableSentence(): string {
  return "Vex could not read your spending limits, so this waits for your approval.";
}

/**
 * The token launch has no card path: over a limit, paused or unpriced, it is
 * refused, and the person is pointed at the launch form.
 */
export function launchRefusedSentence(reasonSentence: string): string {
  const reason = reasonSentence
    .replace(/,? so (it is waiting|this waits|it waits) for your approval\.$/, ".")
    .trim();
  return `${reason} A token launch cannot wait for approval here, so Vex did not launch it. `
    + "You can launch it yourself from the launch form, where you confirm it directly.";
}
