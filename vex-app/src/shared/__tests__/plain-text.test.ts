import { describe, expect, it } from "vitest";
import { cleanLine, cleanText, clip, searchable } from "../plain-text.js";

const FAMILY = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";

describe("text that shows everything it holds", () => {
  it("drops controls, half characters and marks that turn the direction", () => {
    expect(cleanLine(" a\r\n\tb\u202Ec\u0000\u200B \uD800")).toBe("a bc");
    expect(cleanText("a\r\nb\u2028c\td\u2066  \n")).toBe("a\nb\nc d");
  });

  it.each([0xe0100, 0xe01ef, 0xe0041, 0x34f, 0x115f, 0x1160, 0x3164, 0xffa0, 0x2800, 0x180b, 0x2064, 0xfe00, 0xfeff])("drops U+%i", (code) => {
    const mark = String.fromCodePoint(code);
    expect(cleanLine(`o${mark}k${mark.repeat(40)}`)).toBe("ok");
    expect(cleanText(`o${mark}k${mark.repeat(40)}`)).toBe("ok");
  });

  it("keeps a style mark only right after an emoji or in a keycap", () => {
    for (const kept of ["\u2764\uFE0F", "\u260E\uFE0E", "1\uFE0F\u20E3", "#\uFE0F\u20E3"]) expect(cleanLine(kept)).toBe(kept);
    expect(cleanLine("\u2764\uFE0F\uFE0F\uFE0E")).toBe("\u2764\uFE0F");
    expect(cleanLine("a\uFE0F 1\uFE0F2 \uFE0E")).toBe("a 12");
  });

  it("keeps one joiner between two visible characters that join, and no run of them", () => {
    const persian = "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645";
    for (const kept of [FAMILY, persian, "\u{1F441}\uFE0F\u200D\u{1F5E8}\uFE0F"]) expect(cleanLine(kept)).toBe(kept);
    expect(cleanLine(`${"\u200C\u200D".repeat(30)}a\u200Db \u200C\u{1F468}\u200D\u200C\u{1F469}\u200D`)).toBe("ab \u{1F468}\u{1F469}");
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
});
