import { describe, expect, it } from "vitest";
import {
  isBoundedPngBytes,
  PICTURE_PNG_MAX_BYTES,
  pictureSaveInputSchema,
  pictureSaveResultSchema,
  pngDeclaredSize,
} from "../pictures.js";

function png(width = 1200, height = 630, length = 64): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

describe("picture save contract", () => {
  it("accepts a bounded PNG and reads the size its IHDR declares", () => {
    expect(isBoundedPngBytes(png())).toBe(true);
    expect(pngDeclaredSize(png())).toEqual({ width: 1200, height: 630 });
    expect(isBoundedPngBytes(png(1200, 630, PICTURE_PNG_MAX_BYTES))).toBe(true);
  });

  it("refuses what is not a bounded PNG", () => {
    expect(isBoundedPngBytes(png(1200, 630, PICTURE_PNG_MAX_BYTES + 1))).toBe(false);
    expect(isBoundedPngBytes(png(0, 630))).toBe(false);
    expect(isBoundedPngBytes(png(4097, 630))).toBe(false);
    expect(isBoundedPngBytes(png().slice(0, 20))).toBe(false);
    const jpeg = png();
    jpeg.set([0xff, 0xd8, 0xff], 0);
    expect(isBoundedPngBytes(jpeg)).toBe(false);
    const noIhdr = png();
    noIhdr.set([0x49, 0x44, 0x41, 0x54], 12);
    expect(isBoundedPngBytes(noIhdr)).toBe(false);
    expect(isBoundedPngBytes(Array.from(png()))).toBe(false);
    expect(isBoundedPngBytes("iVBORw0KGgo=")).toBe(false);
  });

  it.each([
    ["vex-btc-long-position.png", true],
    ["vex-1000pepe-short-position.png", true],
    ["vex-.png", false],
    ["../vex-btc.png", false],
    ["vex-btc/long.png", false],
    ["vex-btc.png.exe", false],
    ["VEX-BTC.png", false],
    ["card.png", false],
  ])("takes %s as a suggested name: %s", (suggestedName, accepted) => {
    expect(pictureSaveInputSchema.safeParse({ bytes: png(), suggestedName }).success).toBe(accepted);
  });

  it("takes no other key, so no path can ride along", () => {
    expect(pictureSaveInputSchema.safeParse({ bytes: png(), suggestedName: "vex-btc.png", path: "/tmp/x.png" }).success).toBe(false);
  });

  it("answers saved or cancelled and nothing else", () => {
    expect(pictureSaveResultSchema.safeParse({ outcome: "saved" }).success).toBe(true);
    expect(pictureSaveResultSchema.safeParse({ outcome: "cancelled" }).success).toBe(true);
    expect(pictureSaveResultSchema.safeParse({ outcome: "saved", path: "/tmp/x.png" }).success).toBe(false);
  });
});
