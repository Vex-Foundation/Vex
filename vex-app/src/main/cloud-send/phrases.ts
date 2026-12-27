/** Recovery phrases, in every language they are made in. */

import {
  czech,
  english,
  french,
  italian,
  japanese,
  korean,
  portuguese,
  simplifiedChinese,
  spanish,
  traditionalChinese,
} from "viem/accounts";

/** The shortest phrase there is. */
const MIN_WORDS = 12;

/** Without case or accents, as people often type them. */
const plain = (word: string): string => word.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

const WORDS: ReadonlySet<string> = new Set(
  [czech, english, french, italian, japanese, korean, portuguese, simplifiedChinese, spanish, traditionalChinese]
    .flat()
    .map(plain),
);

export interface Found {
  readonly start: number;
  readonly end: number;
}

/** Twelve or more phrase words in a row, whatever numbers or commas stand between them. */
export function findPhrases(text: string): Found[] {
  const found: Found[] = [];
  let run: { start: number; end: number; words: number } | null = null;
  const close = (): void => {
    if (run !== null && run.words >= MIN_WORDS) found.push({ start: run.start, end: run.end });
    run = null;
  };
  for (const { 0: word, index } of text.matchAll(/[\p{L}\p{M}]+/gu)) {
    if (!WORDS.has(plain(word))) {
      close();
      continue;
    }
    const end = index + word.length;
    run = run === null ? { start: index, end, words: 1 } : { start: run.start, end, words: run.words + 1 };
  }
  close();
  // Chinese is often written without spaces: a line that is nothing but as many characters as a phrase has.
  for (const { 0: line, index } of text.matchAll(/^[^\p{L}\n]*\p{Script=Han}{12,24}[^\p{L}\n]*$/gmu)) {
    const words = line.match(/\p{L}/gu) ?? [];
    if (words.length % 3 === 0 && words.every((word) => WORDS.has(plain(word)))) found.push({ start: index, end: index + line.length });
  }
  return found.sort((a, b) => a.start - b.start);
}
