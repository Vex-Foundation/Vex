/**
 * LIVE: the sealed provider seam against the REAL backend the environment
 * selects. Skipped unless `VEX_INFERENCE_LIVE=1`: every case spends real
 * credit, so it never runs in CI or in the default integration suite.
 *
 * Run once per backend (the owner supplies the credential and the model):
 *
 *   AGENT_PROVIDER=openrouter OPENROUTER_API_KEY=... AGENT_MODEL=... \
 *     pnpm test:inference:live
 *   AGENT_PROVIDER=vexcloud VEX_CLOUD_SESSION_TOKEN=... AGENT_MODEL=... \
 *     pnpm test:inference:live
 *
 * The integration setup (isolated PostgreSQL, `EMBEDDING_BASE_URL`) is needed
 * too, as for every `*.int.test.ts`. A mission is then run in the app on each
 * backend; that half of the check is manual.
 *
 * What it proves, through the provider contract only:
 *  1. the registry resolves the selected backend, and the provider describes
 *     the configured model (window, price or unpriced, tool support);
 *  2. a live agent turn runs end to end through the engine and records a
 *     usage row under the selected backend;
 *  3. a live compaction summary call runs on the background provider the
 *     registry builds fresh, with the session's routing applied, and returns
 *     a summary the validator accepts.
 *
 * Each case makes at most ONE paid request per inference it needs, and the
 * file sets no retry: a failed paid call is reported, never resent.
 */

import { beforeAll, describe, expect, it } from "vitest";

import { createProviderFromEnv, resetProvider, resolveProvider } from "@vex-agent/inference/registry.js";
import { isInferenceConfigured, loadEnvConfig } from "@vex-agent/inference/config.js";
import { processAgentTurn } from "@vex-agent/engine/core/runner/agent.js";
import { callSummaryLLM } from "@vex-agent/engine/compaction/summary-call.js";
import { validateSummaryOutput } from "@vex-agent/engine/compaction/summary-validation.js";
import { getStats } from "@vex-agent/db/repos/usage.js";
import type { ProviderMessage } from "@vex-agent/inference/types.js";
import { makeSession, resetDb } from "../setup/fixtures.js";

const LIVE = process.env.VEX_INFERENCE_LIVE === "1";

/** Live calls are slow; a stuck one still fails instead of hanging the run. */
const LIVE_TIMEOUT_MS = 180_000;

function log(line: string): void {
  process.stderr.write(`[inference-live] ${line}\n`);
}

describe.skipIf(!LIVE)("provider seam, live", { retry: 0 }, () => {
  beforeAll(async () => {
    await resetDb();
    resetProvider();
    if (!isInferenceConfigured()) {
      throw new Error(
        "VEX_INFERENCE_LIVE=1 needs AGENT_PROVIDER, its credential and AGENT_MODEL in the environment",
      );
    }
  });

  it("resolves the selected backend and describes its model", { timeout: LIVE_TIMEOUT_MS }, async () => {
    const env = loadEnvConfig();
    const provider = await resolveProvider();
    expect(provider).not.toBeNull();
    if (provider === null) return;

    expect(provider.id).toBe(env.agentProvider ?? "openrouter");
    const config = await provider.loadConfig();
    expect(config).not.toBeNull();
    expect(config?.provider).toBe(provider.id);

    const info = await provider.describeModel(env.agentModel ?? "");
    log(
      `${provider.displayName} ${env.agentModel}: window=${info?.contextWindow ?? "unknown"} ` +
        `price=${info?.price === null || info === null ? "unpriced" : `${info.price.inputPerM}/${info.price.outputPerM} per 1M`} ` +
        `tools=${info?.supportsTools ?? "unknown"}`,
    );
    expect(info).not.toBeNull();
    expect(info?.model).toBe(env.agentModel);
  });

  it("runs a live agent turn through the engine", { timeout: LIVE_TIMEOUT_MS }, async () => {
    const provider = await resolveProvider();
    if (provider === null) throw new Error("no provider resolved");
    const sessionId = await makeSession();

    const result = await processAgentTurn(
      sessionId,
      "Reply with the single word: pong. Do not call any tool.",
    );

    log(`turn on ${provider.displayName}: text=${JSON.stringify(result.text)} tools=${result.toolCallsMade}`);
    expect(result.text ?? "").toMatch(/pong/i);
    const stats = await getStats(sessionId);
    expect(stats.sessionRequestCount).toBeGreaterThanOrEqual(1);
    expect(stats.sessionTokens).toBeGreaterThan(0);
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

    log(`summary on ${call.model ?? "unknown model"}: cost=${call.costUsd ?? "unreported"} len=${call.rawSummary.length}`);
    expect(call.model).toBe(loadEnvConfig().agentModel);
    const validated = validateSummaryOutput(call.rawSummary);
    expect(validated.ok).toBe(true);
  });
});
