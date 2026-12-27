/**
 * Passwords and keys that are named as such: "password: x", "my password is x",
 * "password x", in English, Spanish, Polish, Vietnamese and Korean.
 *
 * What follows a name counts as the password unless it is a word that ordinary
 * sentences put there, so "I forgot my password last week" is left alone. When
 * in doubt it counts.
 */

import type { Found } from "./phrases.js";

/** Always a password. The `1` keeps a well-known password manager out. */
const PASSWORD = /(?<!1)(?:password|passphrase|passcode|passwd|pwd|contrase[nñ]a|has[lł][oa]|m[aậ]t\s?kh[aẩ]u)s?(?!\p{L})/giu;
/** Often something else, so only what looks like a value counts. */
const KEY =
  /(?<![\p{L}\p{N}])(?:pw|pass|api[ _-]?key|secret(?:[ _-]?(?:access[ _-]?)?key)?|client[ _-]?secret|(?:access|auth|bearer|refresh)[ _-]?token|(?:seed|recovery|secret)[ _-]?phrase|private[ _-]?key|clave(?:\s(?:privada|secreta|api))?|frase\s(?:semilla|secreta|de\srecuperaci[oó]n)|klucz(?:\s(?:prywatny|api))?|kh[oó]a\s(?:ri[eê]ng|b[ií]\sm[aậ]t)|c[uụ]m\st[uừ]\skh[oô]i\sph[uụ]c)(?![\p{L}\p{N}])/giu;
const KOREAN = /비밀\s?번호|비번|패스워드|암호(?!화)|개인\s?키|비밀\s?키|시드\s?(?:구문|문구)|복구\s?(?:구문|문구)/gu;
const PIN = /(?<![\p{L}\p{N}])(?:pin(?:\s?code)?|otp|cvv|2fa|passcode)(?!\p{L})[^\d\n]{0,12}\d{4,8}(?!\d)/giu;

/** How far after its name a password is looked for. */
const REACH = 120;

const DIRECT = /^["'\u2019`)\]]*\s{0,20}(?:[:=]+|->)\s{0,20}["'`]?(\S+)/u;
const LINKED =
  /^(?:\s{1,3}[\p{L}\p{N}_'-]+){0,4}?(?:\s{0,3}[:=]|\s{1,3}(?:is|was|to|es|era|jest|brzmi|l[aà]))\s{1,3}["'`\u201C]?(\S+)/iu;
const NEXT = /^["'\u2019`)\]]*\s{1,20}["'`\u201C]?(\S+)/u;
const VALUE = /^(?:\s{1,3}(?:is|es|jest|l[aà]))?\s{1,3}(?=\S*\d)(?=\S*[a-z])\S{6,}/iu;
const KOREAN_VALUE = /^[^\n]{0,12}?(?<![!-~])[!-~]{4,}/u;

/** Words that follow "password" in ordinary sentences. */
const ORDINARY: ReadonlySet<string> = new Set(
  (
    // English
    "a about after again all also an and any anymore anyone anywhere app are as at be because been before being but by can cannot " +
    "change changed changes check could did do does during else empty every field file first for forever forgotten from generator " +
    "going had has have hint how i if in incorrect into is it its just last later leaked long lost manager managers may more must " +
    "need needs never new next no not now of off often on once one only or page policy policies prompt protected protection " +
    "random required requirements reset resets rotation safe same saved screen secure should since so something somewhere still " +
    "stolen stored strong than that the their them then there these they this to today tomorrow too twice until used using very " +
    "was we weak week were what when where which while who why will with without works would wrong yesterday yet you your " +
    // Spanish
    "al ayer con cuando de del el en es esta está fue la las lo los me mi muy no nueva olvidada para pero por porque que se segura " +
    "si sin su un una y ya " +
    // Polish
    "ale albo bo bez bo być czy dla do gdy i jak jest już ma mi na nie nowe od oraz po przez się są silne słabe to w we wczoraj z za ze zostało że " +
    // Vietnamese
    "bị bởi các cho có của cũ đã để đó được hôm không khi là mà mới này nên nhưng ở rồi sẽ tôi trên từ và vào với"
  ).split(" "),
);

const isOrdinary = (token: string): boolean => {
  const word = token.replace(/[^\p{L}\p{N}]+$/u, "").toLowerCase();
  return word === "" ? !/[^\s.,;:!?)\]"'-]/.test(token) : ORDINARY.has(word);
};
/** Letters with digits or signs inside, as no ordinary word has. */
const isMixed = (token: string): boolean => {
  const word = token.replace(/^["'(]+|["'),.;:!?]+$/g, "");
  return word.length >= 5 && /\p{L}/u.test(word) && /[\d!@#$%^&*]/.test(word);
};

/** Where the password after a name ends, or null when there is none. */
function endOfPassword(rest: string): number | null {
  const direct = DIRECT.exec(rest);
  if (direct !== null) return direct[0].length;
  for (const shape of [LINKED, NEXT]) {
    const match = shape.exec(rest);
    if (match?.[1] !== undefined && !isOrdinary(match[1])) return match[0].length;
  }
  for (const { 0: token, index } of (rest.split("\n", 1)[0] ?? "").matchAll(/\S+/g)) if (isMixed(token)) return index + token.length;
  return null;
}

/** The names and what follows them, in order. */
export function findNamed(text: string): Found[] {
  const found: Found[] = [];
  const search = (names: RegExp, end: (rest: string) => number | null): void => {
    for (const { 0: name, index } of text.matchAll(names)) {
      const from = index + name.length;
      const length = end(text.slice(from, from + REACH));
      if (length === null) continue;
      // The whole of a value that is longer than the reach.
      const tail = /^\S*/.exec(length === REACH ? text.slice(from + length) : "")?.[0].length ?? 0;
      found.push({ start: index, end: from + length + tail });
    }
  };
  search(PASSWORD, endOfPassword);
  search(KEY, (rest) => {
    const direct = DIRECT.exec(rest);
    if (direct?.[1] !== undefined && direct[1].length >= 4) return direct[0].length;
    return VALUE.exec(rest)?.[0].length ?? null;
  });
  search(KOREAN, (rest) => DIRECT.exec(rest)?.[0].length ?? KOREAN_VALUE.exec(rest)?.[0].length ?? null);
  search(PIN, () => 0);
  return found.sort((a, b) => a.start - b.start);
}
