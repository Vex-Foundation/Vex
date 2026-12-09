/**
 * vex.pictures.save - write a picture the renderer drew to a file the user
 * chooses (the PnL card's "Save picture").
 *
 * THE BOUNDARY THIS FILE DEFENDS (the export-markdown pattern,
 * `sessions/export-markdown.ts`):
 *  - the renderer sends bytes and a suggested NAME, never a path. The shared
 *    schema bounds the bytes (4 MB, the PNG signature, an IHDR inside the
 *    size bound) and fixes the name's shape before this handler runs;
 *  - the bytes are DECODED here (`nativeImage`) and must agree with the size
 *    their IHDR declares, so only a picture is ever written;
 *  - main opens the native save dialog, parented to the sender's window; the
 *    only path ever written is the one the user picked there, and it never
 *    crosses back: the answer is `saved` or `cancelled`;
 *  - the write is atomic (a private temp file beside the target, then a
 *    rename), so a failed save never leaves half a picture under the name.
 *
 * LOGGING records the outcome, the byte count and the correlation id only:
 * never the path, never the name.
 */

import { randomBytes } from "node:crypto";
import { open, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { BrowserWindow, dialog, nativeImage, type SaveDialogOptions } from "electron";
import { CH } from "@shared/ipc/channels.js";
import { err, ok, type Result, type VexError } from "@shared/ipc/result.js";
import {
  pictureSaveInputSchema,
  pictureSaveResultSchema,
  pngDeclaredSize,
  type PictureSaveResult,
} from "@shared/schemas/pictures.js";
import { log } from "../logger/index.js";
import { registerHandler } from "./register-handler.js";

const LOG = "[ipc:vex:pictures:save]";

function failure(correlationId: string, message: string, retryable: boolean): Result<never, VexError> {
  return err({
    code: retryable ? "internal.unexpected" : "validation.invalid_input",
    domain: "pictures",
    message,
    retryable,
    userActionable: true,
    redacted: true,
    correlationId,
  });
}

/** Whether the bytes decode as an image of the size their IHDR declares. */
function decodesAsDeclared(bytes: Uint8Array): boolean {
  const image = nativeImage.createFromBuffer(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  if (image.isEmpty()) return false;
  const decoded = image.getSize();
  const declared = pngDeclaredSize(bytes);
  return decoded.width === declared.width && decoded.height === declared.height;
}

/** Writes `bytes` to `destination` through a private temp file and a rename. */
export async function writeBytesAtomically(destination: string, bytes: Uint8Array): Promise<void> {
  const tempPath = path.join(
    path.dirname(destination),
    `.${path.basename(destination)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
  );
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(tempPath, "wx", 0o600);
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(tempPath, destination);
  } catch (cause) {
    if (handle !== null) await handle.close().catch(() => undefined);
    await unlink(tempPath).catch(() => undefined);
    throw cause;
  }
}

export function registerPicturesHandlers(): Array<() => void> {
  return [
    registerHandler({
      channel: CH.pictures.save,
      domain: "pictures",
      inputSchema: pictureSaveInputSchema,
      outputSchema: pictureSaveResultSchema,
      handle: async (input, ctx): Promise<Result<PictureSaveResult>> => {
        if (!decodesAsDeclared(input.bytes)) {
          log.warn(`${LOG} refused undecodable bytes=${input.bytes.byteLength} correlationId=${ctx.requestId}`);
          return failure(ctx.requestId, "That picture could not be read, so it was not saved.", false);
        }
        const parentWindow = BrowserWindow.fromWebContents(ctx.event.sender);
        const options: SaveDialogOptions = {
          title: "Save picture",
          // A bare file name: the dialog opens in its own default folder.
          defaultPath: path.basename(input.suggestedName),
          filters: [{ name: "PNG image", extensions: ["png"] }],
          properties: ["showOverwriteConfirmation", "createDirectory"],
        };
        const chosen = parentWindow
          ? await dialog.showSaveDialog(parentWindow, options)
          : await dialog.showSaveDialog(options);
        if (chosen.canceled || !chosen.filePath) {
          log.info(`${LOG} cancelled correlationId=${ctx.requestId}`);
          return ok({ outcome: "cancelled" });
        }
        try {
          await writeBytesAtomically(chosen.filePath, input.bytes);
          log.info(`${LOG} saved bytes=${input.bytes.byteLength} correlationId=${ctx.requestId}`);
          return ok({ outcome: "saved" });
        } catch (cause) {
          log.warn(
            `${LOG} write failed causeType=${cause instanceof Error ? cause.name : typeof cause} correlationId=${ctx.requestId}`,
          );
          return failure(ctx.requestId, "The picture could not be saved there. Try another folder.", true);
        }
      },
    }),
  ];
}
