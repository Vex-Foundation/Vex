/** The words of "Continue in VEX Cloud". Refusals come from main and are shown as given. */

import type { RuntimeActivity } from "@shared/schemas/runtime.js";

export const CONTINUE = {
  name: "Continue in VEX Cloud",
  lead: "VEX Cloud gets a summary of this chat and opens a new chat with it in your browser.",
  loading: "Loading this chat...",
  unavailable: "This chat could not be loaded. Try again.",
  retry: "Try again",
  settings: "Open Settings",
  cancel: "Cancel",
  sending: "Sending...",
  unclear: "Vex could not tell if the chat was sent. Look in VEX Cloud before you send it again.",
  facts: [
    "The chat's name and the summary are sent. VEX Cloud stores them as readable text, and VEX can read them.",
    "This chat stays here, with its messages, tool results, files and wallets.",
    "Vex looks for keys and passwords and holds back what it finds. Check the text yourself.",
  ],
} as const;

/** Whose VEX Cloud it goes to: the browser may be signed in to another account. */
export const accountLine = (account: string): string => `It goes to the VEX Cloud account ${account}.`;

export const NOTE = {
  reading: "Loading the summary...",
  writing: "Writing the summary...",
  stop: "Cancel",
  write: "Write summary",
  self: "Write it myself",
  cost: "This uses your own AI model and may cost a little.",
  renew: "Write a new summary",
  stored: "Vex made this summary earlier, so the newest messages may be missing. A new one replaces this text. It uses your own AI model and may cost a little.",
  ready: "The summary is ready. Read it and change what you like.",
  failed: "The summary could not be written. Try again, or write it yourself.",
  needed: "Make or write a summary first.",
  tooLong: "The summary is too long.",
} as const;

export const CONTINUED = {
  title: "Sent to VEX Cloud",
  opened: "Your chat is open in your browser. Continue there.",
  notOpened: "Your browser did not open. Use the button below.",
  apart: "What you write there does not come back to this chat.",
  open: "Open in browser",
  again: "Open again",
  opening: "Opening your browser...",
  openFailed: "Your browser could not be opened. Try again.",
  done: "Done",
} as const;

export const expiryLine = (day: string): string => `If you do not open it by ${day}, VEX Cloud deletes it.`;

const HOW_TO_STOP = "To stop it, close this and press Stop beside the message box.";

/** What this chat still does here by itself, or null. `unknown`: its state could not be read. */
export function stillHereLine(state: { readonly activity: RuntimeActivity; readonly stoppable: boolean } | "unknown"): string | null {
  if (state === "unknown") return "Vex could not tell if this chat is still working. If it is, it goes on working on this computer.";
  if (state.activity.kind === "running") return `VEX is still working in this chat and goes on here, on this computer. ${HOW_TO_STOP}`;
  if (state.activity.kind === "sleeping")
    return `VEX wakes up in this chat later and goes on here, on this computer. ${HOW_TO_STOP}`;
  return state.stoppable ? `Something in this chat is not finished and stays here, on this computer. ${HOW_TO_STOP}` : null;
}
