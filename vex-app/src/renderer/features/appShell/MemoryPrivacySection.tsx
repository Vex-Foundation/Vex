/**
 * Memory & privacy section of the Memory panel (7-4).
 *
 * Read-only transparency for the remote compaction path. Names the model that
 * builds memory (the SAME global `AGENT_MODEL` the agent uses, via
 * `useAvailableModels`) and states plainly what is redacted before a transcript
 * leaves the machine. This is deliberately a disclosure, not a toggle: Track-2
 * compaction is enabled-by-default (product sign-off) and the redaction
 * guarantee is owned upstream (engine redaction + the support-bundle scrub
 * proven by `bug-report-service.test.ts`) — nothing here re-implements it.
 *
 * The provider is named as chosen: OpenRouter, Vex Inference, or the user's
 * own preset ("Groq"; "Ollama, on this computer"). The env read that names
 * the preset is made only for the user's own provider.
 */

import type { JSX } from "react";
import { useQuery } from "@tanstack/react-query";
import { OPENAI_COMPATIBLE_PRESETS } from "@shared/schemas/provider.js";
import { useAvailableModels } from "../../lib/api/models.js";
import { envStateOptions } from "../../lib/api/onboarding.js";
import { defaultModelOption } from "../../lib/model-options.js";
import { SECTION, SectionHead } from "./MemoryPanelShared.js";

export function MemoryPrivacySection(): JSX.Element {
  const models = useAvailableModels();
  // The configured default, never a session's own pick (F06): background
  // work, memory included, always runs on `AGENT_MODEL`.
  const model = defaultModelOption(models.data);
  const ownProvider = model?.providerId === "openai-compatible";
  const env = useQuery({ ...envStateOptions(), enabled: ownProvider });
  const preset =
    ownProvider && env.data?.ok === true && env.data.data.provider.preset != null
      ? OPENAI_COMPATIBLE_PRESETS[env.data.data.provider.preset]
      : null;
  const providerName =
    model === null
      ? null
      : model.providerId === "vexcloud"
        ? "Vex Inference"
        : model.providerId === "anthropic"
          ? "Anthropic"
          : model.providerId === "gemini"
            ? "Google Gemini"
            : ownProvider
              ? (preset?.displayName ?? "your own provider")
              : "OpenRouter";
  const onThisComputer = preset?.local === true;

  return (
    <section data-vex-section="memory-privacy" className={SECTION}>
      <SectionHead
        title="Memory & privacy"
        lead="How Vex builds long-term memory, and what leaves your machine."
      />

      <p data-vex-memory-model className="vex-mem-sec__facts">
        {models.isLoading ? (
          "Checking the configured model…"
        ) : model !== null ? (
          <>
            Memory is built by{" "}
            <span className="vex-mem-model">{model.modelId}</span> via{" "}
            {providerName}
            {onThisComputer ? ", on this computer" : ""}.
          </>
        ) : (
          "The memory builder is idle until a model provider is configured."
        )}
      </p>

      <p className="vex-mem-sec__facts">
        When older messages are compacted into memory, Vex sends a{" "}
        <b>redacted</b> copy of that archived transcript to{" "}
        {providerName === null ? "your model provider" : `your ${providerName} model`}. Before it
        leaves your machine, secrets - wallet seeds, private
        keys, API keys, and JWTs - are removed, and wallet/contract addresses
        and transaction hashes are masked.
      </p>
      <p className="vex-mem-sec__facts">
        Only the sanitized summary and structured chunks are stored. Logs and
        support reports never include unredacted memory payloads: raw
        transcript text and embeddings are not attached to them.
      </p>
      <p className="vex-mem-sec__facts" data-quiet>
        This runs automatically in the background (enabled by default).
      </p>
    </section>
  );
}
