/**
 * THE PnL PICTURE: 1200 x 630, drawn on a 2D canvas in the renderer (VEX
 * Cloud draws the same layout on its server, `position-card-og.ts`, #107).
 *
 * The layout is Cloud's: the head with the vx mark and the position, the
 * network, its funds and the result in words, the signed return large in the
 * gain or loss ink, what the return is on (with the amount only when it is
 * included), the entry, the mark with its date and time and how long it is
 * open in three cells, and the foot with the site; Kimm's rest still on the
 * field of letters in the right column.
 *
 * Without "Include the amount" no amount in any unit exists anywhere in it:
 * not in the words, not in a cell. Funding, margin and size are never drawn.
 * Every word is `pnl-card-words.ts`'s and every figure the facts'; a card
 * without the whole result (`canDrawPicture`) has no picture.
 *
 * NOTHING IS DRAWN BEFORE THE FACES LOAD: Be Vietnam Pro and Roboto Mono are
 * awaited through the font set first, so a picture never ships in a fallback
 * face. Kimm's two files are loaded from the app's own origin, so the canvas
 * stays clean and `toBlob` may read it.
 */

import { VX_PATH } from "../../../../components/common/VexMark.js";
import { KIMM_FILES } from "../../../../components/vex/kimm/kimm-assets.js";
import { canDrawPicture, type PnlCardFacts } from "./pnl-card-facts.js";
import {
  headFacets,
  openFor,
  PICTURE_HOST,
  PNL_CARD_WORDS,
  PNL_PICTURE_WORDS,
  priceText,
  returnText,
  signedAmount,
  signOf,
  type FigureSign,
} from "./pnl-card-words.js";

export const PICTURE_WIDTH = 1200;
export const PICTURE_HEIGHT = 630;

const SANS = '"Be Vietnam Pro"';
const MONO = '"Roboto Mono"';

/** The H3 tokens as hex: the page, the ink, the muted ink, the rule. */
const PAGE = "#020205";
const INK = "#f3f5f9";
const MUTED = "#808693";
const RULE = "rgba(255, 255, 255, 0.14)";
/** The app's gain and loss inks (`--color-h3-gain`, `--color-h3-loss`). */
const SIGN_INK: Readonly<Record<FigureSign, string>> = { up: "#83d494", down: "#ff887c", flat: INK };

/** Content from 48 to 832, her column from 880, the foot from 516 (Cloud's geometry). */
const L = { x: 48, right: 832, col: 880, foot: 516 } as const;
const ROOM = L.right - L.x;
const DOT = " · ";

/** The faces the picture is set in, each as the font set loads it. */
export const PICTURE_FONTS: readonly string[] = [
  `600 144px ${SANS}`,
  `400 24px ${SANS}`,
  `400 30px ${MONO}`,
];

export interface PictureOptions {
  readonly includeAmount: boolean;
  /** The zone the mark's time is printed in; the reader's own when undefined. */
  readonly timeZone?: string;
}

/** Every word and figure the picture prints, before any geometry. */
export interface PictureWords {
  readonly head: string;
  readonly status: string;
  readonly sign: FigureSign;
  readonly figure: string;
  readonly basis: string;
  /** "+250.00 USDC"; null when the amount is left out. */
  readonly amount: string | null;
  readonly cells: readonly { readonly label: string; readonly value: string; readonly sub: string | null }[];
  readonly host: string;
  readonly product: string;
}

const caps = (text: string) => text.toLocaleUpperCase("en-US");

/** The mark's date and time: "9 Dec 2026, 14:02 UTC". */
function stamp(at: number, timeZone?: string): string {
  const part = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      timeZoneName: "short",
      ...(timeZone === undefined ? {} : { timeZone }),
    }).formatToParts(at).map((p) => [p.type, p.value]),
  );
  return `${part.day} ${part.month} ${part.year}, ${part.hour}:${part.minute} ${part.timeZoneName}`;
}

/** The picture's words. Throws for facts without the whole result: no picture prints part of one. */
export function pictureWords(facts: PnlCardFacts, options: PictureOptions): PictureWords {
  if (!canDrawPicture(facts) || facts.mark === null || facts.pnl === null || facts.returnFraction === null || facts.basis === null) {
    throw new Error("pictureWords: a position without its whole result has no picture");
  }
  const figure = returnText(facts.returnFraction);
  const sign = signOf(figure);
  const [head, terms] = headFacets(facts);
  const opened = facts.openedAt === null ? null : openFor(facts.openedAt, facts.asOf);
  return {
    head: caps([head, terms].filter((part): part is string => part !== null).join(DOT)),
    status: caps([PNL_PICTURE_WORDS.network, PNL_PICTURE_WORDS.funds, PNL_PICTURE_WORDS.result[sign]].join(DOT)),
    sign,
    figure,
    basis: PNL_CARD_WORDS.basis[facts.basis],
    amount: options.includeAmount ? `${signedAmount(facts.pnl)} ${facts.unit}` : null,
    cells: [
      { label: caps(PNL_CARD_WORDS.entry), value: facts.entryPrice === null ? "--" : priceText(facts.entryPrice), sub: null },
      { label: caps(PNL_CARD_WORDS.mark), value: priceText(facts.mark.price), sub: stamp(facts.mark.at, options.timeZone) },
      ...(opened === null ? [] : [{ label: caps(PNL_PICTURE_WORDS.open), value: opened, sub: null }]),
    ],
    host: PICTURE_HOST,
    product: PNL_PICTURE_WORDS.product,
  };
}

/** An image the picture draws: a loaded element, or a test's stand-in. */
export interface PictureImage {
  readonly width: number;
  readonly height: number;
}

/**
 * The 2D context calls the picture makes, over its own image type: a real
 * canvas's context with loaded images, or a test's recording fake.
 */
export interface PictureContext<I extends PictureImage> {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  font: string;
  textBaseline: CanvasTextBaseline;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { readonly width: number };
  drawImage(image: I, dx: number, dy: number, dw: number, dh: number): void;
  save(): void;
  restore(): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  /** Absent in a fake without paths; the vx mark is then left out. */
  readonly fill?: (path: Path2D) => void;
}

export interface PictureImages<I extends PictureImage> {
  readonly field: I;
  readonly still: I;
}

type Ctx = PictureContext<PictureImage>;

function setText(ctx: Ctx, size: number, family: string, weight: 400 | 600 = 400): void {
  ctx.font = `${weight} ${size}px ${family}`;
}

function text(ctx: Ctx, body: string, x: number, baseline: number, fill = INK): void {
  ctx.fillStyle = fill;
  ctx.fillText(body, x, baseline);
}

function hline(ctx: Ctx, x1: number, x2: number, y: number): void {
  ctx.beginPath();
  ctx.moveTo(x1, y + 0.5);
  ctx.lineTo(x2, y + 0.5);
  ctx.stroke();
}

function vline(ctx: Ctx, x: number, y1: number, y2: number): void {
  ctx.beginPath();
  ctx.moveTo(x + 0.5, y1);
  ctx.lineTo(x + 0.5, y2);
  ctx.stroke();
}

/** Draws `image` to cover the box, centred; the caller's clip crops what overflows. */
function cover<I extends PictureImage>(ctx: PictureContext<I>, image: I, x: number, y: number, w: number, h: number): void {
  const scale = Math.max(w / image.width, h / image.height);
  const dw = image.width * scale;
  const dh = image.height * scale;
  ctx.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

/** Paints the picture's words onto a 1200 x 630 context. */
export function paintPicture<I extends PictureImage>(
  ctx: PictureContext<I>,
  w: PictureWords,
  images: PictureImages<I>,
): void {
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = PAGE;
  ctx.fillRect(0, 0, PICTURE_WIDTH, PICTURE_HEIGHT);
  ctx.strokeStyle = RULE;
  ctx.lineWidth = 1;

  // Her column: the field of letters, her rest still centred, top at 24,
  // cut by the foot's rule; a rule on its left.
  const colWidth = PICTURE_WIDTH - L.col;
  ctx.save();
  ctx.beginPath();
  ctx.rect(L.col, 0, colWidth, L.foot);
  ctx.clip();
  cover(ctx, images.field, L.col, 0, colWidth, L.foot);
  const stillWidth = 416;
  const stillHeight = (stillWidth * images.still.height) / images.still.width;
  ctx.drawImage(images.still, L.col + (colWidth - stillWidth) / 2, 24, stillWidth, stillHeight);
  ctx.restore();
  vline(ctx, L.col, 0, L.foot);

  // Head, baseline 66: the vx mark 48 wide, a hairline, the position.
  const markWidth = 48;
  const markHeight = (markWidth * 658) / 824;
  if (typeof Path2D === "function" && ctx.fill !== undefined) {
    ctx.save();
    ctx.translate(L.x, 66 - markHeight + 2);
    ctx.scale(markWidth / 824, markWidth / 824);
    ctx.fillStyle = INK;
    ctx.fill(new Path2D(VX_PATH));
    ctx.restore();
  }
  vline(ctx, L.x + markWidth + 16, 66 - markHeight - 2, 70);
  setText(ctx, 24, SANS, 600);
  text(ctx, w.head, L.x + markWidth + 32, 66);

  // Status, baseline 126: the network, its funds and the result in words.
  setText(ctx, 30, SANS, 600);
  text(ctx, w.status, L.x, 126);

  // The figure, baseline 262, in its sign's ink: 144 down to 96 for a wide value.
  let size = 144;
  setText(ctx, size, SANS, 600);
  while (size > 96 && ctx.measureText(w.figure).width > ROOM) {
    size -= 4;
    setText(ctx, size, SANS, 600);
  }
  text(ctx, w.figure, L.x - 4, 262, SIGN_INK[w.sign]);

  // What the return is on, baseline 304; the amount after it only when included.
  setText(ctx, 24, SANS);
  const basis = w.amount === null ? w.basis : `${w.basis}${DOT.trimEnd()}`;
  text(ctx, basis, L.x, 304);
  if (w.amount !== null) {
    const after = ctx.measureText(basis).width + 10;
    setText(ctx, 26, MONO);
    text(ctx, w.amount, L.x + after, 304);
  }

  // Cells, 392 to 500: equal cells with 1px edges.
  const top = 392;
  const bottom = 500;
  const cell = ROOM / 3;
  hline(ctx, L.x, L.x + cell * w.cells.length, top);
  hline(ctx, L.x, L.x + cell * w.cells.length, bottom);
  for (let i = 0; i <= w.cells.length; i += 1) vline(ctx, L.x + cell * i, top, bottom);
  w.cells.forEach((c, i) => {
    const x = L.x + cell * i + 20;
    setText(ctx, 16, SANS);
    text(ctx, c.label, x, top + 30, MUTED);
    setText(ctx, 30, MONO);
    text(ctx, c.value, x, top + 70);
    if (c.sub !== null) {
      setText(ctx, 16, MONO);
      text(ctx, c.sub, x, top + 94);
    }
  });

  // Foot, 516 to 630, the full width under a rule: the site and its line.
  hline(ctx, 0, PICTURE_WIDTH, L.foot);
  setText(ctx, 34, MONO);
  text(ctx, w.host, L.x, 574);
  const hostWidth = ctx.measureText(w.host).width;
  setText(ctx, 22, SANS);
  text(ctx, w.product, L.x + hostWidth + 28, 574);
}

/** What drawing needs from the page: the font set, the two images, a canvas. */
export interface PictureDeps<I extends PictureImage> {
  readonly loadFont: (font: string) => Promise<unknown>;
  readonly loadImage: (src: string) => Promise<I>;
  readonly createCanvas: (width: number, height: number) => {
    readonly getContext: () => PictureContext<I> | null;
    readonly toBlob: (callback: (blob: Blob | null) => void, type: string) => void;
  };
}

function browserDeps(): PictureDeps<HTMLImageElement> {
  return {
    loadFont: (font) => document.fonts.load(font),
    loadImage: (src) =>
      new Promise((resolve, reject) => {
        const image = new Image();
        image.decoding = "async";
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error("picture image failed to load"));
        image.src = src;
      }),
    createCanvas: (width, height) => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      return {
        getContext: () => canvas.getContext("2d"),
        toBlob: (callback, type) => canvas.toBlob(callback, type),
      };
    },
  };
}

/** The served path of a Kimm file under the renderer's public root. */
const served = (file: string) => `/${file}`;

/**
 * Draws the picture and answers its PNG bytes. Rejects when a face or one of
 * Kimm's files cannot be loaded or the canvas cannot be read: no picture is
 * better than one in the wrong face or without her.
 */
export function drawPnlPicture(facts: PnlCardFacts, options: PictureOptions): Promise<Uint8Array> {
  return drawPnlPictureWith(facts, options, browserDeps());
}

/** `drawPnlPicture` over given page parts: the seam tests draw through. */
export async function drawPnlPictureWith<I extends PictureImage>(
  facts: PnlCardFacts,
  options: PictureOptions,
  deps: PictureDeps<I>,
): Promise<Uint8Array> {
  const words = pictureWords(facts, options);
  const faces = await Promise.all(PICTURE_FONTS.map((font) => deps.loadFont(font)));
  if (faces.some((loaded) => Array.isArray(loaded) && loaded.length === 0)) {
    throw new Error("drawPnlPicture: a face of the picture did not load");
  }
  const [field, still] = await Promise.all([
    deps.loadImage(served(KIMM_FILES.field.wide)),
    deps.loadImage(served(KIMM_FILES.stills.rest)),
  ]);
  const canvas = deps.createCanvas(PICTURE_WIDTH, PICTURE_HEIGHT);
  const ctx = canvas.getContext();
  if (ctx === null) throw new Error("drawPnlPicture: no 2D context");
  paintPicture(ctx, words, { field, still });
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (blob === null) throw new Error("drawPnlPicture: the canvas gave no PNG");
  return new Uint8Array(await blob.arrayBuffer());
}
