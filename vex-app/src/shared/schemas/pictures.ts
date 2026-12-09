/**
 * SAVE A PICTURE - the IPC contract for writing a picture the renderer drew
 * (the PnL card's 1200 x 630 PNG) to a file the user chooses.
 *
 * THE BOUNDARY LAW OF THIS FILE: the renderer hands over BYTES and a
 * SUGGESTED NAME, and nothing that names a place. Main opens its own native
 * save dialog, parented to the window; only the path the user picks there is
 * ever written, and it never comes back across the bridge. The answer is
 * `saved` or `cancelled`, nothing more.
 *
 * The bytes are bounded and typed before main touches them:
 *  - at most `PICTURE_PNG_MAX_BYTES` (4 MB; the card's picture is a few
 *    hundred KB), and at least a signature and an IHDR chunk;
 *  - the PNG SIGNATURE, then an IHDR chunk whose width and height are within
 *    `PICTURE_PNG_MAX_DIMENSION`. Main proves the rest by decoding them
 *    (`nativeImage`) before it opens the dialog.
 * The suggested name is a plain file name of a fixed shape
 * (`vex-<words>.png`): no separator, no dot segment, nothing a dialog could
 * read as a folder. It is only ever the dialog's default name.
 */

import { z } from "zod";

/** The largest picture main accepts, in bytes. */
export const PICTURE_PNG_MAX_BYTES = 4 * 1024 * 1024;
/** The largest side a picture may declare in its IHDR. */
export const PICTURE_PNG_MAX_DIMENSION = 4096;
/** Signature (8) + IHDR length and type (8) + width and height (8). */
const PNG_MIN_BYTES = 24;

/** The eight bytes every PNG starts with. */
export const PNG_SIGNATURE: readonly number[] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** "IHDR", the chunk a PNG must open with. */
const IHDR = [0x49, 0x48, 0x44, 0x52];

/** A suggested file name: "vex-btc-long-position.png". */
export const PICTURE_FILE_NAME_PATTERN = /^vex-[a-z0-9]+(?:-[a-z0-9]+){0,12}\.png$/;
export const PICTURE_FILE_NAME_MAX_LENGTH = 96;

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) * 0x1000000)
    + (((bytes[offset + 1] ?? 0) << 16) | ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0))
  );
}

/**
 * Whether `bytes` open as a PNG: the signature, then IHDR with a width and a
 * height inside the bound. Size bounds are checked first, so a huge buffer
 * costs one length read.
 */
export function isBoundedPngBytes(bytes: unknown): bytes is Uint8Array {
  if (!(bytes instanceof Uint8Array)) return false;
  if (bytes.byteLength < PNG_MIN_BYTES || bytes.byteLength > PICTURE_PNG_MAX_BYTES) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  }
  for (let i = 0; i < IHDR.length; i += 1) {
    if (bytes[12 + i] !== IHDR[i]) return false;
  }
  const width = readUint32(bytes, 16);
  const height = readUint32(bytes, 20);
  return width > 0 && height > 0 && width <= PICTURE_PNG_MAX_DIMENSION && height <= PICTURE_PNG_MAX_DIMENSION;
}

/** The width and height a PNG's IHDR declares (only for bytes `isBoundedPngBytes` accepted). */
export function pngDeclaredSize(bytes: Uint8Array): { readonly width: number; readonly height: number } {
  return { width: readUint32(bytes, 16), height: readUint32(bytes, 20) };
}

export const pictureSaveInputSchema = z
  .object({
    bytes: z.custom<Uint8Array>(isBoundedPngBytes, { message: "Not a bounded PNG." }),
    suggestedName: z
      .string()
      .max(PICTURE_FILE_NAME_MAX_LENGTH)
      .regex(PICTURE_FILE_NAME_PATTERN),
  })
  .strict();

export type PictureSaveInput = z.infer<typeof pictureSaveInputSchema>;

export const pictureSaveResultSchema = z
  .object({
    outcome: z.enum(["saved", "cancelled"]),
  })
  .strict();

export type PictureSaveResult = z.infer<typeof pictureSaveResultSchema>;
