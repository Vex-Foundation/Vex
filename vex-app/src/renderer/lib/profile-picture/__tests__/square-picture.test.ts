/**
 * The crop Settings > Profile > Picture stores: the largest centred square of
 * the chosen picture, scaled to 256 (VEX Cloud's `squareJpeg`, PLAN D47).
 */

import { describe, expect, it } from "vitest";
import { centreSquareCrop, jpegDataUrl } from "../square-picture.js";

describe("centreSquareCrop", () => {
  it("cuts the centre square of a landscape picture", () => {
    expect(centreSquareCrop(4000, 3000)).toEqual({ sx: 500, sy: 0, sSide: 3000, dx: 0, dy: 0, dSide: 256 });
  });

  it("cuts the centre square of a portrait picture", () => {
    expect(centreSquareCrop(1080, 1920)).toEqual({ sx: 0, sy: 420, sSide: 1080, dx: 0, dy: 0, dSide: 256 });
  });

  it("keeps a square whole and only scales it", () => {
    expect(centreSquareCrop(512, 512)).toEqual({ sx: 0, sy: 0, sSide: 512, dx: 0, dy: 0, dSide: 256 });
  });

  it("scales a small picture up to the stored side", () => {
    expect(centreSquareCrop(40, 30)).toEqual({ sx: 5, sy: 0, sSide: 30, dx: 0, dy: 0, dSide: 256 });
  });

  it("centres an odd margin on the half pixel", () => {
    expect(centreSquareCrop(301, 200)).toEqual({ sx: 50.5, sy: 0, sSide: 200, dx: 0, dy: 0, dSide: 256 });
  });

  it("takes another side when asked", () => {
    expect(centreSquareCrop(200, 100, 64).dSide).toBe(64);
  });

  it.each([
    [0, 100],
    [100, 0],
    [-1, 100],
    [Number.NaN, 100],
    [Number.POSITIVE_INFINITY, 100],
  ])("refuses a %s x %s picture", (width, height) => {
    expect(() => centreSquareCrop(width, height)).toThrow(RangeError);
  });
});

describe("jpegDataUrl", () => {
  it("writes the bytes as a JPEG data URL", () => {
    expect(jpegDataUrl(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("data:image/jpeg;base64,/9j/4A==");
  });

  it("keeps every byte of a square larger than one chunk", () => {
    const bytes = new Uint8Array(0x8000 * 2 + 7).map((_, at) => at % 251);
    const url = jpegDataUrl(bytes);
    const decoded = Uint8Array.from(atob(url.slice("data:image/jpeg;base64,".length)), (char) => char.charCodeAt(0));
    expect(Array.from(decoded)).toEqual(Array.from(bytes));
  });
});
