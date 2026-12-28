/** The app's one VEX Cloud link, over the real vault, network and browser. */

import { app, net, shell } from "electron";
import { resolveVexCloudAppOrigin } from "@vex-lib/vex-cloud-endpoint.js";
import { endCloudLink, hasCloudLinkEnded, readCloudLink, writeCloudLink } from "../secrets/cloud-link-credential.js";
import { showVex } from "../notifications/bring-forward.js";
import { getMainWindow } from "../windows/main-window-ref.js";
import { type CloudLinkApi, createCloudLinkApi } from "./api-client.js";
import { listenForBrowserReturn } from "./browser-return.js";
import { type CloudLink, createCloudLink } from "./link.js";

export function productionCloudLinkApi(): CloudLinkApi {
  return createCloudLinkApi({
    origin: () => resolveVexCloudAppOrigin(),
    // Electron's own networking follows the system's proxy, as the browser does.
    fetch: (input, init) => net.fetch(input instanceof URL ? input.href : input, init),
  });
}

export function productionCloudLink(): CloudLink {
  return createCloudLink({
    api: productionCloudLinkApi(),
    read: readCloudLink,
    write: writeCloudLink,
    end: endCloudLink,
    hasEnded: hasCloudLinkEnded,
    listen: listenForBrowserReturn,
    openBrowser: (url) => shell.openExternal(url),
    comeForward: () => {
      showVex(getMainWindow());
      // macOS keeps the browser in front unless the app itself asks. The user just approved this there.
      if (process.platform === "darwin") app.focus({ steal: true });
    },
    origin: () => resolveVexCloudAppOrigin(),
    computer: {
      platform: process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : "linux",
      appVersion: app.getVersion(),
    },
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
}
