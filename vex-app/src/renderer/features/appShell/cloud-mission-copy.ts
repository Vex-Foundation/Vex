/** The words of "Continue in VEX Cloud" for a mission. Refusals come from main and are shown as given. */

import type { CloudMissionState } from "@shared/schemas/cloud-mission.js";

export const CONTINUED_IN_CLOUD_NOTICE =
  "This mission was sent to VEX Cloud. Take it back first with Continue in VEX Cloud at the top of this chat.";

export const MISSION = {
  name: "Continue in VEX Cloud",
  lead: "Vex sends this mission to VEX Cloud and opens it in your browser. It goes on only after you check it and press Start there.",
  loading: "Loading this mission...",
  unavailable: "This mission could not be loaded. Try again.",
  retry: "Try again",
  settings: "Open Settings",
  cancel: "Cancel",
  stopAndGo: "Stop and continue",
  going: "Sending...",
  stopping: "Stopping and sending...",
  stops: "This stops the mission here first. Open trades, orders and stops stay as they are, and Vex no longer watches them.",
  stopped: "This mission is stopped here. Open trades, orders and stops stay as they are, and Vex does not watch them.",
  unclear: "Vex could not tell if the mission was sent. Check below before you go on.",
  goesOn: "Can go on in VEX Cloud",
  cannotGoOn: "Cannot go on there",
  staysBehind: "Stays behind",
  nothingSeen: "Vex knows of nothing that is still open.",
  mayMiss: "Vex may not know everything that is open. Check your wallets and exchanges too.",
  needs: "What it needs there",
  needsList: [
    "Your own AI key, saved in VEX Cloud.",
    "Full access turned on there.",
    "Money in your VEX Cloud wallet or exchange account. Nothing is moved from here.",
  ],
  noteLabel: "How far it came",
  noteHint: "You see this note in VEX Cloud. Change it or empty it if you like.",
  noteTooLong: "The note is too long.",
  facts: [
    "The mission's name, goal, rules for success, end time, this note and the list of what stays behind are sent. VEX Cloud stores them as readable text, and VEX can read them.",
    "Until you take it back, this mission does not run here.",
  ],
} as const;

export const HANDED: Readonly<Record<CloudMissionState, { readonly title: string; readonly line: string }>> = {
  sending: {
    title: "Not sure it arrived",
    line: "VEX Cloud gave no clear answer, so this mission may be there. It stays stopped here. Send it again, which never makes a second one, or take it back.",
  },
  offered: {
    title: "Sent to VEX Cloud",
    line: "This mission waits in VEX Cloud. It goes on only after you press Start there. Until you take it back, it does not run here.",
  },
  started: {
    title: "Started in VEX Cloud",
    line: "This mission was started in VEX Cloud, so it does not run here again. To trade here, set up a new mission.",
  },
};

export const HANDED_KEYS = {
  again: "Send again",
  open: "Open in browser",
  opening: "Opening your browser...",
  notOpened: "Your browser did not open. Use the button below.",
  openFailed: "Your browser could not be opened. Try again.",
  takeBack: "Run it here again",
  takingBack: "Asking VEX Cloud...",
  failed: "That did not work. Try again.",
  close: "Close",
} as const;

export const UNSURE = {
  title: "Check VEX Cloud first",
  line: "VEX Cloud could not confirm that this mission is not running there. If it runs in both places, both trade. Open VEX Cloud and check that it is not running. If it still waits there, do not start it.",
  confirm: "I checked, it is not running there",
  back: "Back",
} as const;

export const FREE = {
  title: "It can run here again",
  line: "Nothing keeps this mission from running here. Nothing has started. Start it from this chat when you are ready.",
  lineChecked: "You checked that it is not running in VEX Cloud. If you still see it there, do not start it. Nothing has started here. Start it from this chat when you are ready.",
} as const;

/** The bar that stands where Start or Renew would. */
export const MISSION_IN_CLOUD: Readonly<Record<CloudMissionState, { readonly eyebrow: string; readonly line: string; readonly key: string }>> = {
  sending: { eyebrow: "Not sure it arrived", line: "This mission may be in VEX Cloud, so it does not start here.", key: "See what to do" },
  offered: { eyebrow: "Sent to VEX Cloud", line: "It goes on only after you press Start there.", key: "Open or take back" },
  started: { eyebrow: "Started in VEX Cloud", line: "This mission does not run here again.", key: "See details" },
};

export const keptUntil = (day: string): string => `If you do not start it by ${day}, VEX Cloud deletes it.`;
