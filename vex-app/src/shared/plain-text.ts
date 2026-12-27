/**
 * Text that shows everything it holds.
 *
 * Text can carry what nobody sees: controls, characters that turn the writing
 * direction, fillers, tags and runs of joiners that spell out other text. All
 * of it goes. What a script or an emoji needs stays: one joiner between two
 * visible characters, and a style mark right after an emoji.
 */

/** Never drawn, wherever it stands. The joiners and the two emoji style marks are judged by their place. */
const UNSEEN = /(?![\u200C\u200D\uFE0E\uFE0F])[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\p{Cs}\u2800\u{1D159}]/gu;
/** A style mark that follows no emoji, and is no part of a keycap. */
const LOOSE_STYLE = /(?<!(?![0-9#*])\p{Emoji})(?!(?<=[0-9#*])\uFE0F\u20E3)[\uFE0E\uFE0F]/gu;
/** A joiner beside a space, another joiner, the text's edge or a letter that never joins. */
const LOOSE_JOINER =
  /(?<![^\s!-~\p{Script=Latin}\u200C\u200D])[\u200C\u200D]|[\u200C\u200D](?![^\s!-~\p{Script=Latin}\u200C\u200D])/gu;

const withoutUnseen = (value: string): string =>
  value.replace(UNSEEN, "").replace(LOOSE_STYLE, "").replace(LOOSE_JOINER, "");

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
  return value.replace(UNSEEN, (found) => (/[\t-\r\u2028\u2029]/.test(found) ? found : "")).replace(/[\u200C\u200D\uFE0E\uFE0F]/g, "").normalize("NFKC");
}

/** At most `max` characters, never half of one. */
export function clip(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
}
