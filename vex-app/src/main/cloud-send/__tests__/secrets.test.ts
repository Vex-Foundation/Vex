import { describe, expect, it } from "vitest";
import { czech, french, italian, japanese, korean, portuguese, simplifiedChinese, spanish, traditionalChinese } from "viem/accounts";
import { addressHoldsSecret } from "../endpoint.js";
import { hideSecrets, holdsSecret } from "../secrets.js";

const PHRASE = "abandon ability able about above absent absorb abstract absurd abuse access accident";
const HEX = "ab12".repeat(16);
const BYTES = Array.from({ length: 64 }, (_, n) => (n * 37 + 11) % 256);
const twelve = (words: readonly string[], between = " "): string => words.slice(100, 112).join(between);

const SECRETS: Readonly<Record<string, readonly string[]>> = {
  phrases: [
    PHRASE,
    PHRASE.toUpperCase(),
    PHRASE.split(" ").map((word, n) => `${n + 1}. ${word}`).join("\n"),
    "abaco abdomen abeja abierto abogado abono aborto abrazo abrir abuelo abuso acabar",
    ...[czech, french, italian, japanese, korean, portuguese, spanish, simplifiedChinese, traditionalChinese].map((words) => twelve(words)),
    twelve(japanese, "\u3000"),
    `Mine:\n${twelve(simplifiedChinese, "")}`,
  ],
  keys: [
    `my key is 0x${HEX}`,
    HEX,
    `key_${HEX}`,
    `0x${"AB".repeat(32)}`,
    `private key: ${HEX}`,
    "coingecko 5f4dcc3b5aa765d61d8327deb882cf99",
    "a94a8fe5ccb19ba61c4c0873d391e987982fbbd3",
    HEX.replace(/.{4}(?=.)/g, "$& "),
    `my key: ${HEX.replace(/.{8}(?=.)/g, "$&-")}`,
    `be ${HEX.slice(0, 32).replace(/.{2}(?=.)/g, "$&:")}`,
    `0x${HEX.replace(/.{16}(?=.)/g, "$& ")}`,
    `[${BYTES.join(",")}]`,
    BYTES.join(", "),
    BYTES.slice(0, 32).map((byte) => `0x${byte.toString(16)}`).join(" "),
    `5${"Kb8kLf9zgWQnogidDA76Mz".repeat(3)}abcdefghijkmnopqrst`,
    `-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----`,
  ],
  tokens: [
    `sk-ant-${"a1B2".repeat(8)}`,
    `ghp_${"a1B2".repeat(9)}`,
    `github_pat_${"a1B2_".repeat(9)}`,
    `vxd_${"a1B2".repeat(10)}abc`,
    `xoxb-${"123456789012-".repeat(2)}AbCdEfGhIjKlMnOpQrStUvWx`,
    `https://hooks.slack.com/services/${"T0/B0/abc"}`,
    `${"123456789"}:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw`,
    `https://api.telegram.org/bot${"123456789"}:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw/getMe`,
    `wJalrXUtnFEMI/K7MDENG/bPxRfi${"CYEXAMPLEKEY"}`,
    `aws=wJalrXUtnFEMI/K7MDENG/bPxRfi${"CYEXAMPLEKEY"}`,
    `eyJ${"hbGciOiJI".repeat(2)}.${"eyJzdWIiOi".repeat(2)}.${"SflKxwRJSM".repeat(2)}`,
    "token=abc123def456",
    "Token: 'q8Zr-11x_kk'",
    "https://a.com/?token=abc123def",
    "https://me:hunter@example.com/",
  ],
  passwords: [
    "password: hunter",
    "Password = correct",
    "The password is hunter22",
    "The password is correcthorsebattery",
    "My wifi password hunter",
    "password for my wifi is correcthorse",
    "my password is now hunter2",
    "I changed my password to swordfish",
    "db_password=swordfish",
    "my 2fa pin 482913",
    "contrase\u00F1a: abrete",
    "Mi contrasena es sesamo",
    "clave: Kon1czyna",
    "has\u0142o: Kon1czyna!",
    "Moje haslo to koniczyna",
    "m\u1EADt kh\u1EA9u: banhmi",
    "M\u1EADt kh\u1EA9u c\u1EE7a t\u00F4i l\u00E0 banhmi",
    "\uBE44\uBC00\uBC88\uD638: \uBC14\uB098\uB098",
    "\uBE44\uBC00\uBC88\uD638\uB294 hunter\uC785\uB2C8\uB2E4",
  ],
  split: [
    `0x${"ab".repeat(10)}\uFE0F${"ab".repeat(22)}`,
    `0x${"ab".repeat(10)}\u3164${"ab".repeat(22)}`,
    `0x${"ab".repeat(10)}\u{E0101}${"ab".repeat(22)}`,
    "sk-ant-a1B2a1B2\u200Da1B2a1B2a1B2a1B2a1B2a1B2",
    "pass\u2800word: hunter",
    "\uFF50\uFF41\uFF53\uFF53\uFF57\uFF4F\uFF52\uFF44\uFF1A hunter",
  ],
};

describe.each(Object.entries(SECRETS))("%s", (_kind, all) => {
  it.each(all)("finds %s", (text) => {
    expect(holdsSecret(text)).toBe(true);
    expect(holdsSecret(`Before.\n${text}\nAfter.`)).toBe(true);
    // What is left after taking it out holds none.
    expect(holdsSecret(hideSecrets(text))).toBe(false);
  });
});

describe("ordinary text", () => {
  it.each([
    "Prefers small positions and tight stops.",
    "Follow 0x00000000219ab540356cBB839Cbe05303d7705Fa on ethereum",
    "SOL is So11111111111111111111111111111111111111112",
    "USDC on Solana is EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v, system 11111111111111111111111111111111",
    "Token: 0x00000000219ab540356cBB839Cbe05303d7705Fa.",
    "token: base:0x00000000219ab540356cBB839Cbe05303d7705Fa",
    "token=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    "Token: governance only",
    "0x0000 0000 219a b540 356c BB83 9Cbe 0530 3d77 05Fa",
    "Buy at 4000 4100 4200 4300 4400 4500 4600 4700 4800",
    "Order 9f3b2c71-55aa-4a0e-9b1c-2f2b8c1d7e10",
    "Send BTC to bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4",
    "I forgot my password last week",
    "Never share your password with anyone",
    "I keep it in my password manager.",
    "My password is safe. Next: check funding.",
    "I had to change my password, then trade again.",
    "Ayer olvid\u00E9 mi contrase\u00F1a y no pude entrar",
    "Zapomnia\u0142em has\u0142a do konta",
    "T\u00F4i qu\u00EAn m\u1EADt kh\u1EA9u r\u1ED3i",
    "\uBE44\uBC00\uBC88\uD638\uB97C \uC78A\uC5B4\uBC84\uB838\uC5B4\uC694",
    "\uC554\uD638\uD654\uD3D0 BTC\uC640 ETH\uB97C \uBCF8\uB2E4",
    "I want stable quotes here before agent tries again since kyber gave that gas estimate error",
    "https://example.com/docs/how-funding-works-on-perpetual-markets",
    "Levels: 4000, 4100, 4200, 4300 and 4400. Dates: 2026-12-27, 2027-01-03.",
    "Family: \u{1F468}\u200D\u{1F469}\u200D\u{1F467}",
  ])("leaves %s", (text) => {
    expect(holdsSecret(text)).toBe(false);
    expect(hideSecrets(text)).toBe(text);
  });

  it("loses only the secret", () => {
    expect(hideSecrets(`Words: ${PHRASE}. Yes`)).toBe("Words: [removed]. Yes");
    expect(hideSecrets("One. The password is swordfish and more")).toBe("One. The [removed] and more");
  });
});

it("stays quick on text made to slow it down", () => {
  const long = [
    "password".repeat(2_500), "password ".repeat(2_200), "abandon ".repeat(2_500), `api_key${" ".repeat(19_000)}`, "a".repeat(20_000),
    `secret${" ".repeat(50)}`.repeat(350), `eyJ${"a".repeat(19_000)}`, `eyJ${"a".repeat(12)}.`.repeat(1_200), "1 ".repeat(10_000),
    "-----BEGIN KEY-----".repeat(1_000), "://a:".repeat(4_000), "\u6F22".repeat(20_000), "a-".repeat(10_000), "x/".repeat(10_000),
    "ab ".repeat(7_000), `${"ab ".repeat(7_000)}z`, "ab abc ".repeat(3_000), "token:".repeat(3_500), "token: a1".repeat(2_500),
  ];
  for (const text of long) {
    const start = performance.now();
    hideSecrets(text);
    expect(performance.now() - start, text.slice(0, 12)).toBeLessThan(400);
  }
});

describe("addressHoldsSecret", () => {
  it.each([
    "https://mcp.example.com/s/9f3b2c71-55aa-4a0e-9b1c-2f2b8c1d7e10/mcp",
    "https://k3j4h5g6f7d8s9a0q1w2.example.com/mcp",
    "https://a.com/s/Ab3xYz9Kq12/mcp",
    "https://a.com/abcdefghijklmnopqrstuvwxyzabcd/mcp",
    "https://a.com/s/abc%31%32secret/mcp",
    "https://a.com/s/%2561%2562c123/mcp",
    "https://a.com/%zz/mcp",
    "https://a.com/s/qwrtzpsd/mcp",
    "https://a.com/s/x7k2/mcp",
    "https://a.com/mcp;key=abc",
  ])("refuses %s", (address) => expect(addressHoldsSecret(address)).toBe(true));

  it.each([
    "https://mcp.example.com/v1/sse",
    "https://mcp.example.com/",
    "https://docs.mcp.cloudflare.com/sse",
    "https://server.example.ai/@upstash/context7-mcp/mcp",
    "https://api.example.com/mcp/v2.1/streamable-http/",
    "https://gitmcp.io/openai/agents",
  ])("allows %s", (address) => expect(addressHoldsSecret(address)).toBe(false));
});
