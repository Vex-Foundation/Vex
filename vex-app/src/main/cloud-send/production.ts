/** Sending to VEX Cloud over the app's one link, its stores, network and browser. */

import { shell } from "electron";
import { resolveVexCloudAppOrigin } from "@vex-lib/vex-cloud-endpoint.js";
import type { CloudLink } from "../cloud-link/link.js";
import { productionCloudLinkApi } from "../cloud-link/production.js";
import { createSeal } from "./seal.js";
import { type CloudSend, createCloudSend } from "./send.js";
import { readDrafts, whenItemsReadable } from "./sources.js";
import { createSummarizer, productionSummarizeSources, type Summarizer } from "./summarize.js";

export function productionCloudSend(link: CloudLink): { readonly sender: CloudSend; readonly summarizer: Summarizer } {
  return {
    sender: createCloudSend({
      link,
      api: productionCloudLinkApi(),
      whenReadable: whenItemsReadable,
      read: readDrafts,
      seal: createSeal(),
      openBrowser: (url) => shell.openExternal(url),
      origin: () => resolveVexCloudAppOrigin(),
    }),
    summarizer: createSummarizer({ link, whenReadable: whenItemsReadable, ...productionSummarizeSources }),
  };
}
