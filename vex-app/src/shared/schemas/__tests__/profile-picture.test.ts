/**
 * The profile picture contract: bytes are judged by their content and header,
 * never by a name, within 200 KB and 1024 px a side, and the read's `data:`
 * URL must carry bytes of the type it names.
 */

import { describe, expect, it } from "vitest";
import {
  isProfilePictureDataUrl,
  PROFILE_PICTURE_DATA_URL_MAX_LENGTH,
  PROFILE_PICTURE_MAX_BYTES,
  PROFILE_PICTURE_MAX_SIDE,
  profilePictureViewSchema,
  readProfilePictureHeader,
  setProfilePictureInputSchema,
} from "../profile-picture.js";

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));

function sized(head: readonly number[], length: number): Uint8Array {
  const bytes = new Uint8Array(Math.max(length, head.length));
  bytes.set(head);
  return bytes;
}

function png(width = 256, height = 256, length = 64): Uint8Array {
  const bytes = sized([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, ...ascii("IHDR")], length);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/** SOI, an APP0 of 16, then SOF0 with height before width. */
function jpeg(width = 256, height = 256, length = 64, marker = 0xc0): Uint8Array {
  const head = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...ascii("JFIF"), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const bytes = sized(head, length);
  const sof = head.length;
  bytes.set([0xff, marker, 0x00, 0x11, 0x08], sof);
  const view = new DataView(bytes.buffer);
  view.setUint16(sof + 5, height);
  view.setUint16(sof + 7, width);
  return bytes;
}

function webpVp8x(width = 256, height = 256): Uint8Array {
  const bytes = sized([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP"), ...ascii("VP8X")], 64);
  const w = width - 1;
  const h = height - 1;
  bytes.set([w & 0xff, (w >> 8) & 0xff, (w >> 16) & 0xff, h & 0xff, (h >> 8) & 0xff, (h >> 16) & 0xff], 24);
  return bytes;
}

function webpVp8(width = 256, height = 256): Uint8Array {
  const bytes = sized([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP"), ...ascii("VP8 ")], 64);
  bytes.set([0x9d, 0x01, 0x2a], 23);
  const view = new DataView(bytes.buffer);
  view.setUint16(26, width, true);
  view.setUint16(28, height, true);
  return bytes;
}

function webpVp8l(width = 256, height = 256): Uint8Array {
  const bytes = sized([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP"), ...ascii("VP8L")], 64);
  const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  bytes[20] = 0x2f;
  new DataView(bytes.buffer).setUint32(21, packed, true);
  return bytes;
}

function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

describe("readProfilePictureHeader: type by magic bytes, size by header", () => {
  it.each([
    ["a PNG", png(300, 200), { mime: "image/png", width: 300, height: 200 }],
    ["a JPEG (SOF stores height first)", jpeg(300, 200), { mime: "image/jpeg", width: 300, height: 200 }],
    ["a progressive JPEG (SOF2)", jpeg(64, 48, 64, 0xc2), { mime: "image/jpeg", width: 64, height: 48 }],
    ["an extended WebP", webpVp8x(300, 200), { mime: "image/webp", width: 300, height: 200 }],
    ["a lossy WebP", webpVp8(300, 200), { mime: "image/webp", width: 300, height: 200 }],
    ["a lossless WebP", webpVp8l(300, 200), { mime: "image/webp", width: 300, height: 200 }],
  ])("reads %s", (_case, bytes, expected) => {
    expect(readProfilePictureHeader(bytes)).toEqual(expected);
  });

  it("accepts 1024 a side and the 200 KB cap exactly", () => {
    expect(readProfilePictureHeader(png(PROFILE_PICTURE_MAX_SIDE, PROFILE_PICTURE_MAX_SIDE))).not.toBeNull();
    expect(readProfilePictureHeader(jpeg(256, 256, PROFILE_PICTURE_MAX_BYTES))).not.toBeNull();
  });

  it.each([
    ["one byte over 200 KB", jpeg(256, 256, PROFILE_PICTURE_MAX_BYTES + 1)],
    ["a side over 1024 (PNG)", png(1025, 256)],
    ["a side over 1024 (JPEG)", jpeg(256, 1025)],
    ["a side over 1024 (WebP)", webpVp8x(2048, 256)],
    ["a zero side", png(0, 256)],
    ["a GIF", sized(ascii("GIF89a"), 64)],
    ["an SVG", new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg">${" ".repeat(40)}</svg>`)],
    ["HTML", new TextEncoder().encode(`<!doctype html><html><body>${" ".repeat(40)}</body></html>`)],
    ["a RIFF that is not WebP", sized([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WAVE")], 64)],
    ["a PNG signature without IHDR", (() => { const b = png(); b.set(ascii("IDAT"), 12); return b; })()],
    ["a JPEG with no frame", sized([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], 64)],
    ["a JPEG with a zero segment length", sized([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00], 64)],
    ["too few bytes", png().slice(0, 20)],
    ["no bytes", new Uint8Array(0)],
  ])("refuses %s", (_case, bytes) => {
    expect(readProfilePictureHeader(bytes)).toBeNull();
  });

  it("refuses anything that is not a Uint8Array", () => {
    expect(readProfilePictureHeader(Array.from(png()))).toBeNull();
    expect(readProfilePictureHeader(base64(png()))).toBeNull();
    expect(readProfilePictureHeader(null)).toBeNull();
    expect(readProfilePictureHeader(png().buffer)).toBeNull();
  });
});

describe("setProfilePictureInputSchema", () => {
  it("accepts exactly { bytes } of an acceptable picture", () => {
    expect(setProfilePictureInputSchema.safeParse({ bytes: jpeg() }).success).toBe(true);
  });

  it.each([
    ["an extra key", { bytes: jpeg(), mime: "image/jpeg" }],
    ["a path", { bytes: jpeg(), path: "/tmp/me.jpg" }],
    ["no bytes", {}],
    ["bytes that are not a picture", { bytes: new Uint8Array(64) }],
    ["base64 instead of bytes", { bytes: base64(jpeg()) }],
  ])("refuses %s", (_case, input) => {
    expect(setProfilePictureInputSchema.safeParse(input).success).toBe(false);
  });
});

describe("profilePictureViewSchema", () => {
  it("accepts null and a data URL whose bytes are the type it names", () => {
    expect(profilePictureViewSchema.safeParse(null).success).toBe(true);
    for (const [mime, bytes] of [["image/jpeg", jpeg()], ["image/png", png()], ["image/webp", webpVp8x()]] as const) {
      const dataUrl = `data:${mime};base64,${base64(bytes)}`;
      expect(isProfilePictureDataUrl(dataUrl)).toBe(true);
      expect(profilePictureViewSchema.safeParse({ dataUrl }).success).toBe(true);
    }
  });

  it.each([
    ["a type that does not match the bytes", `data:image/png;base64,${base64(jpeg())}`],
    ["an SVG data URL", `data:image/svg+xml;base64,${base64(new TextEncoder().encode("<svg></svg>"))}`],
    ["a remote URL", "https://example.com/me.jpg"],
    ["a blob URL", "blob:vex://app/1234"],
    ["broken base64", "data:image/jpeg;base64,/9j/4AA"],
    ["bytes that are not a picture", `data:image/jpeg;base64,${base64(new Uint8Array(64))}`],
    ["a URL over the length cap", `data:image/jpeg;base64,${"A".repeat(PROFILE_PICTURE_DATA_URL_MAX_LENGTH)}`],
  ])("refuses %s", (_case, dataUrl) => {
    expect(profilePictureViewSchema.safeParse({ dataUrl }).success).toBe(false);
  });

  it("refuses an extra key", () => {
    const dataUrl = `data:image/jpeg;base64,${base64(jpeg())}`;
    expect(profilePictureViewSchema.safeParse({ dataUrl, bytes: jpeg() }).success).toBe(false);
  });
});
