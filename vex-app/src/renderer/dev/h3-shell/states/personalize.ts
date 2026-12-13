/**
 * STATES: PERSONALIZE - the "Personalize Vex" dialog over the new-chat moment
 * (docs/design/H3-DESKTOP.md section 4.18), opened as a person opens it: the
 * account cell, then the menu's Personalize row.
 *
 *   - `personalize`          no picture set: the glyph, Upload picture, no Remove;
 *   - `personalize-picture`  the member's picture stored: it fills the circle,
 *                            with Change picture and Remove picture.
 *
 * The picture row is the dialog's first row, above the name.
 */

import { accountPicture } from "./account-picture.js";
import { newChat } from "./new-chat.js";
import type { HarnessState } from "./types.js";

const ROW = "[data-vex-setup-picture]";

function settle(): Promise<void> {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

async function waitFor(find: () => HTMLElement | null, what: string): Promise<HTMLElement> {
  for (let i = 0; i < 200; i += 1) {
    const found = find();
    if (found !== null) return found;
    await settle();
  }
  throw new Error(`personalize state: ${what} never appeared`);
}

/** The account cell, then Personalize; settles once the dialog's picture row is up. */
async function openPersonalize(): Promise<void> {
  (await waitFor(() => document.querySelector<HTMLElement>('[data-vex-area="sidebar-profile"] button.vex-prof'), "the account cell")).click();
  const row = await waitFor(
    () =>
      Array.from(document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')).find((item) =>
        item.textContent?.startsWith("Personalize"),
      ) ?? null,
    "the Personalize row",
  );
  row.click();
  await waitFor(() => document.querySelector<HTMLElement>(ROW), "the dialog's picture row");
  await settle();
}

export const personalize: HarnessState = {
  ...newChat,
  id: "personalize",
  title: "Personalize Vex: the dialog, no picture set",
  ready: `${ROW} [data-vex-account-disc]:not([data-picture])`,
  afterMount: openPersonalize,
};

export const personalizePicture: HarnessState = {
  ...accountPicture,
  id: "personalize-picture",
  title: "Personalize Vex: the dialog, with the member's picture",
  ready: `${ROW} [data-vex-account-disc][data-picture]`,
  afterMount: openPersonalize,
};
