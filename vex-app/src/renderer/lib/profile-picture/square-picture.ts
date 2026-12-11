/**
 * The picture the person chose, cut to what is stored: the centre square of
 * the file, scaled to 256 x 256 and encoded as a JPEG at 0.85, as VEX Cloud
 * does (`ProfilePicture.tsx`'s `squareJpeg`, PLAN D47).
 *
 * `centreSquareCrop` is the geometry alone, pure and unit-tested. `squareJpeg`
 * runs it through the browser's own decoder and canvas, so nothing new is
 * packaged and no file ever leaves the renderer undecoded: main only ever
 * receives the encoded square, and judges it again by content.
 */

import { PROFILE_PICTURE_JPEG_QUALITY, PROFILE_PICTURE_SIDE } from "@shared/schemas/profile-picture.js";

/** `drawImage`'s nine numbers: the source square, then the target square. */
export interface SquareCrop {
  readonly sx: number;
  readonly sy: number;
  readonly sSide: number;
  readonly dx: number;
  readonly dy: number;
  readonly dSide: number;
}

/**
 * The largest centred square of a `width` x `height` picture, scaled to
 * `side`. A side of zero or less, or a size that is not finite, has no
 * square and throws.
 */
export function centreSquareCrop(width: number, height: number, side: number = PROFILE_PICTURE_SIDE): SquareCrop {
  if (!(Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 && side > 0)) {
    throw new RangeError("A picture needs a width and a height above zero.");
  }
  const sSide = Math.min(width, height);
  return { sx: (width - sSide) / 2, sy: (height - sSide) / 2, sSide, dx: 0, dy: 0, dSide: side };
}

/**
 * The centre square of a picked picture, scaled to 256 and encoded as JPEG at
 * 0.85. Rejects when the file is no picture the browser can decode, or when
 * the canvas cannot encode.
 */
export async function squareJpeg(file: Blob): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(file);
  let crop: SquareCrop;
  try {
    crop = centreSquareCrop(bitmap.width, bitmap.height);
  } catch (cause) {
    bitmap.close();
    throw cause;
  }
  const canvas = document.createElement("canvas");
  canvas.width = crop.dSide;
  canvas.height = crop.dSide;
  const context = canvas.getContext("2d");
  if (context === null) {
    bitmap.close();
    throw new Error("no 2d canvas");
  }
  context.drawImage(bitmap, crop.sx, crop.sy, crop.sSide, crop.sSide, crop.dx, crop.dy, crop.dSide, crop.dSide);
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (encoded) => (encoded === null ? reject(new Error("no JPEG encoder")) : resolve(encoded)),
      "image/jpeg",
      PROFILE_PICTURE_JPEG_QUALITY,
    ),
  );
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * A cut square as a `data:` URL, for the circle to draw before it is stored
 * (the "Personalize Vex" dialog's preview). The page's CSP allows `data:`
 * pictures only, so no object URL is made. Built in chunks, so a large file
 * never overflows the argument list.
 */
export function jpegDataUrl(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = "";
  for (let at = 0; at < bytes.length; at += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(at, at + CHUNK));
  }
  return `data:image/jpeg;base64,${btoa(binary)}`;
}
