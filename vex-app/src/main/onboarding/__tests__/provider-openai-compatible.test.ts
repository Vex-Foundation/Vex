/**
 * The user's own (OpenAI-compatible) provider: what the writer puts in the
 * vault and on disk, what the state probe reports, and that the renderer-safe
 * preset table and address rule in `shared` match the engine's.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import { writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkBaseUrl } from "@vex-agent/inference/openai-compatible/base-url.js";
import { listOpenAICompatiblePresets as listEnginePresets } from "@vex-agent/inference/openai-compatible/presets.js";
import { OPENAI_COMPATIBLE_KEY_ENV } from "@vex-lib/secret-keys.js";
import {
  OPENAI_COMPATIBLE_KEY_NAMES,
  checkOpenAICompatibleBaseUrl,
  listOpenAICompatiblePresets,
} from "@shared/schemas/provider.js";

const sessionMocks = vi.hoisted(() => ({
  writeUnlockedSecrets: vi.fn(),
  getUnlockedSecretPresence: vi.fn(),
}));

vi.mock("../../logger/index.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("../../secrets/session.js", () => ({
  writeUnlockedSecrets: sessionMocks.writeUnlockedSecrets,
  getUnlockedSecretPresence: sessionMocks.getUnlockedSecretPresence,
}));

const { writeProvider } = await import("../provider-writer.js");
const { probeProvider } = await import("../provider-state.js");
const { readDotenvFileValue } = await import("@vex-lib/dotenv.js");

let tmpDir = "";
let envFile = "";
const KEY = "sk-proj-SECRET-value";

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "vex-provider-oac-"));
  envFile = path.join(tmpDir, ".env");
  sessionMocks.writeUnlockedSecrets.mockReset();
  sessionMocks.writeUnlockedSecrets.mockResolvedValue({ ok: true, data: undefined });
  sessionMocks.getUnlockedSecretPresence.mockReset();
  delete process.env.AGENT_BASE_URL;
  delete process.env.AGENT_MODEL_CONTEXT_WINDOW;
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
  delete process.env.AGENT_BASE_URL;
  delete process.env.AGENT_MODEL_CONTEXT_WINDOW;
});

describe("writeProvider for an OpenAI-compatible preset", () => {
  it("stores the key in the vault under the preset's own name, never in .env", async () => {
    writeFileSync(envFile, "AGENT_PROVIDER=openrouter\nOPENROUTER_ENDPOINT_TAG=anthropic/2\n", { mode: 0o600 });
    const result = await writeProvider(
      { provider: "openai-compatible", preset: "openai", apiKey: KEY, model: "gpt-5" },
      { envFile },
    );
    expect(result).toEqual({
      ok: true,
      data: { fieldsWritten: ["OPENAI_API_KEY", "AGENT_MODEL", "AGENT_PROVIDER", "AGENT_PROVIDER_PRESET"] },
    });
    expect(sessionMocks.writeUnlockedSecrets).toHaveBeenCalledWith({ OPENAI_API_KEY: KEY });
    expect(readDotenvFileValue("AGENT_PROVIDER", envFile)).toBe("openai-compatible");
    expect(readDotenvFileValue("AGENT_PROVIDER_PRESET", envFile)).toBe("openai");
    expect(readDotenvFileValue("AGENT_MODEL", envFile)).toBe("gpt-5");
    expect(readDotenvFileValue("AGENT_BASE_URL", envFile)).toBeNull();
    // Left for a switch back to OpenRouter.
    expect(readDotenvFileValue("OPENROUTER_ENDPOINT_TAG", envFile)).toBe("anthropic/2");
    expect(await fs.readFile(envFile, "utf8")).not.toContain(KEY);
  });

  it("keeps the stored key when none is supplied", async () => {
    const result = await writeProvider(
      { provider: "openai-compatible", preset: "ollama", model: "qwen3:8b", contextWindow: 32_768 },
      { envFile },
    );
    expect(result.ok).toBe(true);
    expect(sessionMocks.writeUnlockedSecrets).not.toHaveBeenCalled();
    expect(readDotenvFileValue("AGENT_MODEL_CONTEXT_WINDOW", envFile)).toBe("32768");
  });

  it("writes a Custom address normalised, and removes a stale address and window elsewhere", async () => {
    await writeProvider(
      {
        provider: "openai-compatible",
        preset: "custom",
        baseUrl: "HTTPS://LLM.example.com/v1/",
        model: "my-model",
        contextWindow: 65_536,
      },
      { envFile },
    );
    expect(readDotenvFileValue("AGENT_BASE_URL", envFile)).toBe("https://llm.example.com/v1");

    process.env.AGENT_BASE_URL = "https://llm.example.com/v1";
    process.env.AGENT_MODEL_CONTEXT_WINDOW = "65536";
    const result = await writeProvider(
      { provider: "openai-compatible", preset: "groq", model: "llama-3.3-70b-versatile" },
      { envFile },
    );
    expect(result.ok).toBe(true);
    expect(readDotenvFileValue("AGENT_BASE_URL", envFile)).toBeNull();
    expect(readDotenvFileValue("AGENT_MODEL_CONTEXT_WINDOW", envFile)).toBeNull();
    expect(process.env.AGENT_BASE_URL).toBeUndefined();
    expect(process.env.AGENT_MODEL_CONTEXT_WINDOW).toBeUndefined();
  });

  it("writes nothing when the vault refuses the key", async () => {
    sessionMocks.writeUnlockedSecrets.mockResolvedValue({
      ok: false,
      error: { code: "wallet.keystore_locked", domain: "wallet", message: "locked", retryable: true, userActionable: true, redacted: true },
    });
    const result = await writeProvider(
      { provider: "openai-compatible", preset: "groq", apiKey: KEY, model: "m" },
      { envFile },
    );
    expect(result.ok).toBe(false);
    await expect(fs.readFile(envFile, "utf8")).rejects.toThrow();
  });
});

describe("probeProvider under an OpenAI-compatible provider", () => {
  function presence(secrets: Record<string, boolean>): void {
    sessionMocks.getUnlockedSecretPresence.mockReturnValue({ vaultConfigured: true, unlocked: true, secrets });
  }

  it("is configured for a hosted preset only with its own key stored", async () => {
    writeFileSync(envFile, "AGENT_PROVIDER=openai-compatible\nAGENT_PROVIDER_PRESET=groq\nAGENT_MODEL=m\n", { mode: 0o600 });
    presence({ OPENAI_API_KEY: true });
    await expect(probeProvider(envFile)).resolves.toMatchObject({ configured: false, keyStored: false });
    presence({ GROQ_API_KEY: true });
    await expect(probeProvider(envFile)).resolves.toEqual({
      configured: true,
      name: "openai-compatible",
      modelLabel: "m",
      endpointTag: null,
      preset: "groq",
      baseUrl: "https://api.groq.com/openai/v1",
      contextWindow: null,
      keyStored: true,
    });
  });

  it("is configured for a local preset with no key, and reports the window", async () => {
    writeFileSync(
      envFile,
      "AGENT_PROVIDER=openai-compatible\nAGENT_PROVIDER_PRESET=ollama\nAGENT_MODEL=qwen3:8b\nAGENT_MODEL_CONTEXT_WINDOW=32768\n",
      { mode: 0o600 },
    );
    presence({});
    await expect(probeProvider(envFile)).resolves.toMatchObject({
      configured: true,
      preset: "ollama",
      baseUrl: "http://localhost:11434/v1",
      contextWindow: 32_768,
    });
  });

  it("is not configured for Custom with an address the rule refuses", async () => {
    writeFileSync(
      envFile,
      "AGENT_PROVIDER=openai-compatible\nAGENT_PROVIDER_PRESET=custom\nAGENT_MODEL=m\nAGENT_BASE_URL=http://example.com/v1\n",
      { mode: 0o600 },
    );
    presence({});
    await expect(probeProvider(envFile)).resolves.toMatchObject({ configured: false, baseUrl: null });
  });

  it("is not configured with an unknown preset", async () => {
    writeFileSync(envFile, "AGENT_PROVIDER=openai-compatible\nAGENT_PROVIDER_PRESET=anthropic\nAGENT_MODEL=m\n", { mode: 0o600 });
    presence({});
    await expect(probeProvider(envFile)).resolves.toMatchObject({ configured: false, preset: null });
  });
});

describe("the shared preset table and address rule match the engine's", () => {
  it("has the same presets, names, addresses, key rules and suggestions", () => {
    const pick = (p: {
      id: string;
      displayName: string;
      baseUrl: string | null;
      keyRequirement: string;
      local: boolean;
      suggestedModels: readonly string[];
    }) => ({
      id: p.id,
      displayName: p.displayName,
      baseUrl: p.baseUrl,
      keyRequirement: p.keyRequirement,
      local: p.local,
      suggestedModels: [...p.suggestedModels],
    });
    expect(listOpenAICompatiblePresets().map(pick)).toEqual(listEnginePresets().map(pick));
    expect(OPENAI_COMPATIBLE_KEY_NAMES).toEqual(OPENAI_COMPATIBLE_KEY_ENV);
  });

  it.each([
    "https://api.example.com/v1",
    "https://api.example.com/v1/",
    "HTTP://LOCALHOST:11434/v1",
    "http://127.0.0.1:1234/v1",
    "http://localhost.evil.com/v1",
    "http://localhost./v1",
    "http://127.1/v1",
    "http://0x7f.1/v1",
    "http://[::1]:8080/v1",
    "http://localhost@evil.com/v1",
    "https://user:pass@example.com",
    "https://example.com/v1?x=1",
    "https://example.com/v1#frag",
    "ftp://example.com",
    "not a url",
    "",
    "https://exa mple.com",
  ])("agrees on %j", (input) => {
    expect(checkOpenAICompatibleBaseUrl(input)).toEqual(checkBaseUrl(input));
  });
});
