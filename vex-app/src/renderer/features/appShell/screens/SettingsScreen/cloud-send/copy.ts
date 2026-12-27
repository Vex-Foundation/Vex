/** The words of Settings > VEX Cloud > Send to VEX Cloud. Refusals come from main and are shown as given. */

import type { CloudSendKind } from "@shared/schemas/cloud-send.js";
import type { Need, OptionGroup } from "./choices.js";

export const SEND_NAME = "Send to VEX Cloud";
export const SEND_HELP = "Pick what to copy to your account. The originals stay on this computer.";
export const SEND_OPEN = "Choose items";

export const KIND_LABELS: Readonly<Record<CloudSendKind, string>> = {
  watchlist: "Watchlist",
  wallet: "Followed wallets",
  alert: "Price alerts",
  memory: "Memories",
  profile: "Profile",
  chat: "Chats",
  mission: "Missions",
  tool: "Connected tools",
};

export const CHOOSE = {
  title: "Choose what to send",
  lead: "Turn on what you want to copy. You see all of it once more before it is sent.",
  loading: "Loading your saved items...",
  unavailable: "Your saved items could not be loaded. Try again.",
  retry: "Try again",
  empty: "You have nothing saved to send yet.",
  emptyDetail: "Markets you watch, price alerts, memories and chats will show here.",
  cancel: "Cancel",
  next: "Preview",
} as const;

export const WORDS = {
  memory: "Shorter memory",
  mission: "Shorter goal",
  chat: "Summary to send",
  write: "Write summary",
  cost: "This uses your own AI model and may cost a little.",
  show: "Show summary",
  stored: "Vex already has a summary of this chat.",
  self: "Write it myself",
  writing: "Writing the summary...",
  stop: "Cancel",
  ready: "The summary is ready. Read it and change what you like.",
  failed: "The summary could not be written. Try again, or write it yourself.",
} as const;

export const PREVIEW = {
  title: "Check what will be sent",
  lead: "This is everything that will be sent.",
  back: "Back",
  sending: "Sending...",
  unclear: "Vex could not tell if the items were sent. Look in VEX Cloud before you send them again.",
  facts: [
    "A copy is sent. The originals stay on this computer.",
    "Nothing is added in VEX Cloud until you keep it there.",
    "VEX Cloud deletes what you do not review within 7 days.",
    "Vex looks for keys and passwords and holds back what it finds. Check the text yourself.",
  ],
} as const;

export const SENT = {
  title: "Sent to VEX Cloud",
  next: "Nothing is added until you keep it in VEX Cloud.",
  opened: "The review page is open in your browser.",
  notOpened: "Your browser did not open. Use the button below to review the items.",
  review: "Review in VEX Cloud",
  opening: "Opening your browser...",
  openFailed: "Your browser could not be opened. Try again.",
  done: "Done",
} as const;

const count = (n: number): string => n.toLocaleString("en-US");
const items = (n: number): string => `${count(n)} ${n === 1 ? "item" : "items"}`;

/** "a", "a and b", "a, b and c". */
function listed(words: readonly string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1] ?? ""}`;
}

/** What stands under a kind's name: how many there are, or how many are picked. */
export function countLine({ items: all, more }: OptionGroup, on: boolean, picked: number): string {
  if (all.length === 0) return "Nothing saved";
  const blocked = all.filter((item) => item.state === "blocked").length;
  if (on) return `${count(picked)} of ${count(all.length - blocked)} picked`;
  const total = more ? `The newest ${count(all.length)} are listed` : `${count(all.length)} saved`;
  return blocked === 0 ? total : `${total}, ${count(blocked)} cannot be sent`;
}

/** What the list says above its items about how many may go, or null. */
export function limitLine({ max }: OptionGroup, oneByOne: boolean, sendable: number, picked: number): string | null {
  if (sendable === 0) return "None of these can be sent.";
  if (sendable > max && picked >= max)
    return `You can send ${count(max)} at once, and ${count(max)} are picked. Untick one to pick another.`;
  if (sendable > max) return `Pick up to ${count(max)} of these.`;
  return oneByOne ? "Tick the ones to send." : null;
}

export function counterLine(length: number, max: number): string {
  const over = length - max;
  return `${count(length)} of ${count(max)} characters${over > 0 ? `, ${count(over)} too many` : ""}`;
}

/** Why the next step cannot be taken yet, or null. */
export function holdLine(picked: number, needs: readonly Need[]): string | null {
  if (picked === 0) return "Pick at least one item to send.";
  const of = (need: Need): number => needs.filter((one) => one === need).length;
  const [summaries, long, empty] = [of("summary"), of("long"), of("empty")];
  const parts = [
    ...(summaries > 0 ? [`${count(summaries)} ${summaries === 1 ? "chat needs" : "chats need"} a summary`] : []),
    ...(long > 0 ? [`${count(long)} ${long === 1 ? "text is" : "texts are"} too long`] : []),
    ...(empty > 0 ? [`${count(empty)} ${empty === 1 ? "text is" : "texts are"} empty`] : []),
  ];
  return parts.length === 0 ? null : `Not ready yet: ${listed(parts)}.`;
}

const READABLE: Partial<Record<CloudSendKind, string>> = {
  memory: "memories",
  chat: "chat summaries",
  mission: "missions",
};

/** Said before sending when words the user wrote are among the picks, else null. */
export function readableLine(kinds: readonly CloudSendKind[]): string | null {
  const words = kinds.flatMap((kind) => READABLE[kind] ?? []);
  return words.length === 0
    ? null
    : `VEX Cloud stores these ${listed(words)} as readable text, and VEX can read them.`;
}

export const sendKey = (n: number): string => (n === 0 ? "Send" : `Send ${items(n)}`);
export const sentLine = (n: number): string => `${items(n)} ${n === 1 ? "was" : "were"} sent.`;
export const deletedLine = (day: string): string => `What you do not review by ${day} is deleted there.`;
