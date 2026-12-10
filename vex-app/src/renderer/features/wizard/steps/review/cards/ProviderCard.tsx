import type { JSX } from "react";
import type { EnvState } from "@shared/schemas/onboarding.js";
import { OPENAI_COMPATIBLE_PRESETS } from "@shared/schemas/provider.js";
import { SummaryCard } from "./SummaryCard.js";

export interface ProviderCardProps {
  readonly envState: EnvState;
  readonly onEdit: () => void;
  readonly editDisabled: boolean;
}

export function ProviderCard({
  envState,
  onEdit,
  editDisabled,
}: ProviderCardProps): JSX.Element {
  const p = envState.provider;
  // The name users read: the preset ("Groq") for their own provider.
  const name =
    p.name === "openai-compatible"
      ? p.preset != null
        ? OPENAI_COMPATIBLE_PRESETS[p.preset].displayName
        : "Your own provider"
      : p.name === "vexcloud"
        ? "Vex Inference"
        : p.name === "openrouter"
          ? "OpenRouter"
          : p.name === "anthropic"
            ? "Anthropic"
            : p.name === "gemini"
              ? "Google Gemini"
              : null;
  // Optional-connections model: the provider never blocks finalize, but
  // it carries the strongest consequence - without it the agent cannot
  // run inference. Surface that as a warning, not a hard miss.
  return (
    <SummaryCard
      title="Inference provider"
      status={p.configured ? "ok" : "warning"}
      statusLabel={
        p.configured ? name ?? "configured" : "Agent can't run"
      }
      onEdit={onEdit}
      editDisabled={editDisabled}
      testId="provider"
    >
      {p.configured && p.modelLabel ? (
        <span>Model: {p.modelLabel}</span>
      ) : p.configured ? null : (
        <span>The agent stays idle until a provider is configured.</span>
      )}
    </SummaryCard>
  );
}
