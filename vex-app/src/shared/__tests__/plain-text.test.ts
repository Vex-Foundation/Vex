import { describe, expect, it } from "vitest";
import { cleanLine, cleanText, clip, searchable } from "../plain-text.js";

const FAMILY = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";

describe("text that shows everything it holds", () => {
  it("drops controls, half characters and marks that turn the direction", () => {
    expect(cleanLine(" a\r\n\tb\u202Ec\u0000\u200B \uD800")).toBe("a bc");
    expect(cleanText("a\r\nb\u2028c\td\u2066  \n")).toBe("a\nb\nc d");
  });

  it.each([0xe0100, 0xe01ef, 0xe0041, 0x34f, 0x115f, 0x1160, 0x3164, 0xffa0, 0x2800, 0x180b, 0x2064, 0xfe00, 0xfe0e, 0xfeff])("drops U+%i", (code) => {
    const mark = String.fromCodePoint(code);
    expect(cleanLine(`o${mark}k${mark.repeat(40)}`)).toBe("ok");
    expect(cleanText(`o${mark}k${mark.repeat(40)}`)).toBe("ok");
  });

  it("keeps a style mark only where it changes the emoji before it, and in a keycap", () => {
    for (const kept of ["\u2764\uFE0F", "\u00A9\uFE0F", "1\uFE0F\u20E3", "#\uFE0F\u20E3"]) expect(cleanLine(kept)).toBe(kept);
    expect(cleanLine("\u2764\uFE0F\uFE0F\uFE0E")).toBe("\u2764\uFE0F");
    // Drawn in colour already, so the mark could only carry something.
    expect(cleanLine("\u{1F600}\uFE0F\u{1F44D}\u{1F3FD}\uFE0F")).toBe("\u{1F600}\u{1F44D}\u{1F3FD}");
    expect(cleanLine("a\uFE0F 1\uFE0F2 \u260E\uFE0E")).toBe("a 12 \u260E");
  });

  it.each([
    FAMILY,
    "\u{1F441}\uFE0F\u200D\u{1F5E8}\uFE0F",
    "\u{1F469}\u{1F3FD}\u200D\u{1F4BB}",
    "\u{1F468}\u200D\u{1F9B0}",
    "\u{1F3F3}\uFE0F\u200D\u{1F308}",
    "\u{1F926}\u{1F3FB}\u200D\u2642\uFE0F",
    "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645",
    "\u0915\u094D\u200D\u0937",
    "\u0D28\u0D4D\u200D\u0D2E",
    "\u0DC1\u0DCA\u200D\u0DBB\u0DD3",
    "\u1019\u103C\u200C\u1014",
  ])("keeps the joiner %s needs", (text) => expect(cleanLine(text)).toBe(text));

  it.each(["\u200C", "\u200D"])("drops a joiner where none is needed, %j", (joiner) => {
    for (const [left, right] of [
      ["\u0434", "\u0430"],
      ["\u6F22", "\u5B57"],
      ["\u3042", "\u3044"],
      ["\uD55C", "\uAE00"],
      ["\u03B1", "\u03B2"],
      ["a", "b"],
      ["\u0E01", "\u0E02"],
      // Digits, punctuation and spaces beside a script that joins.
      ["\u0661", "\u0662"],
      ["\u0645", "\u060C"],
      ["\u0915", "\u0964"],
      ["\u0915", " \u0915"],
      ["\u0645", "a"],
      ["\u0645", "\u{1F600}"],
      ["\u{1F1E9}", "\u{1F1EA}"],
    ])
      expect(cleanLine(`${left}${joiner}${right}`)).toBe(`${left}${right}`);
    expect(cleanLine(`${joiner}\u0645${joiner}${joiner}\u06CC${joiner}`)).toBe("\u0645\u06CC");
  });

  it("drops U+200C inside an emoji, and lets no text carry a message", () => {
    expect(cleanLine("\u{1F468}\u200C\u{1F469}")).toBe("\u{1F468}\u{1F469}");
    const cyrillic = "\u0434".repeat(126);
    const carrying = [...cyrillic].map((letter, n) => letter + (n % 3 === 0 ? "\u200C" : "\u200D")).join("");
    expect(cleanLine(carrying)).toBe(cyrillic);
    expect(cleanText(carrying)).toBe(cyrillic);
  });

  it("changes nothing the second time", () => {
    for (const text of ["a \u200B b", FAMILY, "a\n \u200D\n\u3164b", "\u2764\u200B\uFE0F\u200D\u2764"])
      for (const clean of [cleanLine, cleanText]) expect(clean(clean(text))).toBe(clean(text));
  });

  it("leaves nothing unseen in the copy that is searched", () => {
    expect(searchable(`a\u200Db\uFE0F\uFEFFc\u3164\n${FAMILY}`)).toBe("abc\n\u{1F468}\u{1F469}\u{1F467}");
    expect(searchable("\uFF50\uFF57\uFF1A")).toBe("pw:");
  });

  it("never cuts a character in half", () => expect(clip("ab\u{1F600}", 3)).toBe("ab"));

  it("stays quick on long runs", () => {
    for (const text of ["\u200D", "\u0645\u200C", "\u{1F468}\u200D", "\uFE0F", "1\uFE0F", "\u3164 "].map((part) => part.repeat(10_000))) {
      const start = performance.now();
      cleanText(text);
      cleanLine(text);
      expect(performance.now() - start).toBeLessThan(400);
    }
  });

  it("stays clean wherever it is cut", () => {
    const parts = [
      "a", " ", "\n", "1", "!", "\u0645", "\u06CC", "\u0915\u094D", "\u0434", "\u6F22", "\u200C", "\u200D", "\uFE0F", "\u20E3", "\u200B", "\uD83D",
      "\u2764", "\u{1F600}", "\u{1F3FD}", "\u{1F468}", FAMILY, "1\uFE0F\u20E3",
    ];
    // A small fixed generator, so a failure can be run again.
    let seed = 7;
    const next = (below: number): number => (seed = (seed * 48_271) % 2_147_483_647) % below;
    for (let round = 0; round < 3_000; round += 1) {
      const text = Array.from({ length: 1 + next(14) }, () => parts[next(parts.length)]).join("");
      for (const clean of [cleanLine, cleanText]) {
        const whole = clean(text);
        expect(clean(whole)).toBe(whole);
        for (let max = 0; max <= whole.length; max += 1) {
          const cut = clip(whole, max);
          expect(cut.length).toBeLessThanOrEqual(max);
          expect(clean(cut), JSON.stringify([text, max])).toBe(cut);
        }
      }
    }
  });
});
