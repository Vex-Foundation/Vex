/**
 * Playwright config for Vex desktop smoke tests (PR4).
 *
 * Drives the *built* Electron app via `_electron.launch({ args: [<built main>] })`.
 * NOT a browser test — we never use a chromium binary directly; only
 * Playwright's system-library deps are needed in CI (`pnpm exec
 * playwright install-deps chromium`).
 *
 * On Linux CI the runner needs an X server; wrap the run with
 * `xvfb-run -a pnpm run test:e2e`.
 *
 * Workers are pinned to 1 because:
 *   - xvfb + Electron + WSL2 + parallel display servers = flake;
 *   - main-process global state (cancelRegistry, single-instance lock,
 *     etc.) is per-process and would collide across parallel launches.
 */

import { defineConfig } from "@playwright/test";

const isCI = process.env.CI === "true";

/**
 * The H3 shell harness server. It serves two specs: the H3 parity captures
 * (`e2e/h3-parity.spec.ts`, opt-in evidence that skips itself unless
 * VEX_H3_SHOTS=1) and the card proof (`e2e/h3-card-proof.spec.ts`, plan row
 * S4-16), which is a CI gate: a waiting money card must never move while
 * Kimm's section opens or closes. So the server starts on every run, like
 * the board layout harness, and Playwright reuses an already-running one
 * locally.
 *
 * VEX_H3_PORT moves it off 5274 for a local run beside another checkout's
 * harness (each worktree serves its own tree, and a reused server on the
 * default port could be someone else's); CI keeps the default.
 */
const H3_PORT = Number(process.env.VEX_H3_PORT ?? "5274");
const H3_URL = `http://127.0.0.1:${String(H3_PORT)}/`;
const h3ShellServer = [
  {
    command: `pnpm exec vite --config vite.h3-shell.config.ts --port ${String(H3_PORT)} --strictPort`,
    url: H3_URL,
    reuseExistingServer: !isCI,
    timeout: 120_000,
    stdout: "ignore" as const,
    stderr: "pipe" as const,
  },
];

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  expect: {
    timeout: 15_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: isCI ? 1 : 0,
  reporter: isCI
    ? [["list"], ["html", { open: "never" }], ["github"]]
    : [["list"], ["html", { open: "never" }]],
  outputDir: "./test-results",
  use: {
    trace: isCI ? "retain-on-failure" : "off",
    screenshot: "only-on-failure",
    video: "off",
  },
  // The board layout harness is a Vite dev server, not the Electron app, and
  // only the `board-layout` project uses it. Playwright starts it on demand
  // and reuses an already-running one locally. The H3 shell harness joins it
  // only for an H3 capture run (above).
  webServer: [
    {
      command: "pnpm exec vite --config vite.board-layout.config.ts",
      url: "http://127.0.0.1:5273/",
      reuseExistingServer: !isCI,
      timeout: 120_000,
      stdout: "ignore",
      stderr: "pipe",
    },
    ...h3ShellServer,
  ],
  projects: [
    {
      name: "electron-smoke",
      testMatch: /.*\.spec\.ts$/,
      testIgnore: /(board-layout|h3-parity|h3-card-proof|h3-window-chrome)\.spec\.ts$/,
    },
    /**
     * BOARD GEOMETRY, in a real engine at real widths.
     *
     * Chromium rather than Electron because the board modal is unreachable
     * from the Electron fixture (see `e2e/smoke.spec.ts`: everything past
     * SystemCheck needs a running local runtime and an unlocked vault), and
     * because geometry is decided entirely by the renderer's own container
     * queries over the real production stylesheet - which is exactly what
     * `vite.board-layout.config.ts` serves.
     */
    {
      name: "board-layout",
      testMatch: /board-layout\.spec\.ts$/,
      use: {
        browserName: "chromium",
        baseURL: "http://127.0.0.1:5273/",
      },
    },
    /**
     * H3 PARITY CAPTURES, the real shell in fixed states at five window sizes.
     *
     * Chromium for the same reason as the board project: the states are
     * unreachable from the Electron fixture, and what they show is decided by
     * the renderer's own components over the production stylesheet, which
     * `vite.h3-shell.config.ts` serves with only the preload bridge stood in
     * for. Opt-in: the spec skips itself unless VEX_H3_SHOTS=1.
     */
    {
      name: "h3-parity",
      testMatch: /h3-parity\.spec\.ts$/,
      timeout: 60_000,
      use: {
        browserName: "chromium",
        baseURL: H3_URL,
      },
    },
    /**
     * THE CARD PROOF (docs/design/H3-DESKTOP.md section 3.6): the swap card's
     * box with Kimm's section open, closed and on every frame of both wipes,
     * at five widths, and its pixels open against closed. On the same harness
     * and for the same reason as the parity captures, but with motion on and
     * on every run: a card that moves fails the build.
     */
    /**
     * THE TRAFFIC LIGHTS' ZONE (docs/design/H3-DESKTOP.md section 4.7): on a
     * mac window the head row's leftmost cell clears the lights and nothing
     * is drawn under them, at every width, open, folded and forced to the
     * rail, at page zoom 1 and zoomed out and in. A CI gate like the card
     * proof, on the same harness.
     */
    {
      name: "h3-window-chrome",
      testMatch: /h3-window-chrome\.spec\.ts$/,
      timeout: 120_000,
      use: {
        browserName: "chromium",
        baseURL: H3_URL,
      },
    },
    {
      name: "h3-card-proof",
      testMatch: /h3-card-proof\.spec\.ts$/,
      timeout: 120_000,
      use: {
        browserName: "chromium",
        baseURL: H3_URL,
      },
    },
  ],
});
