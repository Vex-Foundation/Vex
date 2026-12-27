/**
 * Reads the eight kinds from where this app keeps them.
 *
 * The engine's stores load only when the user first asks, as the Watchlist
 * page does. Nothing here writes, and the wallet inventory is never read.
 */

import type { CloudSendKind } from "@shared/schemas/cloud-send.js";
import type { Result } from "@shared/ipc/result.js";
import { LISTED, readChats, readMemories, readMissions } from "../database/cloud-send-db.js";
import { whenEngineDbReady } from "../database/engine-db-readiness.js";
import {
  alertDraft,
  chatDraft,
  type Draft,
  memoryDraft,
  missionDraft,
  profileDrafts,
  toolDraft,
  walletDraft,
  watchlistDraft,
} from "./items.js";

/** How long the database may take before the user is told to try again. */
const READY_MS = 10_000;
/** Done alerts shown, so the user sees why they cannot go. */
const DONE_ALERTS = 20;

export interface Drafts {
  readonly drafts: readonly Draft[];
  readonly more: boolean;
}

/** Reads one kind; with `ids`, at least those rows again. Throws when it cannot. */
export type ReadDrafts = (kind: CloudSendKind, ids?: readonly string[]) => Promise<Drafts>;

function rowsOf<T>(read: Result<T[]>): T[] {
  if (!read.ok) throw new Error("saved items unavailable");
  return read.data;
}

function upTo<T>(rows: readonly T[], max: number, draft: (row: T) => Draft): Drafts {
  return { drafts: rows.slice(0, max).map(draft), more: rows.length > max };
}

const all = (drafts: readonly Draft[]): Drafts => ({ drafts, more: false });

const READERS: Readonly<Record<CloudSendKind, (ids?: readonly string[]) => Promise<Drafts>>> = {
  watchlist: async () => {
    const { listWatchlist } = await import("@vex-agent/db/repos/price-alerts.js");
    return all((await listWatchlist()).map(watchlistDraft));
  },
  wallet: async () => {
    const { listWallets } = await import("@vex-agent/db/repos/followed-wallets.js");
    return all((await listWallets()).map(walletDraft));
  },
  alert: async (ids) => {
    const { getAlert, listAlerts } = await import("@vex-agent/db/repos/price-alerts.js");
    if (ids !== undefined) {
      const uuids = ids.filter((id) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id));
      const rows = await Promise.all(uuids.map((id) => getAlert(id)));
      return all(rows.flatMap((row) => (row === null ? [] : [alertDraft(row)])));
    }
    const [active, fired, cancelled] = await Promise.all([
      listAlerts({ status: "active" }),
      listAlerts({ status: "triggered", limit: DONE_ALERTS }),
      listAlerts({ status: "cancelled", limit: DONE_ALERTS }),
    ]);
    return all([...active, ...fired, ...cancelled].map(alertDraft));
  },
  memory: async (ids) => {
    const rows = rowsOf(await readMemories(ids));
    const active = rows.filter((row) => row.active);
    const listed = upTo(active, LISTED.memories, memoryDraft);
    return { drafts: [...listed.drafts, ...rows.filter((row) => !row.active).map(memoryDraft)], more: listed.more };
  },
  profile: async () => {
    const { getUserProfile } = await import("@vex-agent/db/repos/soul.js");
    return all(profileDrafts(await getUserProfile()));
  },
  chat: async (ids) => upTo(rowsOf(await readChats(ids)), LISTED.chats, chatDraft),
  mission: async (ids) => upTo(rowsOf(await readMissions(ids)), LISTED.missions, missionDraft),
  tool: async () => {
    const [{ listServersWithTools }, { checkEndpoint }] = await Promise.all([
      import("@vex-agent/db/repos/user-mcp.js"),
      import("@vex-agent/user-mcp/egress.js"),
    ]);
    return all((await listServersWithTools()).map(({ server }) => toolDraft(server, checkEndpoint)));
  },
};

export async function whenItemsReadable(signal: AbortSignal): Promise<void> {
  await whenEngineDbReady({ signal: AbortSignal.any([signal, AbortSignal.timeout(READY_MS)]) });
}

export const readDrafts: ReadDrafts = (kind, ids) => READERS[kind](ids);
