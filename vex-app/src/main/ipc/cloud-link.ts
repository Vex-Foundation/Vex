/**
 * VEX Cloud link IPC (domain `cloudLink`).
 *
 * The renderer starts, answers, cancels or disconnects, and reads where the
 * link stands. It never sends or receives the pass, the code or an address.
 * None of this is agent or wallet work, so no channel sits behind the
 * execution gate, and disconnecting always works.
 */

import { CH } from "@shared/ipc/channels.js";
import { err, ok, type Result } from "@shared/ipc/result.js";
import {
  cloudLinkAnswerInputSchema,
  cloudLinkEmptyInputSchema,
  cloudLinkViewSchema,
  type CloudLinkView,
} from "@shared/schemas/cloud-link.js";
import type { CloudLink } from "../cloud-link/link.js";
import { productionCloudLink } from "../cloud-link/production.js";
import { log } from "../logger/index.js";
import { onSecretSessionLifecycle } from "../secrets/session.js";
import { registerHandler } from "./register-handler.js";

const DOMAIN = "cloudLink" as const;

async function answered(step: () => Promise<CloudLinkView>, correlationId: string): Promise<Result<CloudLinkView>> {
  try {
    return ok(await step());
  } catch (cause) {
    log.warn(`[ipc:vex:cloudLink] failed correlationId=${correlationId} type=${cause instanceof Error ? cause.name : typeof cause}`);
    return err({
      code: "internal.unexpected",
      domain: DOMAIN,
      message: "That did not finish. Check that Vex is unlocked, then try again.",
      retryable: true,
      userActionable: true,
      redacted: true,
      correlationId,
    });
  }
}

export function registerCloudLinkHandlers(link: CloudLink = productionCloudLink()): ReadonlyArray<() => void> {
  const plain = { domain: DOMAIN, inputSchema: cloudLinkEmptyInputSchema, outputSchema: cloudLinkViewSchema };
  // Unlocking finishes what an earlier run left open; locking ends an attempt in progress.
  const stopWatching = onSecretSessionLifecycle((state) => {
    if (state === "unlocked") void link.refresh().catch(() => undefined);
    else link.stop();
  });
  return [
    registerHandler({ ...plain, channel: CH.cloudLink.view, handle: (_input, ctx) => answered(link.view, ctx.requestId) }),
    registerHandler({ ...plain, channel: CH.cloudLink.refresh, handle: (_input, ctx) => answered(link.refresh, ctx.requestId) }),
    registerHandler({ ...plain, channel: CH.cloudLink.start, handle: (_input, ctx) => answered(link.start, ctx.requestId) }),
    registerHandler({
      channel: CH.cloudLink.answer,
      domain: DOMAIN,
      inputSchema: cloudLinkAnswerInputSchema,
      outputSchema: cloudLinkViewSchema,
      handle: (input, ctx) => answered(() => link.answer(input.mine), ctx.requestId),
    }),
    registerHandler({ ...plain, channel: CH.cloudLink.cancel, handle: (_input, ctx) => answered(link.cancel, ctx.requestId) }),
    registerHandler({ ...plain, channel: CH.cloudLink.disconnect, handle: (_input, ctx) => answered(link.disconnect, ctx.requestId) }),
    () => {
      stopWatching();
      link.stop();
    },
  ];
}
