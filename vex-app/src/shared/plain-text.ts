/**
 * Text that shows everything it holds.
 *
 * Text can carry what nobody sees: controls, characters that turn the writing
 * direction, fillers, tags and runs of joiners that spell out other text. All
 * of it goes. What the eye can tell stays: one joiner inside an emoji or between
 * two letters of a script that needs it, and the style mark that colours an emoji.
 */

/** Never drawn, wherever it stands. The joiners and the emoji style mark are judged by their place. */
const UNSEEN = /(?![\u200C\u200D\uFE0F])[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\p{Cs}\u2800\u{1D159}]/gu;
/** An emoji style mark that changes nothing: only one right after a character drawn as text by default, or in a keycap, does. */
const LOOSE_STYLE =
  /(?<!(?![0-9#*]|\p{Emoji_Presentation})\p{Emoji})(?!(?<=[0-9#*])\uFE0F\u20E3)\uFE0F/gu;
/** A letter or mark of a script whose spelling needs joiners. */
const JOINING =
  "(?=[\\p{L}\\p{M}])[\\p{scx=Arabic}\\p{scx=Syriac}\\p{scx=Mongolian}\\p{scx=Nko}\\p{scx=Mandaic}\\p{scx=Devanagari}\\p{scx=Bengali}\\p{scx=Gurmukhi}\\p{scx=Gujarati}\\p{scx=Oriya}\\p{scx=Tamil}\\p{scx=Telugu}\\p{scx=Kannada}\\p{scx=Malayalam}\\p{scx=Sinhala}\\p{scx=Khmer}\\p{scx=Myanmar}\\p{scx=Tibetan}]";
/** Every joiner but a single one between two such letters, or a single U+200D between two parts of an emoji. */
const LOOSE_JOINER = new RegExp(
  `(?!(?<=${JOINING})[\\u200C\\u200D]${JOINING})` +
    "(?!(?<=\\p{Extended_Pictographic}[\\uFE0F\\u{1F3FB}-\\u{1F3FF}]?)\\u200D\\p{Extended_Pictographic})" +
    "[\\u200C\\u200D]",
  "gu",
);

const withoutLoose = (value: string): string => value.replace(LOOSE_STYLE, "").replace(LOOSE_JOINER, "");
const withoutUnseen = (value: string): string => withoutLoose(value.replace(UNSEEN, ""));

/** One plain line. */
export function cleanLine(value: string): string {
  return withoutUnseen(value.replace(/[^\S\uFEFF]/g, " ")).replace(/ {2,}/g, " ").trim();
}

/** Plain text that keeps its line breaks. */
export function cleanText(value: string): string {
  const spaced = value.replace(/\r\n?|[\p{Zl}\p{Zp}]/gu, "\n").replace(/[^\S\n\uFEFF]/g, " ");
  return spaced.split("\n").map((line) => withoutUnseen(line).trimEnd()).join("\n").trim();
}

/** Only for searching: nothing unseen is left to split a word, and wide or styled letters are plain ones. */
export function searchable(value: string): string {
  return value.replace(UNSEEN, (found) => (/[\t-\r\u2028\u2029]/.test(found) ? found : "")).replace(/[\u200C\u200D\uFE0F]/g, "").normalize("NFKC");
}

/** At most `max` characters of cleaned text, never half of one, and still clean: what the cut leaves loose goes too. */
export function clip(value: string, max: number): string {
  return value.length <= max ? value : withoutLoose(value.slice(0, max).replace(/[\uD800-\uDBFF]$/, "")).trimEnd();
}
