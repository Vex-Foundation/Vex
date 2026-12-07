/**
 * OpenAI-compatible presets and the custom address rule.
 *
 * The rule: `https` anywhere; plain `http` only to `localhost` or `127.0.0.1`,
 * spelled exactly; no userinfo; no query or fragment. The tricks below are the
 * ones that make an address READ as local while connecting elsewhere.
 */

import { describe, expect, it } from "vitest";

import {
  checkBaseUrl,
  isAllowedBaseUrl,
} from "@vex-agent/inference/openai-compatible/base-url.js";
import {
  OPENAI_COMPATIBLE_PRESET_IDS,
  getOpenAICompatiblePreset,
  isOpenAICompatiblePresetId,
  listOpenAICompatiblePresets,
} from "@vex-agent/inference/openai-compatible/presets.js";

describe("checkBaseUrl: accepted", () => {
  it.each([
    ["https://api.openai.com/v1", "https://api.openai.com/v1", false],
    ["https://API.OpenAI.com/v1/", "https://api.openai.com/v1", false],
    ["  https://example.org/openai/v1//  ", "https://example.org/openai/v1", false],
    ["https://10.0.0.5:8443/v1", "https://10.0.0.5:8443/v1", false],
    ["http://localhost:11434/v1", "http://localhost:11434/v1", true],
    ["http://LOCALHOST:1234/v1", "http://localhost:1234/v1", true],
    ["http://127.0.0.1:8080/v1", "http://127.0.0.1:8080/v1", true],
    ["http://localhost/v1", "http://localhost/v1", true],
    ["https://localhost:8443/v1", "https://localhost:8443/v1", true],
  ])("%s", (input, url, loopback) => {
    expect(checkBaseUrl(input)).toEqual({ ok: true, url, loopback });
  });
});

describe("checkBaseUrl: plain http off this machine is refused", () => {
  it.each([
    "http://api.openai.com/v1",
    "http://localhost.evil.com/v1",
    "http://localhost.evil.com:11434/v1",
    "http://evil-localhost/v1",
    "http://localhost./v1",
    "http://127.0.0.1.nip.io/v1",
    "http://127.1/v1",
    "http://0x7f.0.0.1/v1",
    "http://2130706433/v1",
    "http://0.0.0.0:11434/v1",
    "http://[::1]:11434/v1",
    "http://192.168.1.10:11434/v1",
    "http://127.0.0.2/v1",
  ])("%s", (input) => {
    expect(checkBaseUrl(input)).toEqual({ ok: false, reason: "http_not_loopback" });
  });
});

describe("checkBaseUrl: userinfo tricks are refused on every scheme", () => {
  it.each([
    "http://localhost@evil.com/v1",
    "http://localhost:11434@evil.com/v1",
    "http://evil.com@localhost/v1",
    "http://user:pass@localhost:11434/v1",
    "https://api.openai.com@evil.com/v1",
    "https://user:sk-secret@api.openai.com/v1",
    "https://@api.openai.com/v1",
  ])("%s", (input) => {
    expect(checkBaseUrl(input)).toEqual({ ok: false, reason: "userinfo" });
  });
});

describe("checkBaseUrl: other refusals", () => {
  it("refuses an empty address", () => {
    expect(checkBaseUrl("   ")).toEqual({ ok: false, reason: "empty" });
  });

  it("refuses schemes other than http and https", () => {
    for (const input of ["ftp://localhost/v1", "file:///etc/passwd", "ws://localhost:11434/v1", "javascript:alert(1)"]) {
      expect(checkBaseUrl(input).ok).toBe(false);
    }
    expect(checkBaseUrl("ftp://localhost/v1")).toEqual({ ok: false, reason: "unsupported_scheme" });
  });

  it("refuses a query string or fragment", () => {
    expect(checkBaseUrl("https://api.openai.com/v1?key=sk-1")).toEqual({ ok: false, reason: "query_or_fragment" });
    expect(checkBaseUrl("https://api.openai.com/v1#x")).toEqual({ ok: false, reason: "query_or_fragment" });
  });

  it("refuses whitespace, control characters and backslashes inside the address", () => {
    for (const input of ["http://local host/v1", "http://localhost\t/v1", "http:\\\\localhost\\v1", "http://localhost\u0000.evil.com/v1"]) {
      expect(checkBaseUrl(input)).toEqual({ ok: false, reason: "malformed" });
    }
  });

  it("refuses a relative or unparseable address", () => {
    expect(checkBaseUrl("localhost:11434/v1").ok).toBe(false);
    expect(checkBaseUrl("/v1")).toEqual({ ok: false, reason: "malformed" });
  });

  it("refuses an absurdly long address", () => {
    expect(checkBaseUrl(`https://example.org/${"a".repeat(3000)}`)).toEqual({ ok: false, reason: "too_long" });
  });

  it("isAllowedBaseUrl agrees with checkBaseUrl", () => {
    expect(isAllowedBaseUrl("http://localhost:11434/v1")).toBe(true);
    expect(isAllowedBaseUrl("http://localhost.evil.com/v1")).toBe(false);
  });
});

describe("presets", () => {
  it("offers exactly the planned presets, in order", () => {
    expect(OPENAI_COMPATIBLE_PRESET_IDS).toEqual([
      "openai", "deepseek", "groq", "mistral", "xai", "ollama", "lmstudio", "custom",
    ]);
    expect(listOpenAICompatiblePresets().map((p) => p.id)).toEqual([...OPENAI_COMPATIBLE_PRESET_IDS]);
  });

  it("every preset base URL passes the custom address rule, unchanged", () => {
    for (const preset of listOpenAICompatiblePresets()) {
      if (preset.baseUrl === null) continue;
      expect(checkBaseUrl(preset.baseUrl)).toMatchObject({ ok: true, url: preset.baseUrl });
    }
  });

  it("only the local servers use plain http, and only on localhost", () => {
    for (const preset of listOpenAICompatiblePresets()) {
      if (preset.baseUrl === null) continue;
      if (preset.baseUrl.startsWith("http://")) {
        expect(preset.local).toBe(true);
        expect(new URL(preset.baseUrl).hostname).toBe("localhost");
      }
    }
    expect(getOpenAICompatiblePreset("ollama").baseUrl).toBe("http://localhost:11434/v1");
    expect(getOpenAICompatiblePreset("lmstudio").baseUrl).toBe("http://localhost:1234/v1");
  });

  it("hosted presets need a key; local and custom ones do not insist", () => {
    for (const id of ["openai", "deepseek", "groq", "mistral", "xai"] as const) {
      expect(getOpenAICompatiblePreset(id).keyRequirement).toBe("required");
      expect(getOpenAICompatiblePreset(id).local).toBe(false);
    }
    for (const id of ["ollama", "lmstudio", "custom"] as const) {
      expect(getOpenAICompatiblePreset(id).keyRequirement).toBe("optional");
    }
  });

  it("only Custom has no fixed address", () => {
    for (const preset of listOpenAICompatiblePresets()) {
      expect(preset.baseUrl === null).toBe(preset.id === "custom");
    }
  });

  it("carries each endpoint's quirks", () => {
    expect(getOpenAICompatiblePreset("openai").maxTokensField).toBe("max_completion_tokens");
    expect(getOpenAICompatiblePreset("deepseek").structuredOutput).toBe("json_object");
    expect(getOpenAICompatiblePreset("custom").maxTokensField).toBe("max_tokens");
    expect(getOpenAICompatiblePreset("openai").streamIncludeUsage).toBe(true);
    expect(getOpenAICompatiblePreset("mistral").streamIncludeUsage).toBe(false);
    expect(getOpenAICompatiblePreset("custom").streamIncludeUsage).toBe(false);
    for (const preset of listOpenAICompatiblePresets()) {
      expect(["max_tokens", "max_completion_tokens"]).toContain(preset.maxTokensField);
      expect(["json_schema", "json_object"]).toContain(preset.structuredOutput);
      expect(typeof preset.extraBody).toBe("object");
    }
  });

  it("recognises preset ids and nothing else", () => {
    expect(isOpenAICompatiblePresetId("groq")).toBe(true);
    expect(isOpenAICompatiblePresetId("openrouter")).toBe(false);
    expect(isOpenAICompatiblePresetId(42)).toBe(false);
  });
});
