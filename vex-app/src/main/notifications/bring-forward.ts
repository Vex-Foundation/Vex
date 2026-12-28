/**
 * Bring Vex forward after a click on one of its system notifications, then
 * tell the window where to go.
 *
 * The window there is restored when minimized, shown and focused. With none
 * (macOS keeps running with every window closed) a new one is opened from
 * the registered factory; it loads before React subscribes, so the route is
 * sent once at once and once more after `REOPEN_ROUTE_DELAY_MS`. Price alerts,
 * followed wallets and Vex needs you all open this way.
 */

/** The part of a `BrowserWindow` the click needs; a real window satisfies it. */
export interface ForwardWindow {
  isMinimized(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
  isDestroyed(): boolean;
  readonly webContents: { send(channel: string, ...args: unknown[]): void };
}

export interface BringForwardDeps {
  readonly getWindow: () => ForwardWindow | null;
  /** `null` when no window factory is registered yet (before the first window). */
  readonly createWindow: () => Promise<ForwardWindow | null>;
}

/** A recreated window loads before React subscribes; the route is sent again after this. */
export const REOPEN_ROUTE_DELAY_MS = 1_000;

/** Restores, shows and focuses the window. False when there is none. */
export function showVex(window: Omit<ForwardWindow, "webContents" | "isDestroyed"> | null): boolean {
  if (window === null) return false;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
  return true;
}

export async function bringVexForward(
  deps: BringForwardDeps,
  channel: string,
  ...payload: readonly unknown[]
): Promise<void> {
  const existing = deps.getWindow();
  if (existing !== null) {
    showVex(existing);
    existing.webContents.send(channel, ...payload);
    return;
  }
  const created = await deps.createWindow();
  if (created === null) return;
  created.webContents.send(channel, ...payload);
  setTimeout(() => {
    if (!created.isDestroyed()) created.webContents.send(channel, ...payload);
  }, REOPEN_ROUTE_DELAY_MS);
}
