/**
 * H3 PARITY CAPTURES - every H3 shell harness state at the five window sizes
 * the revamp is checked at, for side-by-side review against the mockup
 * plates. Evidence for eyes, NOT a CI gate: it runs only with
 * VEX_H3_SHOTS=1 and VEX_H3_DIR set, like `qa-screenshots.spec.ts`.
 *
 * WHY THE HARNESS AND NOT THE ELECTRON APP. The built app stops at
 * SystemCheck without a running local runtime and an unlocked vault
 * (`smoke.spec.ts`), so none of these moments can be reached there on demand.
 * `vite.h3-shell.config.ts` serves the real shell over the real stylesheet
 * with only the preload bridge stood in for (`src/renderer/dev/h3-shell/`),
 * which is exactly what a layout capture needs.
 *
 * WHAT A CAPTURE IS. One state (`?state=<id>`) at one viewport, taken once the
 * harness stamps `data-vex-h3-ready` (its element on screen, its deliveries
 * landed, no query in flight) and the web fonts have settled. The browser is
 * pinned so two runs on two machines draw the same pixels: UTC (the harness
 * clock is 14:30 UTC on 3 November 2026), en-US, dark, reduced motion (the
 * product's own still frames, and no mid-animation frame), and Playwright's
 * `animations: "disabled"` for anything left running. Each capture also
 * proves the state is whole: no bridge read went unanswered and the page threw
 * nothing.
 *
 * THE CARD BOX. In the swap-waiting state the approval card's bounding box is
 * read at every size, with the Vex column as the state opens it and with it
 * hidden (`?vex=closed`), and written to `approval-card.json` beside the
 * images. H3's money rule is that showing or hiding Vex never moves a waiting
 * card; these numbers are where that starts being measured.
 *
 * THE WINDOW'S PLATFORM. The harness draws a macOS window unless asked
 * (`?os=`); VEX_H3_OS=win or linux takes the whole set on that platform's
 * chrome instead (the Windows caption overlay and its reserve), into the same
 * layout of files, so a second VEX_H3_DIR holds the second platform.
 *
 * OUTPUT, under VEX_H3_DIR:
 *   <width>x<height>/<state>.png                 every state
 *   <width>x<height>/swap-waiting--vex-closed.png the card with Vex hidden
 *   <width>x<height>/two-day-chat--model-menu.png the chat with the model menu open
 *   <width>x<height>/two-day-chat--account-menu.png the chat with the account menu open
 *   <width>x<height>/stage-<stage>.png           the lock screen with Unlock with
 *                                                Touch ID (TOUCH_STAGES), and
 *                                                stage-unlock-touch--cancelled.png
 *                                                after the silent Touch ID that
 *                                                started by itself answered
 *                                                cancelled, and
 *                                                the recovery code's stages
 *                                                (RECOVERY_STAGES)
 *   approval-card.json                           the card boxes
 *   pnl-picture.png, pnl-picture--amount.png     the PnL card's saved picture,
 *                                                without and with the amount
 *
 * Run: VEX_H3_SHOTS=1 VEX_H3_DIR=/abs/out pnpm --dir vex-app exec playwright test --project h3-parity
 */

import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { openHarness } from "./h3-harness-load.js";

const OUT_DIR = process.env.VEX_H3_DIR ?? "";

/** The window's platform for the whole set; the harness's own (mac) unless set. */
const OS = ["mac", "win", "linux"].find((os) => os === process.env.VEX_H3_OS) ?? null;

/**
 * The sizes the H3 contract is checked at: the proof plates and the window
 * floor, and the page column's widths from Phase B (1024, where her panel's
 * room first stands, and 2560, where a page's column reaches its 1440 cap).
 */
const SIZES = [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
  { width: 1000, height: 720 },
  { width: 1024, height: 768 },
  { width: 2560, height: 1440 },
] as const;

/** Every state but the bare shell, in the harness's own order (`states/index.ts`). */
const STATES = [
  "new-chat",
  // The member's picture in the account cell's disc (Settings > Profile,
  // Cloud's PLAN D47); on the rail, the disc alone.
  "account-picture",
  // The Personalize Vex dialog over it: the picture row first, with no
  // picture and with the member's.
  "personalize",
  "personalize-picture",
  "thinking",
  "thought",
  "swap-waiting",
  // Phase B's Needs-you band: the swap card waits in its own chat while the
  // welcome is on screen and her panel hidden.
  "needs-elsewhere",
  // The chats list's marks (section 1.4, owner request 2026-12-14): the open
  // chat and "Bridge to Arbitrum" working (three dots, held still under the
  // spec's reduced motion), "BTC 4h read" with a decision waiting (the
  // target), and "Lighter funding rates" with a reply nobody opened (its
  // title in ink).
  "chat-marks",
  "approval-kinds",
  // The question card in the composer's seat (an answer, not an approval).
  "ask-user",
  "filled",
  // A settled chat over two days: day lines, the bubble alone, an answer's
  // list and quote. Also taken with the model menu and the account menu open.
  "two-day-chat",
  // A mission chat with its contract drafted: the next-step bar
  // (H3-DESKTOP.md section 5.10).
  "mission-ready",
  "portfolio",
  // The pages H3 draws no plate for, in the page frame (H3-DESKTOP.md
  // section 4.9): captured so the owner's plates can be judged against them.
  "activity",
  // The Board's head: its visible title and lead over the page (owner,
  // 2026-12-10), here with no board to bind.
  "board",
  "markets",
  // The calm Watchlist (section 4.14): two tokens, one with an alert; none;
  // the follow form open; and one followed wallet.
  "watchlist",
  "watchlist-empty",
  "watchlist-form-open",
  "watchlist-wallets",
  // Market overview on its first read, and after a refresh that failed.
  "market-overview",
  "market-overview-refresh-failed",
  // The Heatmap tab over the scale's spread (-8 to +27%), and the token
  // modal open on its largest tile.
  "market-heatmap",
  "market-heatmap-detail",
  // The Movers tab's token modal, open on MOG (a sub-0.0001 price).
  "market-movers-detail",
  "how-vex-works",
  // Studio on a project (our approved Studio plates, H3-DESKTOP.md section
  // 4.9): one terminal, a split, and under 1024 the rail's files drawer.
  "studio-project",
  "studio-split",
  "studio-band-files",
  // Studio with a decision waiting in a chat and her panel hidden: the
  // Needs-you band across the top of its centre (owner, 2026-12-10).
  "studio-needs",
  // The Lighter desk (section 4.9), for review beside its approved plates
  // (`?plate=lighter-desk` and the rest).
  "lighter-desk",
  "lighter-desk-review",
  "lighter-desk-two-step",
  "lighter-zen",
  "lighter-zen-folded",
  "lighter-zen-ask",
  // A position's PnL card over the desk, opened from its row's key.
  "lighter-pnl-card",
  // The desk's calm rail (owner decision, 2026-12-13): the one-line Vex key,
  // "All clear · No mission running", a long chat whose last answer is a
  // table stacked as label over value, the two-row composer with the short
  // model name, its level and the lock; the same rail with a decision
  // waiting in NEEDS YOU; and read up the chat, the small jump to the latest
  // message in the band over the composer.
  "lighter-rail",
  "lighter-rail-needs",
  "lighter-rail-scrolled",
  // Settings > Records > Audit log (section 4.21): a week of rows, a new
  // install's empty log, and the Show filter open over the rows.
  "audit-log",
  "audit-log-empty",
  "audit-log-show",
  // Settings > Tools (MCP): Add a server first, a connected server below.
  "tools-mcp",
  // Settings > Vault's Unlock with Touch ID (section 4.22): off, the
  // password asked for, on, a dev build ("Available in the installed app"),
  // and switched off after the fingerprints changed.
  "vault-touch-off",
  "vault-touch-ask",
  "vault-touch-on",
  "vault-touch-dev",
  "vault-touch-changed",
  // Settings > Models (section 4.20): the Vex Inference side, the Own key
  // side, Add key, its provider menu open, Add key on Anthropic with Claude's
  // models loaded, and Fallback on.
  "models-vex",
  "models-keys",
  "models-add-key",
  "models-provider-select",
  "models-add-key-anthropic",
  "models-fallback",
  // Settings > Vault (section 4.23): the Password row, then its Change
  // password dialog empty, with a wrong current password, refused while an
  // approval waits, and Password changed.
  "vault-password",
  "password-change",
  "password-change-wrong",
  "password-change-refused",
  "password-change-done",
  // Settings > Vault (section 4.26): the Recovery code row not set up and set
  // up, Make a new code's dialog with the old code's warning, and the code
  // shown once with its last group to type back.
  "settings-recovery-row-off",
  "settings-recovery-row-on",
  "settings-recovery-dialog",
  "settings-recovery-dialog-code",
  // The composer's model picker (section 1.8): closed, open on Vex
  // Inference, a model's levels, own keys, and an OpenAI-compatible default;
  // then what a chat runs on: the source switch open, a chat on a key that
  // is not the default, and a chat whose saved key can no longer run; then a
  // default Anthropic key, and the source switch with an Anthropic key listed.
  "picker-closed",
  "picker-open",
  "picker-levels",
  "picker-keys",
  "picker-own-provider",
  "picker-unset",
  "picker-signed-out",
  "picker-welcome",
  "picker-chosen-key",
  "picker-stale-key",
  "picker-anthropic",
  "picker-claude-key",
  "picker-owner",
  "picker-owner-scrolled",
  "picker-owner-midscroll",
  // Settings > Preferences, calm (sections 4.22 and 4.25): every switch on,
  // "When Vex needs you" and "Count on the app icon" among them; the line
  // under When Vex needs you when the OS blocks Vex's notifications; every
  // More open; and every switch off with Ctrl/Cmd+Enter chosen.
  "preferences-notify",
  "preferences-notify-blocked",
  "preferences-more",
  "preferences-off",
  // Spending limits for Full access (section 4.27, owner decision
  // 2026-12-14): Settings > Spending at the defaults and paused, Confirm
  // it's you after raising Per trade (Touch ID listening silently in the
  // field's fingerprint cell; and Windows Hello's prompt, the sheet's
  // fallback), the first Full-access confirmation over the new-session
  // sheet, and a chat whose header reads PAUSED · RESUME.
  "settings-spending",
  "settings-spending-paused",
  "settings-spending-reauth",
  "settings-spending-reauth-sheet",
  "spending-full-access-confirm",
  "header-paused",
] as const;

/**
 * Harness states this spec does NOT capture, after the captured ones in the
 * harness's order. Settings and Memory render over reads the stand-in bridge
 * does not answer (the runtime, the preferences, the Superboard key, the
 * user's MCP servers, the wizard state; the memory register and inspector),
 * so a capture would fail the wholeness rule below, rightly. They stay in the
 * harness for a look in the browser until their fixtures exist.
 */
const HARNESS_ONLY = ["settings", "memory"] as const;

/**
 * The real lock screen (a harness stage, `?stage=`) with Unlock with Touch ID
 * (H3-DESKTOP.md section 4.13): plain, Touch ID ready after Lock Vex (the
 * silent unlock starting by itself), listening silently (the glyph's empty
 * cell), the system sheet's fallback waiting on the prompt, the password
 * first after a launch, after five tries, after the fingerprints changed,
 * and offered but off with the tip under Unlock.
 */
const TOUCH_STAGES = [
  "unlock-locked",
  "unlock-touch",
  "unlock-touch-listening",
  "unlock-touch-waiting",
  "unlock-touch-launch",
  "unlock-touch-paused",
  "unlock-touch-changed",
  "unlock-touch-tip",
] as const;

/**
 * The recovery code on the screens before the shell (section 4.26): setup's
 * Save your recovery code, and the lock screen's Use your recovery code, a
 * code main does not take, and Choose a new master password.
 */
const RECOVERY_STAGES = [
  "setup-recovery-code",
  "unlock-recovery-code",
  "unlock-recovery-wrong",
  "unlock-recovery-new-password",
] as const;

const CARD = '[data-vex-area="approvals-region"] [data-vex-area="approval-card"]';

/** The chat captured again with each rising menu open (what stands behind it steps back). */
const MENUS = [
  { name: "model-menu", trigger: '[data-vex-area="composer-model-chip"]', open: '[data-vex-area="composer-model-menu"]' },
  { name: "account-menu", trigger: '[data-vex-area="sidebar-profile"] button.vex-prof', open: '[role="menu"]' },
] as const;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** One of the contract sizes, or another a single capture is taken at. */
type Size = { readonly width: number; readonly height: number };

const sizeName = (size: Size): string => `${String(size.width)}x${String(size.height)}`;

function shotPath(size: Size, name: string): string {
  const dir = path.join(OUT_DIR, sizeName(size));
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${name}.png`);
}

/** Open one state and wait until the harness says it is on screen and whole. */
async function open(page: Page, size: Size, query: string): Promise<void> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize(size);
  await openHarness(page, `/?${query}${OS === null ? "" : `&os=${OS}`}`, 20_000);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)));
    });
  });
  expect(await page.evaluate(() => window.__vexH3Harness.unanswered())).toEqual([]);
  expect(errors).toEqual([]);
}

async function capture(page: Page, size: Size, name: string): Promise<void> {
  await page.screenshot({ path: shotPath(size, name), animations: "disabled", caret: "hide" });
}

async function cardBox(page: Page): Promise<Box> {
  const box = await page.locator(CARD).boundingBox();
  expect(box).not.toBeNull();
  return box as Box;
}

/**
 * The heatmap in a real browser: no tile's words leave the tile at this
 * size, a hovered tile is taken, and the keyboard opens the token modal
 * (Enter and Space, a native button's own activation) and Esc closes it with
 * focus back on the tile.
 */
async function heatmapChecks(page: Page, size: Size): Promise<void> {
  const spill = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-testid="overview-heat-tile"]')).flatMap((tile) => {
      const box = tile.getBoundingClientRect();
      const out = Array.from(tile.children).filter((child) => {
        const r = child.getBoundingClientRect();
        return r.right > box.right + 0.5 || r.bottom > box.bottom + 0.5 || r.left < box.left - 0.5;
      });
      return out.length > 0 || tile.scrollHeight > tile.clientHeight + 1 ? [tile.dataset.base ?? "?"] : [];
    }),
  );
  expect(spill).toEqual([]);
  const tile = page.locator('[data-testid="overview-heat-tile"][data-base="ETH"]');
  await tile.hover();
  await capture(page, size, "market-heatmap--hover");
  const ticker = page.locator('dialog[open] [data-testid="token-detail-ticker"]');
  for (const key of ["Enter", " "]) {
    await tile.focus();
    await page.keyboard.press(key);
    await expect(ticker).toHaveText("ETH");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(tile).toBeFocused();
  }
}

/**
 * The Movers tab's rows: every row one height, no line wrapping or spilling
 * its cell, the two lists' columns the same widths, and a row that opens the
 * token modal on Enter and on Space and takes focus back. Captured again with
 * Vex folded, where the page is wide enough for the two columns.
 */
async function moversChecks(page: Page, size: Size, state: string): Promise<void> {
  const rows = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-testid="overview-mover"]')).map((row) => ({
      base: row.dataset.base ?? "?",
      height: Math.round(row.getBoundingClientRect().height),
      spills: Array.from(row.querySelectorAll<HTMLElement>(".vex-mv__tk, .vex-mv__sub, .vex-mv__pct, .vex-mv__price, .vex-mv__vol"))
        .filter((cell) => cell.scrollHeight > cell.clientHeight + 1)
        .map((cell) => cell.className),
      cells: Array.from(row.children).map((cell) => Math.round(cell.getBoundingClientRect().width)),
    })),
  );
  expect(rows.length).toBeGreaterThan(0);
  // One height for every row (52, times the wide zoom from 1920 up).
  expect(new Set(rows.map((r) => r.height)).size).toBe(1);
  expect(rows.filter((r) => r.spills.length > 0)).toEqual([]);
  expect(new Set(rows.map((r) => r.cells.join(","))).size).toBe(1);
  const mog = page.locator('[data-testid="overview-mover"][data-base="MOG"]');
  const ticker = page.locator('dialog[open] [data-testid="token-detail-ticker"]');
  for (const key of ["Enter", " "]) {
    await mog.focus();
    await page.keyboard.press(key);
    await expect(ticker).toHaveText("MOG");
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog[open]")).toHaveCount(0);
    await expect(mog).toBeFocused();
  }
  await open(page, size, `state=${state}&vex=closed`);
  await capture(page, size, `${state}--vex-closed`);
}

/**
 * The chats list's marks in a real browser (section 1.4): each row's name
 * says its mark where the time was, the working dots stand still under the
 * spec's reduced motion (no running animation), and no mark changes a row's
 * height. Under 1280 the chats are the rail and draw no row.
 */
async function chatMarksChecks(page: Page): Promise<void> {
  if ((await page.locator('[data-vex-area="sessions-sidebar"][data-rail]').count()) > 0) return;
  const list = page.locator('[data-vex-area="sessions-sidebar"]');
  await expect(list.getByRole("button", { name: "Swap USDC to ETH on Base Working" })).toBeVisible();
  await expect(list.getByRole("button", { name: "Bridge to Arbitrum Working" })).toBeVisible();
  await expect(list.getByRole("button", { name: "BTC 4h read Needs you" })).toBeVisible();
  await expect(list.getByRole("button", { name: /^Lighter funding rates \S+, new reply$/ })).toBeVisible();
  const marks = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-vex-ls-item="row"]')).map((row) => ({
      mark: row.dataset.chatMark ?? "idle",
      height: Math.round(row.getBoundingClientRect().height),
      running: row.getAnimations({ subtree: true }).filter((animation) => animation.playState === "running").length,
    })),
  );
  expect(new Set(marks.map((row) => row.height)).size).toBe(1);
  expect(marks.filter((row) => row.running > 0)).toEqual([]);
}

test.skip(
  process.env.VEX_H3_SHOTS !== "1" || OUT_DIR === "",
  "H3 parity captures run only with VEX_H3_SHOTS=1 and VEX_H3_DIR set",
);

test.use({
  timezoneId: "UTC",
  locale: "en-US",
  colorScheme: "dark",
  contextOptions: { reducedMotion: "reduce" },
});

const cardBoxes: Record<string, { readonly vexAsOpened: Box; readonly vexClosed: Box }> = {};

test.describe.configure({ mode: "serial" });

test.describe("H3 parity captures", () => {
  test("the harness lists exactly the states this spec captures", async ({ page }) => {
    await page.goto("/?state=__index");
    const states = await page.evaluate(() => window.__vexH3Harness.states);
    expect(states.filter((id) => id !== "shell")).toEqual([...STATES, ...HARNESS_ONLY]);
  });

  for (const size of SIZES) {
    for (const state of STATES) {
      test(`${state} at ${sizeName(size)}`, async ({ page }) => {
        await open(page, size, `state=${state}`);
        await capture(page, size, state);
        if (state === "two-day-chat") {
          for (const menu of MENUS) {
            await open(page, size, `state=${state}`);
            const trigger = page.locator(menu.trigger).first();
            // A menu whose key the frame folds away at this size is not taken.
            if (!(await trigger.isVisible())) continue;
            await trigger.click();
            const list = page.locator(menu.open).first();
            await list.waitFor({ state: "visible" });
            // A portal list is measured hidden, then placed; its rows inherit
            // the hidden and come back on reduced motion's 0.01ms transition,
            // so the capture waits for a row itself to show.
            await list.locator("button").first().waitFor({ state: "visible" });
            await capture(page, size, `${state}--${menu.name}`);
          }
          return;
        }
        if (state === "market-heatmap") {
          await heatmapChecks(page, size);
          return;
        }
        if (state === "market-overview") {
          await moversChecks(page, size, state);
          return;
        }
        if (state === "chat-marks") {
          await chatMarksChecks(page);
          return;
        }
        if (state !== "swap-waiting") return;
        const vexAsOpened = await cardBox(page);
        await open(page, size, `state=${state}&vex=closed`);
        await capture(page, size, `${state}--vex-closed`);
        cardBoxes[sizeName(size)] = { vexAsOpened, vexClosed: await cardBox(page) };
      });
    }
  }

  for (const size of SIZES) {
    for (const stage of TOUCH_STAGES) {
      test(`stage ${stage} at ${sizeName(size)}`, async ({ page }) => {
        // Touch ID ready starts listening by itself, silently, once the
        // window has focus. Taken first as an unfocused window shows it (the
        // line, the key, nothing asked yet), then focused: the silent unlock
        // starts (never the sheet), the stage answers "cancelled", and the
        // cancelled line stands under the line.
        if (stage === "unlock-touch") {
          await page.addInitScript(() => {
            document.hasFocus = () => false;
          });
        }
        await open(page, size, `stage=${stage}`);
        await capture(page, size, `stage-${stage}`);
        if (stage !== "unlock-touch") return;
        expect(await page.evaluate(() => window.__vexH3Harness.calls())).not.toContain("biometricUnlock.unlockEmbedded");
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.locator('[data-vex-unlock-touch-note="cancelled"]').waitFor({ state: "visible" });
        const calls = await page.evaluate(() => window.__vexH3Harness.calls());
        expect(calls).toContain("biometricUnlock.unlockEmbedded");
        expect(calls).not.toContain("biometricUnlock.unlock");
        await capture(page, size, `stage-${stage}--cancelled`);
        // Silent means no Waiting line, ever.
        expect(await page.locator('[data-vex-screen="unlock"]').textContent()).not.toContain("Waiting");
      });
    }
  }

  for (const size of SIZES) {
    for (const stage of RECOVERY_STAGES) {
      test(`stage ${stage} at ${sizeName(size)}`, async ({ page }) => {
        await open(page, size, `stage=${stage}`);
        await capture(page, size, `stage-${stage}`);
      });
    }
  }

  test("the PnL card's saved picture, without and with the amount", async ({ page }) => {
    await open(page, SIZES[0], "state=lighter-pnl-card");
    const dialog = page.locator('[data-vex-area="pnl-card"]');
    for (const [name, includeAmount] of [["pnl-picture", false], ["pnl-picture--amount", true]] as const) {
      await dialog.getByRole("checkbox", { name: "Include the amount" }).setChecked(includeAmount);
      await page.evaluate(() => { delete window.__vexH3Picture; });
      await dialog.getByRole("button", { name: "Save picture" }).click();
      await expect(dialog.getByRole("status")).toHaveText("Picture saved.");
      const bytes = await page.evaluate(() => Array.from(window.__vexH3Picture ?? []));
      expect(bytes.length).toBeGreaterThan(0);
      fs.mkdirSync(OUT_DIR, { recursive: true });
      fs.writeFileSync(path.join(OUT_DIR, `${name}.png`), Buffer.from(bytes));
    }
  });

  // The chats column's search mode, entered from the Missions row (section
  // 1.4): the Menu key heads it, the tabs under it, the hint at the list's
  // foot. Taken at the sizes where the column stands open.
  test("the Missions mode with its Menu key", async ({ page }) => {
    for (const size of SIZES.filter((s) => s.width >= 1280)) {
      await open(page, size, "state=mission-ready");
      await page.locator('nav[aria-label="Main"] [data-vex-nav-row="missions"]').click();
      await expect(page.getByRole("button", { name: "Back to menu" })).toBeVisible();
      await capture(page, size, "missions-mode");
    }
  });

  // The rail beside the macOS traffic lights (section 4.7): forced under 1280
  // and folded by the user from 1280 up, at page zoom 1 and zoomed out once
  // (Cmd -, 0.833), the stand-in lights where that zoom puts them. The head
  // cell over the rail is the rail's 76 at zoom 1 and widens past the lights
  // zoomed out (`h3-window-chrome.spec.ts` measures it; these are to look at).
  test("the rail beside the traffic lights, at zoom 1 and zoomed out", async ({ page }) => {
    for (const size of [{ width: 1204, height: 800 }, { width: 1440, height: 900 }] as const) {
      for (const [suffix, zoom] of [["", "1"], ["--zoom-0.83", "0.8333"]] as const) {
        await open(page, size, `state=new-chat&zoom=${zoom}`);
        if (size.width >= 1280) await page.getByRole("button", { name: /Collapse/ }).first().click();
        await expect(page.locator('[data-vex-area="sessions-sidebar"][data-rail]')).toHaveCount(1);
        await capture(page, size, `rail-folded${suffix}`);
      }
    }
  });

  test.afterAll(() => {
    if (Object.keys(cardBoxes).length === 0) return;
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(
      path.join(OUT_DIR, "approval-card.json"),
      `${JSON.stringify(
        {
          state: "swap-waiting",
          selector: CARD,
          os: OS ?? "mac",
          note: "CSS px from the viewport's top-left. vexAsOpened is the state's own Vex column choice; vexClosed is ?vex=closed.",
          boxes: cardBoxes,
        },
        null,
        2,
      )}\n`,
    );
  });
});
