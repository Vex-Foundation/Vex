/** The words of Settings > VEX Cloud. */

import type { CloudLinkProblem, CloudLinkView } from "@shared/schemas/cloud-link.js";
import type { SettingsStatus } from "./settings-sections.js";

export const CLOUD_LINK_NAME = "VEX Cloud";
export const CLOUD_LINK_HINT = "Connect this computer to your VEX Cloud account";
export const CLOUD_LINK_LEAD =
  "Send copies of what you pick to your VEX Cloud account. Wallet files and saved keys are not read for this. Vex can also ask VEX Cloud one thing: whether a mission it sent was started there.";

/** What went wrong and what to do about it. */
export const CLOUD_LINK_PROBLEMS: Readonly<Record<CloudLinkProblem, string>> = {
  unavailable: "VEX Cloud could not be reached. Check your internet connection, then try again.",
  link_ended: "This computer is no longer connected. Connect it again to send items.",
  invalid_code: "The approval was too old or already used. Connect again.",
  too_many_links: "Your account already has the most computers it can have. Disconnect one in VEX Cloud, then try again.",
  account_unnamed: "Your VEX Cloud account has no email or wallet to show here. Add one in VEX Cloud, then try again.",
  not_available: "VEX Cloud does not offer this yet. Try again later.",
  rate_limited: "Too many tries. Wait a minute, then try again.",
  locked: "Vex was locked before this finished. Unlock it, then connect again.",
  browser_failed: "Your browser could not be opened. Try again.",
  timed_out: "The browser did not come back in time. Connect again when you are ready.",
};

export function cloudLinkRegisterStatus(view: CloudLinkView | null): SettingsStatus {
  switch (view?.status) {
    case undefined:
    case "locked":
      return { word: "-", tone: "neutral" };
    case "none":
      return { word: "Off", tone: "neutral" };
    case "waiting":
      return { word: "Connecting", tone: "neutral" };
    case "asking":
      return { word: "Confirm", tone: "warning" };
    case "connected":
      return { word: "Connected", tone: "success" };
    case "ending":
      return { word: "Ending", tone: "warning" };
  }
}
