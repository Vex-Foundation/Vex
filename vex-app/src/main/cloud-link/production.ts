/** The app's one VEX Cloud link, over the real vault, network and browser. */

import { app, net, shell } from "electron";
import { resolveVexCloudAppOrigin } from "@vex-lib/vex-cloud-endpoint.js";
import { readCloudLink, writeCloudLink } from "../secrets/cloud-link-credential.js";
import { createCloudLinkApi } from "./api-client.js";
import { listenForBrowserReturn } from "./browser-return.js";
import { type CloudLink, createCloudLink } from "./link.js";

export function productionCloudLink(): CloudLink {
  return createCloudLink({
    // Electron's own networking follows the system's proxy, as the browser does.
    api: createCloudLinkApi({
      origin: () => resolveVexCloudAppOrigin(),
      fetch: (input, init) => net.fetch(input instanceof URL ? input.href : input, init),
    }),
    read: readCloudLink,
    write: writeCloudLink,
    listen: listenForBrowserReturn,
    openBrowser: (url) => shell.openExternal(url),
    origin: () => resolveVexCloudAppOrigin(),
    computer: {
      platform: process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : "linux",
      appVersion: app.getVersion(),
    },
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
}
