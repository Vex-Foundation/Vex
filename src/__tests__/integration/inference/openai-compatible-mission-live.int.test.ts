/**
 * LIVE: a mission setup turn and a compaction summary on the user's own
 * (OpenAI-compatible) provider, through the engine. Skipped unless
 * `VEX_OPENAI_COMPAT_LIVE=1`: hosted presets spend real credit, so it never
 * runs in CI or in the default integration suite.
 *
 * Run once per preset (the owner supplies the key and the model), with the
 * usual integration setup (isolated PostgreSQL, `EMBEDDING_BASE_URL`):
 *
 *   AGENT_PROVIDER=openai-compatible AGENT_PROVIDER_PRESET=groq \
 *     GROQ_API_KEY=... AGENT_MODEL=llama-3.3-70b-versatile \
 *     VEX_OPENAI_COMPAT_LIVE=1 pnpm test:integration \
 *     src/__tests__/integration/inference/openai-compatible-mission-live.int.test.ts
 *
 *   (Ollama: AGENT_PROVIDER_PRESET=ollama AGENT_MODEL=qwen3:8b
 *    AGENT_MODEL_CONTEXT_WINDOW=32768, no key, `ollama serve` running.)
 *
 * The other half of the check is manual: run a mission in the app on the
 * same preset and export it through the Studio MCP.
 *
 * What it proves:
 *  1. the registry resolves the user's own provider for the configured preset;
 *  2. a live mission setup turn runs through the engine's tool loop on it:
 *     the model calls the draft tool, the draft gains fields, and every
 *     request is logged under `openai-compatible`, its cost `NULL` (unknown)
 *     exactly when the bundled table does not price the model;
 *  3. a live compaction summary runs on the registry's background provider
 *     for this preset and passes the summary validator.
 *
 * No retry: a failed paid call is reported, never resent. The key is never
 * printed.
 */

import { beforeAll, describe, expect, it } from "vitest";

import { query } from "@vex-agent/db/client.js";
import * as missionsRepo from "@vex-agent/db/repos/missions.js";
import { callSummaryLLM } from "@vex-agent/engine/compaction/summary-call.js";
import { validateSummaryOutput } from "@vex-agent/engine/compaction/summary-validation.js";
import { processMissionSetupTurn } from "@vex-agent/engine/core/runner/setup-turn.js";
import { createMissionDraft } from "@vex-agent/engine/mission/setup.js";
import { isInferenceConfigured, loadEnvConfig } from "@vex-agent/inference/config.js";
import { createProviderFromEnv, resetProvider, resolveProvider } from "@vex-agent/inference/registry.js";
import type { ProviderMessage } from "@vex-agent/inference/types.js";
import { makeSession, resetDb } from "../setup/fixtures.js";

const LIVE = process.env.VEX_OPENAI_COMPAT_LIVE === "1";

/** A setup turn can take several model rounds; a local model is slow. */
const LIVE_TIMEOUT_MS = 300_000;

function log(line: string): void {
  process.stderr.write(`[openai-compat-mission-live] ${line}\n`);
}

describe.skipIf(!LIVE)("OpenAI-compatible provider, live mission and compaction", { retry: 0 }, () => {
  beforeAll(async () => {
    await resetDb();
    resetProvider();
    const env = loadEnvConfig();
    if (env.agentProvider !== "openai-compatible" || !isInferenceConfigured()) {
      throw new Error(
        "VEX_OPENAI_COMPAT_LIVE=1 needs AGENT_PROVIDER=openai-compatible, AGENT_PROVIDER_PRESET, the preset's key and AGENT_MODEL",
      );
    }
  });

  it("resolves the user's own provider for the preset", { timeout: LIVE_TIMEOUT_MS }, async () => {
    const provider = await resolveProvider();
    expect(provider?.id).toBe("openai-compatible");
    log(`provider ${provider?.displayName ?? "none"} model ${loadEnvConfig().agentModel ?? "?"}`);
  });

  it("runs a live mission setup turn through the engine", { timeout: LIVE_TIMEOUT_MS }, async () => {
    const provider = await resolveProvider();
    if (provider === null) throw new Error("no provider resolved");
    const model = loadEnvConfig().agentModel ?? "";
    const priced = (await provider.describeModel(model))?.price != null;

    const sessionId = await makeSession();
    const draft = await createMissionDraft(sessionId);

    const result = await processMissionSetupTurn(
      sessionId,
      "Set up a mission: title 'Live provider check', goal 'Hold 10 USDC on Base and report the balance once'. " +
        "Save what you can to the draft now with the draft tool; do not start anything.",
    );
    log(`setup turn: tools=${result.toolCallsMade} status=${result.missionStatus ?? "?"} text=${JSON.stringify(result.text?.slice(0, 120) ?? null)}`);
    expect(result.toolCallsMade).toBeGreaterThanOrEqual(1);

    const mission = await missionsRepo.getMission(draft.missionId);
    log(`draft: title=${JSON.stringify(mission?.title ?? null)} goal=${JSON.stringify(mission?.goal ?? null)}`);
    expect(mission?.title !== null || mission?.goal !== null).toBe(true);

    const rows = await query<{ provider: string | null; cost: string | null }>(
      "SELECT provider, cost FROM usage_log WHERE session_id = $1",
      [sessionId],
    );
    expect(rows.rows.length).toBeGreaterThanOrEqual(1);
    for (const row of rows.rows) {
      expect(row.provider).toBe("openai-compatible");
      // Unknown is NULL, never a 0 that reads as free.
      if (priced) expect(row.cost).not.toBeNull();
      else expect(row.cost).toBeNull();
    }
  });

  it("runs a live compaction summary on the registry's background provider", { timeout: LIVE_TIMEOUT_MS }, async () => {
    const sessionId = await makeSession();
    const prefix: ProviderMessage[] = [
      { role: "user", content: "I want to keep my SOL and only trade small amounts of USDC on Base." },
      { role: "assistant", content: "Understood: SOL stays put, and trades use small USDC amounts on Base." },
      { role: "user", content: "Also, never bridge without asking me first." },
      { role: "assistant", content: "Noted. I will ask before any bridge." },
    ];

    const call = await callSummaryLLM(
      { preparationId: 0, sessionId, frozenSummary: null, prefix },
      async () => createProviderFromEnv(),
    );

    log(`summary on ${call.model ?? "unknown model"}: cost=${call.costUsd ?? "unpriced"} len=${call.rawSummary.length}`);
    expect(call.model).toBe(loadEnvConfig().agentModel);
    expect(validateSummaryOutput(call.rawSummary).ok).toBe(true);
  });
});
