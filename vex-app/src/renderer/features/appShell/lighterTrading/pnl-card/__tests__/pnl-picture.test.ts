import { describe, expect, it, vi } from "vitest";
import type { LighterPositionRow } from "../../account-model.js";
import { pnlCardFacts } from "../pnl-card-facts.js";
import {
  drawPnlPictureWith,
  PICTURE_FONTS,
  PICTURE_HEIGHT,
  PICTURE_WIDTH,
  pictureWords,
  type PictureContext,
  type PictureDeps,
  type PictureImage,
} from "../pnl-picture.js";

const READ_AT = Date.parse("2026-12-09T14:02:00.000Z");

const LONG: LighterPositionRow = {
  marketId: 1,
  symbol: "BTC",
  side: "long",
  size: "0.25",
  entryPrice: "64000",
  value: "16250",
  unrealizedPnl: "250",
  liquidationPrice: "41000",
  initialMarginFraction: 1000,
  marginMode: "isolated",
  allocatedMargin: "1600",
  fundingPaidOut: "-0.42",
  openedAt: "2026-12-09T07:42:00.000Z",
};

const facts = (position: LighterPositionRow = LONG) =>
  pnlCardFacts({ position, environment: "core", readAt: READ_AT });

/** A 2D context that records every text it is asked to draw, and when. */
function fakeContext(log: string[]): { ctx: PictureContext<PictureImage>; texts: string[] } {
  const texts: string[] = [];
  const ctx: PictureContext<PictureImage> = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textBaseline: "alphabetic",
    fillRect: () => { log.push("draw"); },
    fillText: (body) => { texts.push(body); log.push("draw"); },
    measureText: (body) => ({ width: body.length * 10 }),
    drawImage: () => { log.push("draw"); },
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => {},
    rect: () => {},
    clip: () => {},
    translate: () => {},
    scale: () => {},
  };
  return { ctx, texts };
}

function deps(log: string[], options: { fonts?: () => Promise<unknown> } = {}) {
  const { ctx, texts } = fakeContext(log);
  const image: PictureImage = { width: 720, height: 1032 };
  const sources: string[] = [];
  const value: PictureDeps<PictureImage> = {
    loadFont: vi.fn(async (font: string) => {
      await (options.fonts?.() ?? Promise.resolve());
      log.push(`font ${font}`);
      return [{}];
    }),
    loadImage: vi.fn(async (src: string) => { sources.push(src); return image; }),
    createCanvas: vi.fn((width: number, height: number) => {
      log.push(`canvas ${width}x${height}`);
      return {
        getContext: () => ctx,
        toBlob: (callback: (blob: Blob | null) => void, type: string) => {
          log.push(`blob ${type}`);
          callback(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type }));
        },
      };
    }),
  };
  return { value, texts, sources };
}

describe("pictureWords", () => {
  it("says the position, the network, its funds and the result, with the return and no amount", () => {
    const words = pictureWords(facts(), { includeAmount: false, timeZone: "UTC" });
    expect(words).toMatchObject({
      head: "LONG BTC · 10X ISOLATED",
      status: "MAINNET · REAL FUNDS · OPEN PROFIT",
      sign: "up",
      figure: "+15.6%",
      basis: "Return on margin",
      amount: null,
      host: "projectvex.ai",
    });
    expect(words.cells).toEqual([
      { label: "ENTRY", value: "64,000", sub: null },
      { label: "MARK", value: "65,000", sub: "9 Dec 2026, 14:02 UTC" },
      { label: "OPEN", value: "6 h 20 min", sub: null },
    ]);
  });

  it("carries the amount only when it is included", () => {
    expect(pictureWords(facts(), { includeAmount: true }).amount).toBe("+250.00 USDC");
  });

  it("draws no Open cell for a position Desktop did not see open", () => {
    const words = pictureWords(facts({ ...LONG, openedAt: null }), { includeAmount: false });
    expect(words.cells.map((c) => c.label)).toEqual(["ENTRY", "MARK"]);
  });

  it("says Return on initial margin for a cross position", () => {
    const words = pictureWords(facts({ ...LONG, marginMode: "cross", allocatedMargin: "0" }), { includeAmount: false });
    expect(words.basis).toBe("Return on initial margin");
    expect(words.head).toBe("LONG BTC · 10X CROSS");
  });

  it("refuses facts without the whole result", () => {
    expect(() => pictureWords(facts({ ...LONG, value: null }), { includeAmount: false })).toThrow();
    expect(() => pictureWords(facts({ ...LONG, unrealizedPnl: null }), { includeAmount: false })).toThrow();
  });
});

describe("drawPnlPicture", () => {
  it("draws nothing before every face of the picture has loaded", async () => {
    const log: string[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { value } = deps(log, { fonts: () => gate });

    const drawing = drawPnlPictureWith(facts(), { includeAmount: false }, value);
    await Promise.resolve();
    expect(log.filter((entry) => entry === "draw" || entry.startsWith("canvas"))).toEqual([]);

    release();
    await drawing;
    const firstDraw = log.findIndex((entry) => entry.startsWith("canvas"));
    const lastFont = log.map((entry) => entry.startsWith("font")).lastIndexOf(true);
    expect(lastFont).toBeGreaterThanOrEqual(0);
    expect(firstDraw).toBeGreaterThan(lastFont);
    expect(value.loadFont).toHaveBeenCalledTimes(PICTURE_FONTS.length);
  });

  it("draws 1200 x 630 PNG bytes with no amount text when the amount is left out", async () => {
    const log: string[] = [];
    const { value, texts, sources } = deps(log);
    const bytes = await drawPnlPictureWith(facts(), { includeAmount: false, timeZone: "UTC" }, value);

    expect(log).toContain(`canvas ${PICTURE_WIDTH}x${PICTURE_HEIGHT}`);
    expect(log).toContain("blob image/png");
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(sources).toEqual(["/art/kimm/field-still-wide.webp", "/art/kimm/still-rest.webp"]);
    expect(texts).toContain("+15.6%");
    expect(texts).toContain("Return on margin");
    // No amount in any unit, and never funding, margin or size.
    expect(texts.some((t) => /USD|250\.00|0\.42|1,600|0\.25/.test(t))).toBe(false);
  });

  it("draws the amount after the basis when it is included", async () => {
    const { value, texts } = deps([]);
    await drawPnlPictureWith(facts(), { includeAmount: true }, value);
    expect(texts).toContain("+250.00 USDC");
    expect(texts).toContain("Return on margin ·");
  });

  it("refuses to draw in a fallback face", async () => {
    const { value } = deps([]);
    const fallback: PictureDeps<PictureImage> = { ...value, loadFont: vi.fn(async () => []) };
    await expect(drawPnlPictureWith(facts(), { includeAmount: false }, fallback)).rejects.toThrow(/face/);
    expect(value.createCanvas).not.toHaveBeenCalled();
  });
});
