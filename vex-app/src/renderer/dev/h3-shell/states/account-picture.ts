/**
 * STATE: ACCOUNT PICTURE - the new-chat moment for a member who has set a
 * picture in Settings > Profile (VEX Cloud's PLAN D47): the account cell's
 * disc holds the picture, clipped to its circle, in place of the glyph.
 * Under 1024 the rail's disc alone shows it.
 */

import { mergeAnswers, ok } from "../bridge.js";
import { PROFILE_PICTURE_DATA_URL } from "../fixtures/profile-picture.js";
import { newChat } from "./new-chat.js";
import type { HarnessState } from "./types.js";

export const accountPicture: HarnessState = {
  ...newChat,
  id: "account-picture",
  title: "New chat, with the member's picture in the account cell",
  answers: () =>
    mergeAnswers(newChat.answers(), {
      settings: { getProfilePicture: () => ok({ dataUrl: PROFILE_PICTURE_DATA_URL }) },
    }),
  ready: `${newChat.ready}:has([data-vex-account-disc][data-picture])`,
};
