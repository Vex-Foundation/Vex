/**
 * THE MEMBER'S OWN PICTURE - the IPC contract for Settings > Profile > Picture
 * (VEX Cloud's PLAN D47, kept on this computer: migration 190).
 *
 * Three narrow requests in the Settings profile area:
 *  - `getProfilePicture` (no input): the picture as a `data:` URL, or null;
 *  - `setProfilePicture` ({ bytes }): store the picture in place of any
 *    earlier one, and answer with the stored view;
 *  - `clearProfilePicture` (no input): delete it, and answer null.
 *
 * THE BYTES ARE JUDGED BY CONTENT, NEVER BY NAME. The renderer sends a 256 x
 * 256 JPEG it cut from the file the person chose, but nothing here trusts
 * that: the same strict schema runs in the preload before anything crosses
 * and again in main before anything is stored. It accepts only
 *  - at most `PROFILE_PICTURE_MAX_BYTES` (200 KB, Cloud's MAX_AVATAR_BYTES);
 *  - a JPEG, PNG or WebP, by its magic bytes (GIF is left out, as on Cloud:
 *    an animated picture would play in the account cell; SVG and HTML are
 *    never pictures);
 *  - a header that declares a width and a height, each 1 to
 *    `PROFILE_PICTURE_MAX_SIDE` (1024) px;
 *  - exactly the key `bytes`.
 * The read is checked the same way on its way back: the `data:` URL must name
 * one of the three types and its bytes must sniff as that type.
 *
 * The bytes are never logged, never put in a prompt or a model request, and
 * never leave the machine (`main/ipc/settings-profile-picture.ts`).
 *
 * The header readers below parse metadata only; they never decode. They
 * mirror the locker's (`main/images/image-validation.ts`), which shared code
 * may not import.
 */

import { z } from "zod";

/** The largest picture stored, in bytes. The renderer's 256 x 256 JPEG is a few tens of KB. */
export const PROFILE_PICTURE_MAX_BYTES = 200 * 1024;
/** The largest side, in px, a stored picture's header may declare. */
export const PROFILE_PICTURE_MAX_SIDE = 1024;
/** The side, in px, of the square the renderer stores (Cloud's `SIDE`). */
export const PROFILE_PICTURE_SIDE = 256;
/** The JPEG quality the renderer encodes at (Cloud's 0.85). */
export const PROFILE_PICTURE_JPEG_QUALITY = 0.85;

export const PROFILE_PICTURE_MIMES = ["image/jpeg", "image/png", "image/webp"] as const;
export type ProfilePictureMime = (typeof PROFILE_PICTURE_MIMES)[number];

/** Enough bytes for the shortest header the readers walk. */
const MIN_BYTES = 24;

export interface ProfilePictureHeader {
  readonly mime: ProfilePictureMime;
  readonly width: number;
  readonly height: number;
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.byteLength < offset + signature.length) return false;
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

function ascii(text: string): number[] {
  return [...text].map((c) => c.charCodeAt(0));
}

function u16be(bytes: Uint8Array, at: number): number {
  return ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0);
}

function u16le(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8);
}

function u24le(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16);
}

function u32be(bytes: Uint8Array, at: number): number {
  return (bytes[at] ?? 0) * 0x1000000 + (((bytes[at + 1] ?? 0) << 16) | ((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0));
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

/** PNG: IHDR must be the first chunk; width and height are big-endian at 16 and 20. */
function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (!startsWith(bytes, ascii("IHDR"), 12)) return null;
  return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
}

/**
 * JPEG: walk the segment chain to the first Start-Of-Frame. SOF stores the
 * height before the width; DHT (C4), JPG (C8) and DAC (CC) sit in the C0 to
 * CF block but are not frames.
 */
function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  let offset = 2;
  while (offset + 9 <= bytes.byteLength) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xff) {
      offset += 1;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: u16be(bytes, offset + 5), width: u16be(bytes, offset + 7) };
    }
    const length = u16be(bytes, offset + 2);
    if (length < 2) return null;
    offset += 2 + length;
  }
  return null;
}

/** WebP: lossy `VP8 `, lossless `VP8L` (14-bit, minus one) or extended `VP8X` (24-bit, minus one). */
function webpSize(bytes: Uint8Array): { width: number; height: number } | null {
  const frame = 20;
  if (startsWith(bytes, ascii("VP8 "), 12)) {
    if (bytes.byteLength < frame + 10) return null;
    if (!startsWith(bytes, [0x9d, 0x01, 0x2a], frame + 3)) return null;
    return { width: u16le(bytes, frame + 6) & 0x3fff, height: u16le(bytes, frame + 8) & 0x3fff };
  }
  if (startsWith(bytes, ascii("VP8L"), 12)) {
    if (bytes.byteLength < frame + 5 || bytes[frame] !== 0x2f) return null;
    const b1 = bytes[frame + 1] ?? 0;
    const b2 = bytes[frame + 2] ?? 0;
    const b3 = bytes[frame + 3] ?? 0;
    const b4 = bytes[frame + 4] ?? 0;
    return {
      width: (b1 | ((b2 & 0x3f) << 8)) + 1,
      height: ((b2 >> 6) | (b3 << 2) | ((b4 & 0x0f) << 10)) + 1,
    };
  }
  if (startsWith(bytes, ascii("VP8X"), 12)) {
    if (bytes.byteLength < frame + 10) return null;
    return { width: u24le(bytes, frame + 4) + 1, height: u24le(bytes, frame + 7) + 1 };
  }
  return null;
}

/**
 * What `bytes` are, read from their content: the type by magic bytes and the
 * size from the header, or null for anything that is not a bounded JPEG, PNG
 * or WebP. The byte bound is checked first, so an oversized buffer costs one
 * length read and the header walk is always over a bounded buffer.
 */
export function readProfilePictureHeader(bytes: unknown): ProfilePictureHeader | null {
  if (!(bytes instanceof Uint8Array)) return null;
  if (bytes.byteLength < MIN_BYTES || bytes.byteLength > PROFILE_PICTURE_MAX_BYTES) return null;
  let mime: ProfilePictureMime;
  let size: { width: number; height: number } | null;
  if (startsWith(bytes, PNG_SIGNATURE)) {
    mime = "image/png";
    size = pngSize(bytes);
  } else if (startsWith(bytes, JPEG_SIGNATURE)) {
    mime = "image/jpeg";
    size = jpegSize(bytes);
  } else if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) {
    mime = "image/webp";
    size = webpSize(bytes);
  } else {
    return null;
  }
  if (size === null) return null;
  const inBounds = (n: number): boolean => Number.isInteger(n) && n >= 1 && n <= PROFILE_PICTURE_MAX_SIDE;
  if (!inBounds(size.width) || !inBounds(size.height)) return null;
  return { mime, width: size.width, height: size.height };
}

/** True when `bytes` are a picture the boundary accepts. */
export function isAcceptableProfilePicture(bytes: unknown): bytes is Uint8Array {
  return readProfilePictureHeader(bytes) !== null;
}

/** `setProfilePicture`'s input: the picture's bytes, and nothing else. */
export const setProfilePictureInputSchema = z
  .object({
    bytes: z.custom<Uint8Array>(isAcceptableProfilePicture, {
      message: "Not a JPEG, PNG or WebP of at most 200 KB and 1024 px a side.",
    }),
  })
  .strict();

export type SetProfilePictureInput = z.infer<typeof setProfilePictureInputSchema>;

/** `getProfilePicture`'s and `clearProfilePicture`'s input: nothing. */
export const emptyProfilePictureInputSchema = z.object({}).strict();

/** The longest `data:` URL a stored picture makes: the prefix and the base64 of 200 KB. */
export const PROFILE_PICTURE_DATA_URL_MAX_LENGTH =
  "data:image/jpeg;base64,".length + Math.ceil(PROFILE_PICTURE_MAX_BYTES / 3) * 4;

const DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

/** The bytes of a base64 string (`atob` is in main, the preload and the renderer alike). */
function base64Bytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Builds the `data:` URL the person's screens draw, from bytes already judged. */
export function profilePictureDataUrl(mime: ProfilePictureMime, base64: string): string {
  return `data:${mime};base64,${base64}`;
}

/**
 * True when a `data:` URL names one of the three types and its bytes sniff as
 * exactly that type, within the same bounds as a write.
 */
export function isProfilePictureDataUrl(value: string): boolean {
  if (value.length > PROFILE_PICTURE_DATA_URL_MAX_LENGTH) return false;
  const match = DATA_URL.exec(value);
  if (match === null) return false;
  const [, mime, base64] = match;
  if (base64 === undefined || base64.length % 4 !== 0) return false;
  let bytes: Uint8Array;
  try {
    bytes = base64Bytes(base64);
  } catch {
    return false;
  }
  return readProfilePictureHeader(bytes)?.mime === mime;
}

/** What the person's own screens show: the picture as a `data:` URL, or null for the drawn disc. */
export const profilePictureViewSchema = z
  .object({
    dataUrl: z
      .string()
      .max(PROFILE_PICTURE_DATA_URL_MAX_LENGTH)
      .refine(isProfilePictureDataUrl, { message: "Not a stored picture." }),
  })
  .strict()
  .nullable();

export type ProfilePictureView = z.infer<typeof profilePictureViewSchema>;
