import { describe, expect, it } from "vitest";
import { addressHoldsSecret, cleanLine, cleanText, clip, hideSecrets, holdsSecret } from "../text.js";

const PHRASE = "abandon ability able about above absent absorb abstract absurd abuse access accident";

describe("holdsSecret", () => {
  it.each([
    PHRASE,
    PHRASE.toUpperCase(),
    PHRASE.split(" ").map((word, n) => `${n + 1}. ${word}`).join("\n"),
    `my key is 0x${"ab12".repeat(16)}`,
    "ab12".repeat(16),
    "private key: " + "ab12".repeat(16),
    `sk-ant-${"a1B2".repeat(8)}`,
    `ghp_${"a1B2".repeat(9)}`,
    `vxd_${"a1B2".repeat(10)}abc`,
    "password: hunter22",
    "The password is hunter22",
    `5${"Kb8kLf9zgWQnogidDA76Mz".repeat(3)}abcdefghijkmnopqrst`,
    `eyJ${"hbGciOiJI".repeat(2)}.${"eyJzdWIiOi".repeat(2)}.${"SflKxwRJSM".repeat(2)}`,
    `sk-ant-a1B2a1B2\u200Da1B2a1B2a1B2a1B2a1B2a1B2`,
  ])("finds %s", (text) => expect(holdsSecret(text)).toBe(true));

  it.each([
    "Prefers small positions and tight stops.",
    "Follow 0x00000000219ab540356cBB839Cbe05303d7705Fa on ethereum",
    "SOL is So11111111111111111111111111111111111111112",
    "Never share your password with anyone",
    "I want stable quotes here before agent tries again since kyber gave that gas estimate error",
    "https://example.com/docs/how-funding-works-on-perpetual-markets",
    "Family: \u{1F468}\u200D\u{1F469}\u200D\u{1F467}",
  ])("leaves %s", (text) => expect(holdsSecret(text)).toBe(false));

  it("takes only the secret out", () => {
    expect(hideSecrets(`Words: ${PHRASE}. Yes`)).toBe("Words: [removed]. Yes");
  });
});

describe("addressHoldsSecret", () => {
  it("sees a sign-in hidden in the path or the host", () => {
    expect(addressHoldsSecret("https://mcp.example.com/s/9f3b2c71-55aa-4a0e-9b1c-2f2b8c1d7e10/mcp")).toBe(true);
    expect(addressHoldsSecret("https://k3j4h5g6f7d8s9a0q1w2.example.com/mcp")).toBe(true);
    expect(addressHoldsSecret("https://mcp.example.com/v1/sse")).toBe(false);
  });
});

describe("plain text", () => {
  it("drops what cannot be seen and keeps lines only where they belong", () => {
    expect(cleanLine(" a\r\n\tb\u202Ec\u0000\u200B \uD800")).toBe("a bc");
    expect(cleanText("a\r\nb\u2028c\td\u2066")).toBe("a\nb\nc d");
    expect(cleanLine(cleanLine("a \u200B b"))).toBe(cleanLine("a \u200B b"));
  });

  it("never cuts a character in half", () => expect(clip("ab\u{1F600}", 3)).toBe("ab"));
});
