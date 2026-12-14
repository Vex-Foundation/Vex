/**
 * CHOOSING FULL ACCESS, as a person does, through the spending limits' first
 * confirmation (docs/design/H3-DESKTOP.md section 4.27).
 *
 * Until the limits were confirmed once (`confirmedAt` is null, as on every
 * fresh e2e database), picking Full access in the new-session sheet, the
 * project creator or a project's settings opens "Spending limits for Full
 * access" first, and Full access is chosen only once "Use these limits" is
 * pressed. After that, Full access goes straight through. So a walk cannot
 * know which of the two it meets, and this helper handles both: it clicks
 * the card, presses "Use these limits" if the confirmation stands, and then
 * proves Full access is the chosen permission.
 *
 * It confirms the limits as shown, which widens nothing, so main asks for no
 * re-auth. A walk about the confirmation itself drives it directly.
 */

import { expect, type Locator, type Page } from "@playwright/test";

/** The confirmation while it stands (the dialog is always mounted, closed). */
export function spendLimitsConfirmation(page: Page): Locator {
  return page.locator("dialog[data-vex-spend-full-access][open]");
}

/**
 * Click the Full access card inside `scope` (the sheet or dialog holding
 * the permission choice) and accept the spending limits if asked.
 */
export async function chooseFullAccess(page: Page, scope: Locator): Promise<void> {
  const full = scope.getByRole("radio", { name: /^Full access/ });
  await scope.getByText("Full access", { exact: true }).click();
  const confirmation = spendLimitsConfirmation(page);
  // Either the confirmation stands or Full access is already chosen.
  await expect
    .poll(async () => (await confirmation.isVisible()) || (await full.isChecked()), {
      message: "choosing Full access neither chose it nor asked for the spending limits",
    })
    .toBe(true);
  if (await confirmation.isVisible()) {
    // Held while the limits are being read; enabled once they are.
    const use = confirmation.locator("[data-vex-spend-full-access-use]");
    await expect(use).toBeEnabled();
    await use.click();
    await expect(confirmation).toHaveCount(0);
  }
  await expect(full).toBeChecked();
}
