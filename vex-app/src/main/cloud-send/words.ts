/** What the user reads when something was not sent. */

import type { CloudSendProblem, CloudSendRefused, CloudSendRefusedItem } from "@shared/schemas/cloud-send.js";

const MESSAGES: Readonly<Record<CloudSendProblem, string>> = {
  locked: "Vex is locked. Unlock it, then try again.",
  not_connected: "This computer is not connected to VEX Cloud. Connect it first.",
  busy: "Vex is still working on the last one. Wait a moment.",
  stopped: "Sending was stopped. Look in VEX Cloud to see if the items arrived.",
  data_unavailable: "Vex could not read your saved items. Try again in a moment.",
  nothing_picked: "Pick at least one item to send.",
  too_many: "Too many items were picked. Take some out, then send again.",
  items_refused: "Some items cannot be sent. Nothing was sent.",
  too_large: "This is too much to send at once. Send fewer or shorter items.",
  link_ended: "This computer is no longer connected. Connect it again to send items.",
  unconfirmed: "This link was never confirmed. Disconnect, then connect again.",
  not_available: "VEX Cloud does not take items from Vex yet. Try again later.",
  invalid_request: "VEX Cloud did not accept these items. Update Vex, then try again.",
  too_many_imports: "VEX Cloud cannot take more right now. Review what is waiting there. If nothing is waiting, you reached this week's limit: try again in a few days.",
  request_changed: "The items changed since the last try. Send them again.",
  rate_limited: "Too many tries. Wait a minute, then send again.",
  unavailable: "VEX Cloud gave no clear answer. Look there first. If the items did not arrive, send them again.",
  browser_failed: "Your browser could not be opened. Try again.",
  chat_gone: "That chat is no longer there.",
  chat_empty: "There is nothing in this chat to summarize.",
  no_summary: "The saved summary is no longer there. Go back and open this list again, or write it yourself.",
  no_model: "Set up a model in Settings first, or write the summary yourself.",
  model_failed: "Your model could not write the summary. Try again, or write it yourself.",
  mission_gone: "That mission is no longer there.",
  mission_never_ran: "This mission has not run yet. Start it here, or copy it from Settings, VEX Cloud.",
  mission_cannot_move: "VEX Cloud cannot go on with this mission.",
  mission_changed: "The mission changed since you saw it. Nothing was stopped or sent. Check it again.",
  mission_not_stopped: "The mission could not be stopped, so nothing was sent. Stop it yourself, then try again.",
  mission_not_quiet: "The mission is stopped, but something it did is not finished, so nothing was sent.",
  mission_sent: "This mission was already sent to VEX Cloud.",
  mission_other_account: "This mission was sent over another connection to VEX Cloud, so it cannot be sent again from here.",
};

export function refused(
  problem: CloudSendProblem,
  items: CloudSendRefusedItem[] = [],
  message: string = MESSAGES[problem],
): CloudSendRefused {
  return { status: "refused", problem, message, items };
}

/** Why one item cannot go, or cannot go as it is. */
export const REASONS = {
  gone: "It is no longer saved in Vex.",
  changed: "It changed since you saw it. Check it again, then send it.",
  secret: "It seems to hold a password or a key, so Vex will not send it.",
  empty: "There is no text to send.",
  tooLong: (max: number) => `It is too long. Shorten it to ${max.toLocaleString("en-US")} characters.`,
  unusual: "It holds something VEX Cloud cannot take.",
  alertFired: "This alert already fired.",
  alertCancelled: "This alert was cancelled.",
  memoryInactive: "This memory is no longer in use.",
  nameRule: "This name has a link or more than one line. Change it in Settings.",
  timezoneRule: "This time zone is not known.",
  noStyle: "VEX Cloud has no matching reply style.",
  chatNeedsSummary: "Make or write a summary first.",
  chatReadSummary: "Read its summary first.",
  chatEmpty: "There is nothing in this chat yet.",
  missionRunning: "This mission still runs in Vex. Stop it first, so it does not run twice.",
  missionSecret: "The mission seems to hold a password or a key, so Vex will not send it.",
  missionTooLong: "The goal is too long for VEX Cloud. Shorten it with Edit contract, then try again.",
  noteTooLong: "The note is too long. Shorten it to 4,000 characters.",
  noteSecret: "The note seems to hold a password or a key, so Vex will not send it.",
  toolLocal: "This server is on this computer, so VEX Cloud cannot reach it.",
  toolAddress: "VEX Cloud needs a public https address.",
  toolSignIn: "Its address may hold a sign-in, so Vex will not send it.",
} as const;

export const KIND_NAMES = {
  watchlist: "watchlist items",
  wallet: "followed wallets",
  alert: "price alerts",
  memory: "memories",
  profile: "profile values",
  chat: "chats",
  mission: "missions",
  tool: "tools",
} as const;
