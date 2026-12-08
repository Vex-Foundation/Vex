/**
 * PROFILE-1: the name Vex calls the user and their time zone, set in Settings'
 * Profile section, survive a relaunch on a real database.
 *
 * One test, two boots, one throwaway Postgres (`vex-app-with-database.ts`):
 *
 *   - first boot: open Settings, Profile; save a name; search for a zone and
 *     choose it. Each row's own status line confirms the save.
 *   - the database: the soul row holds exactly those two values, read back over
 *     a second connection, so the assertion is about storage, not about a
 *     cache the renderer kept.
 *   - second boot (`relaunchApp`, the same profile and the same database):
 *     Settings shows the name and the zone, the sidebar's account key carries
 *     the name, and the Personalize dialog opens with the same name.
 *
 * The zone chosen is Africa/Lagos, and the device-zone note is asserted only
 * when the machine running the walk is somewhere else.
 *
 * The shell is reached through the diagnostic setup tour, the same door the
 * Studio specs use (`fixtures/studio-shell.ts`): a build without
 * `VITE_VEX_SETUP_TOUR=1` skips, and `VEX_E2E_REQUIRE_TOUR=1` turns that skip
 * into a failure.
 */

import type { Page, TestInfo } from "@playwright/test";

import { test, expect, type VexDatabaseFixture } from "./fixtures/vex-app-with-database.js";
import { APP_DIR, relaunchApp } from "./fixtures/electron-app.js";
import { tourIsPresent, tourTo, TOUR_SKIP_REASON } from "./fixtures/studio-shell.js";
import { withStackDatabase } from "./fixtures/approvals-seed.js";

const NAME = "Ada";
const ZONE = "Africa/Lagos";

/** Reach the app shell through the tour. Returns false when the build has no tour. */
async function enterShell(page: Page): Promise<boolean> {
  await page.waitForLoadState("domcontentloaded");
  await page.setViewportSize({ width: 1440, height: 900 });
  // The cold open routes asynchronously; a tour jump made before it settles
  // is undone (see `enterStudio`).
  await expect(page.locator('[data-vex-screen="systemCheck"]')).toBeVisible({ timeout: 120_000 });
  if (!(await tourIsPresent(page))) return false;
  await tourTo(page, "appShell");
  return true;
}

/** The sidebar's account key: "{name}, account and settings" once a name is set. */
function accountKey(page: Page) {
  return page.getByRole("button", { name: /account and settings$/i }).first();
}

async function openProfileSettings(page: Page): Promise<void> {
  await accountKey(page).click();
  await page.getByRole("menuitem", { name: /^Settings/ }).click();
  await page.locator('[data-vex-settings-row="profile"]').click();
  await expect(page.locator("[data-vex-settings-profile]")).toBeVisible();
}

test("PROFILE-1: the name and zone set in Settings survive a relaunch", async ({
  vexDb,
}: {
  vexDb: VexDatabaseFixture;
}, testInfo: TestInfo) => {
  // Two boots and two shutdowns; the fixture's database work is budgeted apart.
  test.setTimeout(600_000);
  const reached = await enterShell(vexDb.shell);
  test.skip(!reached, TOUR_SKIP_REASON);

  // First boot: save the name, then choose the zone.
  const first = vexDb.shell;
  await openProfileSettings(first);
  const nameRow = first.locator("[data-vex-settings-profile-name]");
  const nameInput = nameRow.getByLabel("Name");
  await expect(nameInput).toBeEnabled();
  await nameInput.fill(NAME);
  await nameRow.getByRole("button", { name: "Save" }).click();
  await expect(nameRow.getByRole("status")).toHaveText(`Saved. Vex will call you ${NAME}.`);

  const zoneRow = first.locator("[data-vex-settings-profile-zone]");
  await zoneRow.getByRole("combobox").fill("Lagos");
  await zoneRow.getByRole("option", { name: ZONE }).getByRole("button").click();
  await expect(zoneRow.getByRole("status")).toHaveText(`Saved. Vex states times in ${ZONE}.`);

  // The database holds exactly what was saved.
  const stored = await withStackDatabase(vexDb.stack, async (client) => {
    const result = await client.query<{ user_display_name: string | null; user_timezone: string | null }>(
      "SELECT user_display_name, user_timezone FROM soul",
    );
    return result.rows;
  });
  expect(stored).toEqual([{ user_display_name: NAME, user_timezone: ZONE }]);

  // Second boot: the same profile directory and the same database.
  const relaunched = await relaunchApp(vexDb.app, vexDb.stack.configDir, testInfo, {
    args: [APP_DIR],
    env: vexDb.stack.env,
  });
  try {
    const page = relaunched.shell;
    expect(await enterShell(page)).toBe(true);

    // The sidebar names the user before anything else is opened.
    await expect(accountKey(page)).toHaveAccessibleName(`${NAME}, account and settings`);

    await openProfileSettings(page);
    await expect(page.locator("[data-vex-settings-profile-name]").getByLabel("Name")).toHaveValue(NAME);
    const zone = page.locator("[data-vex-settings-profile-zone]");
    await expect(zone.locator("[data-vex-profile-zone-current]")).toHaveText(
      `${ZONE}. Vex states local times in this zone.`,
    );
    const deviceZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (deviceZone !== ZONE) {
      await expect(zone.locator("[data-vex-profile-zone-device]")).toContainText("(device zone)");
    }

    // The Personalize dialog reads the same stored name.
    await accountKey(page).click();
    await page.getByRole("menuitem", { name: /^Personalize/ }).click();
    const dialog = page.getByRole("dialog", { name: "Personalize Vex" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#vex-setup-name")).toHaveValue(NAME);
  } finally {
    await relaunched.app.close();
  }
});
