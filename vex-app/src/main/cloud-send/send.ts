/**
 * Sending picked items to VEX Cloud, start to finish.
 *
 * The user picks; main reads every picked item again, refuses all of it when
 * one may not go, sends it once and opens Cloud's review page. Nothing is
 * added there before the user keeps it. Disconnecting or locking Vex ends a
 * sending at once. Only the user's own press reaches this module: no tool,
 * engine host or MCP export may.
 */

import { createHash, randomUUID } from "node:crypto";
import {
  CLOUD_SEND_KINDS,
  CLOUD_SEND_LIMITS,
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
}

type Sent = Extract<CloudSendResult, { status: "sent" }>;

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
  ): Promise<CloudLinkCall<CloudSendResult, CloudImportFailure>> {
    let items: CloudImportItem[] | CloudSendRefused;
    try {
      await deps.whenReadable(access.signal);
      items = await collect(picks);
    } catch (cause) {
      log.warn(`[cloud-send] outcome=data_unavailable type=${cause instanceof Error ? cause.name : typeof cause}`);
      return access.signal.aborted
        ? { ok: false, failure: "unavailable" }
        : { ok: true, value: refused("data_unavailable") };
    }
    if (!Array.isArray(items)) return { ok: true, value: items };

    const content = createHash("sha256").update(JSON.stringify([access.linkId, items])).digest("hex");
    const requestKey = unanswered.get(content) ?? randomUUID();
    const request = cloudImportRequestSchema.safeParse({ requestKey, items });
    if (!request.success) {
      const at = request.error.issues[0]?.path.filter((part) => typeof part === "string").join(".");
      log.warn(`[cloud-send] outcome=off_contract at=${at ?? ""}`);
      return { ok: true, value: refused("invalid_request") };
    }
    if (Buffer.byteLength(JSON.stringify(request.data)) > MAX_BODY_BYTES) return { ok: true, value: refused("too_large") };
    if (access.signal.aborted) return { ok: false, failure: "unavailable" };

    unanswered.delete(content);
    unanswered.set(content, requestKey);
    for (const oldest of unanswered.keys()) {
      if (unanswered.size <= REMEMBERED) break;
      unanswered.delete(oldest);
    }
    const answer = await deps.api.sendImport(access.pass, request.data, access.signal);
    const clear = answer.ok || (answer.failure !== "unavailable" && answer.failure !== "rate_limited");
    if (clear) unanswered.delete(content);
    log.info(`[cloud-send] outcome=${answer.ok ? "sent" : answer.failure} items=${counts(items)}`);
    if (!answer.ok) return answer;
    return { ok: true, value: { status: "sent", count: answer.value.items, expiresAt: answer.value.expiresAt, opened: false } };
  }

  async function openPage(): Promise<boolean> {
    try {
      await deps.openBrowser(new URL("/app/from-desktop", deps.origin()).href);
      return true;
    } catch {
      log.warn("[cloud-send] review page did not open");
      return false;
    }
  }

  async function send({ picks }: CloudSendInput): Promise<CloudSendResult> {
    if (picks.length === 0) return refused("nothing_picked");
    for (const kind of CLOUD_SEND_KINDS) {
      const max = CLOUD_SEND_LIMITS[kind];
      if (picks.filter((pick) => pick.kind === kind).length > max)
        return refused("too_many", [], `Send at most ${max} ${KIND_NAMES[kind]} at once.`);
    }
    const use = await deps.link.use((access) => sendWith(picks, access));
    if (use.kind !== "done") return refused(use.kind);
    if (!use.result.ok) return refused(use.result.failure);
    const result = use.result.value;
    if (result.status !== "sent") return result;
    const sent: Sent = { ...result, opened: await openPage() };
    return sent;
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
    async send(input) {
      // A second press while the first is on its way changes nothing.
      if (sending) return refused("busy");
      sending = true;
      try {
        return await send(input);
      } finally {
        sending = false;
      }
    },
    async openReview() {
      const refusal = await linkRefusal(deps.link);
      if (refusal !== null) return refusal;
      return (await openPage()) ? { status: "opened" } : refused("browser_failed");
    },
  };
}
