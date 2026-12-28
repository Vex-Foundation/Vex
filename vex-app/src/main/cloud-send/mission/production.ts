/** Continuing a mission over the app's one link, its database, Stop and browser. */

import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { shell } from "electron";
import { resolveVexCloudAppOrigin } from "@vex-lib/vex-cloud-endpoint.js";
import type { CloudLink } from "../../cloud-link/link.js";
import { productionCloudLinkApi } from "../../cloud-link/production.js";
import { runStopDispatch } from "../../ipc/_shared/runtime-stop-dispatch.js";
import { log } from "../../logger/index.js";
import { whenItemsReadable } from "../sources.js";
import { type CloudMissions, createCloudMissions, type MissionStore } from "./missions.js";
import { engineMissionStore } from "./store.js";

export function productionCloudMissions(link: CloudLink, store: MissionStore = engineMissionStore): CloudMissions {
  const key = randomBytes(32);
  return createCloudMissions({
    link,
    api: productionCloudLinkApi(),
    store,
    whenReadable: whenItemsReadable,
    stop: async (sessionId) => (await runStopDispatch({ sessionId }, { requestId: randomUUID(), channelLabel: "vex:cloudSend:continueMission" })).ok,
    mark: (missionId, shown) => createHmac("sha256", key).update(JSON.stringify([missionId, shown])).digest("base64url"),
    openPage: async (requestKey) => {
      try {
        const url = new URL("/app/from-desktop", resolveVexCloudAppOrigin());
        url.searchParams.set("continue", requestKey);
        await shell.openExternal(url.href);
        return true;
      } catch {
        log.warn("[cloud-mission] page did not open");
        return false;
      }
    },
    now: () => new Date(),
    wait: async (ms) => {
      await wait(ms);
    },
  });
}
