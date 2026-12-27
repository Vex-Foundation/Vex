/**
 * Sending picked items to VEX Cloud, start to finish.
 *
 * The user picks; main reads every picked item again, refuses all of it when
 * one may not go, sends it once and opens Cloud's review page. Nothing is
 * added there before the user keeps it. A chat may also go alone, to be
 * carried on there: then Cloud is told which sending to open. Disconnecting or locking Vex ends a
 * sending at once. Only the user's own press reaches this module: no tool,
 * engine host or MCP export may.
 */

import { createHash, randomUUID } from "node:crypto";
import {
  CLOUD_SEND_KINDS,
  CLOUD_SEND_LIMITS,
  type CloudSendChatResult,
  type CloudSendContinueInput,
  type CloudSendInput,
  type CloudSendOpenResult,
  type CloudSendOptionsResult,
  type CloudSendPick,
  type CloudSendRefused,
  type CloudSendRefusedItem,
  type CloudSendResult,
} from "@shared/schemas/cloud-send.js";
import type { CloudImportFailure, CloudLinkApi, CloudLinkCall } from "../cloud-link/api-client.js";
import type { CloudLink } from "../cloud-link/link.js";
import { log } from "../logger/index.js";
import type { Seal } from "./seal.js";
import type { ReadDrafts } from "./sources.js";
import { type CloudImportItem, cloudImportRequestSchema, MAX_BODY_BYTES } from "./wire.js";
import { KIND_NAMES, REASONS, refused } from "./words.js";

/** Unanswered sendings remembered, so trying one again is the same sending. */
const REMEMBERED = 20;

/** Sets it as the newest, and lets go of the oldest over the limit. */
function remember(map: Map<string, string>, key: string, value: string): void {
  map.delete(key);
  map.set(key, value);
  for (const oldest of map.keys()) {
    if (map.size <= REMEMBERED) break;
    map.delete(oldest);
  }
}

export interface CloudSendDeps {
  readonly link: Pick<CloudLink, "view" | "use">;
  readonly api: Pick<CloudLinkApi, "sendImport">;
  readonly whenReadable: (signal: AbortSignal) => Promise<void>;
  readonly read: ReadDrafts;
  readonly seal: Seal;
  readonly openBrowser: (url: string) => Promise<void>;
  readonly origin: () => string;
}

export interface CloudSend {
  options(signal: AbortSignal): Promise<CloudSendOptionsResult>;
  send(input: CloudSendInput): Promise<CloudSendResult>;
  /** Cloud's review page, for when the browser did not open by itself. */
  openReview(): Promise<CloudSendOpenResult>;
  /** One chat as it may be carried on with in Cloud. */
  chat(sessionId: string, signal: AbortSignal): Promise<CloudSendChatResult>;
  /** Sends that chat alone and opens it in Cloud. */
  continueChat(input: CloudSendContinueInput): Promise<CloudSendResult>;
  /** The page of the chat's last sending, once more. */
  openContinued(sessionId: string): Promise<CloudSendOpenResult>;
}

/** What a sending came to, with the key it was sent under once Cloud has it. */
interface Delivery {
  readonly result: CloudSendResult;
  readonly requestKey: string | null;
  readonly linkId: string | null;
}
const undelivered = (result: CloudSendResult): Delivery => ({ result, requestKey: null, linkId: null });

const continuedAs = (linkId: string, sessionId: string): string => `${linkId}:${sessionId}`;

/** Why this link cannot be used now, or null. */
export async function linkRefusal(link: Pick<CloudLink, "view">): Promise<CloudSendRefused | null> {
  const { status } = await link.view();
  return status === "connected" ? null : refused(status === "locked" ? "locked" : "not_connected");
}

function counts(items: readonly CloudImportItem[]): string {
  return CLOUD_SEND_KINDS.flatMap((kind) => {
    const n = items.filter((item) => item.kind === kind).length;
    return n === 0 ? [] : [`${kind}:${n}`];
  }).join(",");
}

export function createCloudSend(deps: CloudSendDeps): CloudSend {
  let sending = false;
  /** What had no clear answer yet, by link and content, with the key it was sent under. */
  const unanswered = new Map<string, string>();
  /** The key each continued chat was last sent under, by link and chat, to open the same page again. */
  const continued = new Map<string, string>();

  /** The picked items as they are stored now, or what is wrong with them. */
  async function collect(picks: readonly CloudSendPick[]): Promise<CloudImportItem[] | CloudSendRefused> {
    const items: CloudImportItem[] = [];
    const wrong: CloudSendRefusedItem[] = [];
    // One fixed order, so the same picks always make the same request.
    for (const kind of CLOUD_SEND_KINDS) {
      const picked = picks.filter((pick) => pick.kind === kind);
      if (picked.length === 0) continue;
      const { drafts } = await deps.read(kind, picked.map((pick) => pick.id));
      const found = new Map(drafts.map((draft) => [draft.option.id, draft]));
      for (const pick of [...picked].sort((a, b) => (a.id < b.id ? -1 : 1))) {
        const draft = found.get(pick.id);
        const built = draft?.build("text" in pick ? pick.text : undefined) ?? { reason: REASONS.gone };
        const same = draft !== undefined && deps.seal(kind, draft) === pick.seal;
        if ("item" in built && same) items.push(built.item);
        else {
          const reason = "item" in built ? REASONS.changed : built.reason;
          wrong.push({ kind, id: pick.id, label: draft?.option.label ?? null, reason });
        }
      }
    }
    return wrong.length > 0 ? refused("items_refused", wrong) : items;
  }

  async function sendWith(
    picks: readonly CloudSendPick[],
    access: { readonly linkId: string; readonly pass: string; readonly signal: AbortSignal },
  ): Promise<CloudLinkCall<Delivery, CloudImportFailure>> {
    let items: CloudImportItem[] | CloudSendRefused;
    try {
      await deps.whenReadable(access.signal);
      items = await collect(picks);
    } catch (cause) {
      log.warn(`[cloud-send] outcome=data_unavailable type=${cause instanceof Error ? cause.name : typeof cause}`);
      return access.signal.aborted
        ? { ok: false, failure: "unavailable" }
        : { ok: true, value: undelivered(refused("data_unavailable")) };
    }
    if (!Array.isArray(items)) return { ok: true, value: undelivered(items) };

    const content = createHash("sha256").update(JSON.stringify([access.linkId, items])).digest("hex");
    const requestKey = unanswered.get(content) ?? randomUUID();
    const request = cloudImportRequestSchema.safeParse({ requestKey, items });
    if (!request.success) {
      const at = request.error.issues[0]?.path.filter((part) => typeof part === "string").join(".");
      log.warn(`[cloud-send] outcome=off_contract at=${at ?? ""}`);
      return { ok: true, value: undelivered(refused("invalid_request")) };
    }
    if (Buffer.byteLength(JSON.stringify(request.data)) > MAX_BODY_BYTES)
      return { ok: true, value: undelivered(refused("too_large")) };
    if (access.signal.aborted) return { ok: false, failure: "unavailable" };

    remember(unanswered, content, requestKey);
    const answer = await deps.api.sendImport(access.pass, request.data, access.signal);
    const clear = answer.ok || (answer.failure !== "unavailable" && answer.failure !== "rate_limited");
    if (clear) unanswered.delete(content);
    log.info(`[cloud-send] outcome=${answer.ok ? "sent" : answer.failure} items=${counts(items)}`);
    if (!answer.ok) return answer;
    const { items: count, expiresAt } = answer.value;
    return { ok: true, value: { result: { status: "sent", count, expiresAt, opened: false }, requestKey, linkId: access.linkId } };
  }

  /** The review page; with a key, Cloud goes on to the chat that came under it. */
  async function openPage(requestKey?: string): Promise<boolean> {
    try {
      const url = new URL("/app/from-desktop", deps.origin());
      if (requestKey !== undefined) url.searchParams.set("continue", requestKey);
      await deps.openBrowser(url.href);
      return true;
    } catch {
      log.warn("[cloud-send] review page did not open");
      return false;
    }
  }

  async function deliver(picks: readonly CloudSendPick[]): Promise<Delivery> {
    const use = await deps.link.use((access) => sendWith(picks, access));
    if (use.kind !== "done") return undelivered(refused(use.kind));
    return use.result.ok ? use.result.value : undelivered(refused(use.result.failure));
  }

  async function send({ picks }: CloudSendInput): Promise<CloudSendResult> {
    if (picks.length === 0) return refused("nothing_picked");
    for (const kind of CLOUD_SEND_KINDS) {
      const max = CLOUD_SEND_LIMITS[kind];
      if (picks.filter((pick) => pick.kind === kind).length > max)
        return refused("too_many", [], `Send at most ${max} ${KIND_NAMES[kind]} at once.`);
    }
    const { result } = await deliver(picks);
    return result.status === "sent" ? { ...result, opened: await openPage() } : result;
  }

  async function continueChat({ sessionId, seal, text }: CloudSendContinueInput): Promise<CloudSendResult> {
    const { result, requestKey, linkId } = await deliver([{ kind: "chat", id: sessionId, seal, text }]);
    if (result.status !== "sent" || requestKey === null || linkId === null) return result;
    remember(continued, continuedAs(linkId, sessionId), requestKey);
    return { ...result, opened: await openPage(requestKey) };
  }

  /** Another account may be connected since: its page does not know the key. */
  async function openContinued(sessionId: string): Promise<CloudSendOpenResult> {
    const use = await deps.link.use<string, never>(async ({ linkId }) => ({ ok: true, value: linkId }));
    const linkId = use.kind === "done" && use.result.ok ? use.result.value : null;
    return reopen(linkId === null ? undefined : continued.get(continuedAs(linkId, sessionId)));
  }

  /** A second press while the first is on its way changes nothing. */
  async function once(run: () => Promise<CloudSendResult>): Promise<CloudSendResult> {
    if (sending) return refused("busy");
    sending = true;
    try {
      return await run();
    } finally {
      sending = false;
    }
  }

  async function reopen(requestKey?: string): Promise<CloudSendOpenResult> {
    const refusal = await linkRefusal(deps.link);
    if (refusal !== null) return refusal;
    return (await openPage(requestKey)) ? { status: "opened" } : refused("browser_failed");
  }

  return {
    async options(signal) {
      const refusal = await linkRefusal(deps.link);
      if (refusal !== null) return refusal;
      try {
        await deps.whenReadable(signal);
        const groups = await Promise.all(
          CLOUD_SEND_KINDS.map(async (kind) => {
            const { drafts, more } = await deps.read(kind);
            return { kind, max: CLOUD_SEND_LIMITS[kind], items: drafts.map((draft) => ({ ...draft.option, seal: deps.seal(kind, draft) })), more };
          }),
        );
        return { status: "ready", groups };
      } catch (cause) {
        log.warn(`[cloud-send] options failed type=${cause instanceof Error ? cause.name : typeof cause}`);
        return refused("data_unavailable");
      }
    },
    send: (input) => once(() => send(input)),
    openReview: () => reopen(),
    async chat(sessionId, signal) {
      const refusal = await linkRefusal(deps.link);
      if (refusal !== null) return refusal;
      try {
        await deps.whenReadable(signal);
        const { drafts } = await deps.read("chat", [sessionId]);
        const draft = drafts.find(({ option }) => option.id === sessionId);
        if (draft === undefined) return refused("chat_gone");
        return { status: "ready", chat: { ...draft.option, seal: deps.seal("chat", draft) } };
      } catch (cause) {
        log.warn(`[cloud-send] chat failed type=${cause instanceof Error ? cause.name : typeof cause}`);
        return refused("data_unavailable");
      }
    },
    continueChat: (input) => once(() => continueChat(input)),
    // A key no longer known, after a restart, opens the review page, where the chat waits too.
    openContinued,
  };
}
