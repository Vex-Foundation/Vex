/**
 * Settings > Profile > Picture: the member's own picture, kept on this
 * computer (migration 190; VEX Cloud's PLAN D47, its `server/avatar/store.ts`).
 *
 * THE BOUNDARY THIS FILE DEFENDS:
 *  - a write is bytes and nothing else. The shared strict schema
 *    (`@shared/schemas/profile-picture.ts`) has already judged them by
 *    content in the preload; `registerHandler` parses them again here, and
 *    the handler reads the type from the bytes once more, so the stored type
 *    is never anything the renderer claimed;
 *  - a read answers a `data:` URL (the renderer's CSP allows `img-src data:`)
 *    built from stored bytes that sniff as their stored type; a row that does
 *    not is answered as no picture, never drawn;
 *  - like the profile name, every request waits for the engine database
 *    (`ensureEngineDbUrl`) and nothing else: the picture is readable exactly
 *    when the name is.
 *
 * PRIVATE TO THE PERSON'S OWN SCREENS. This is the only reader of the repo.
 * The picture is never put in a prompt or a model request, never offered to a
 * tool, Studio or MCP, and never sent off the machine.
 *
 * LOGGING records the outcome, the byte count and the correlation id only:
 * never the bytes, never the URL.
 */

import { CH } from "@shared/ipc/channels.js";
import { err, ok, type Result, type VexError } from "@shared/ipc/result.js";
import {
  emptyProfilePictureInputSchema,
  profilePictureDataUrl,
  profilePictureViewSchema,
  readProfilePictureHeader,
  setProfilePictureInputSchema,
  type ProfilePictureView,
} from "@shared/schemas/profile-picture.js";
import { ensureEngineDbUrl } from "../database/engine-db-readiness.js";
import { log } from "../logger/index.js";
import { registerHandler } from "./register-handler.js";
import { controlFailedError } from "./runtime/_errors.js";

const LOG = "[ipc:vex:settings:profilePicture]";

function refused(correlationId: string): Result<never, VexError> {
  return err({
    code: "validation.invalid_input",
    domain: "settings",
    message: "That picture could not be used. Choose another one.",
    retryable: false,
    userActionable: true,
    redacted: true,
    correlationId,
  });
}

function causeType(cause: unknown): string {
  return cause instanceof Error ? cause.name : typeof cause;
}

/** The stored picture as the person's screens draw it, or null. */
async function readView(correlationId: string): Promise<ProfilePictureView> {
  const { getProfilePicture } = await import("@vex-agent/db/repos/profile-picture.js");
  const stored = await getProfilePicture();
  if (stored === null) return null;
  const header = readProfilePictureHeader(stored.bytes);
  if (header === null || header.mime !== stored.mime) {
    log.warn(`${LOG} stored picture did not read as its type bytes=${stored.bytes.byteLength} correlationId=${correlationId}`);
    return null;
  }
  const base64 = Buffer.from(stored.bytes.buffer, stored.bytes.byteOffset, stored.bytes.byteLength).toString("base64");
  return { dataUrl: profilePictureDataUrl(header.mime, base64) };
}

export function registerProfilePictureSettingsHandlers(): Array<() => void> {
  return [
    registerHandler({
      channel: CH.settings.getProfilePicture,
      domain: "settings",
      inputSchema: emptyProfilePictureInputSchema,
      outputSchema: profilePictureViewSchema,
      handle: async (_input, ctx): Promise<Result<ProfilePictureView>> => {
        const dbUrlOutcome = await ensureEngineDbUrl(ctx.requestId);
        if (!dbUrlOutcome.ok) return dbUrlOutcome;
        try {
          return ok(await readView(ctx.requestId));
        } catch (cause) {
          log.warn(`${LOG} read failed causeType=${causeType(cause)} correlationId=${ctx.requestId}`);
          return err(controlFailedError(ctx.requestId));
        }
      },
    }),
    registerHandler({
      channel: CH.settings.setProfilePicture,
      domain: "settings",
      inputSchema: setProfilePictureInputSchema,
      outputSchema: profilePictureViewSchema,
      handle: async (input, ctx): Promise<Result<ProfilePictureView>> => {
        // The schema already refused anything else; the type stored is the
        // one read from the bytes here.
        const header = readProfilePictureHeader(input.bytes);
        if (header === null) {
          log.warn(`${LOG} refused bytes=${input.bytes.byteLength} correlationId=${ctx.requestId}`);
          return refused(ctx.requestId);
        }
        const dbUrlOutcome = await ensureEngineDbUrl(ctx.requestId);
        if (!dbUrlOutcome.ok) return dbUrlOutcome;
        try {
          const { setProfilePicture } = await import("@vex-agent/db/repos/profile-picture.js");
          await setProfilePicture({ mime: header.mime, bytes: input.bytes });
          log.info(`${LOG} stored bytes=${input.bytes.byteLength} correlationId=${ctx.requestId}`);
          return ok(await readView(ctx.requestId));
        } catch (cause) {
          log.warn(`${LOG} store failed causeType=${causeType(cause)} correlationId=${ctx.requestId}`);
          return err(controlFailedError(ctx.requestId));
        }
      },
    }),
    registerHandler({
      channel: CH.settings.clearProfilePicture,
      domain: "settings",
      inputSchema: emptyProfilePictureInputSchema,
      outputSchema: profilePictureViewSchema,
      handle: async (_input, ctx): Promise<Result<ProfilePictureView>> => {
        const dbUrlOutcome = await ensureEngineDbUrl(ctx.requestId);
        if (!dbUrlOutcome.ok) return dbUrlOutcome;
        try {
          const { clearProfilePicture } = await import("@vex-agent/db/repos/profile-picture.js");
          await clearProfilePicture();
          log.info(`${LOG} cleared correlationId=${ctx.requestId}`);
          return ok(null);
        } catch (cause) {
          log.warn(`${LOG} clear failed causeType=${causeType(cause)} correlationId=${ctx.requestId}`);
          return err(controlFailedError(ctx.requestId));
        }
      },
    }),
  ];
}
