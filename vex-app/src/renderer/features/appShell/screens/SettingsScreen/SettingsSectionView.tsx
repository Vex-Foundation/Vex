/**
 * One section's view in the Settings sheet: the wizard step form in
 * back-edit mode (saving returns to Preferences via `onAdvance`). The
 * Wallets section appends the ONLY surface in the app offering per-chain
 * private-key export. Sections without a wizard step render their own
 * integration view instead of a step form, under the section head
 * (name, status word, lead; docs/design/R3-MINIMAL.md section 9.6).
 */

import { useState, type JSX } from "react";
import type { ProviderName } from "@shared/schemas/provider.js";
import type { OwnKeyProviderId } from "@shared/schemas/own-model-keys.js";
import type { WalletChain } from "@shared/schemas/wallets.js";
import type { EnvState } from "@shared/schemas/onboarding.js";
import type { SuperboardKeyStatus } from "@shared/schemas/superboard-key.js";
import type { WizardStepId } from "@shared/schemas/wizard.js";
import {
  AgentCoreStep,
  ApiKeysStep,
  EmbeddingStep,
  KeystoreStep,
  ProviderStep,
  WalletsStep,
} from "../../../wizard/index.js";
import { WalletRemovalSection } from "../../../wallets/WalletRemovalSection.js";
import { ExportPrivateKeyModal } from "../../../wallets/ExportPrivateKeyModal.js";
import { Button } from "../../../../components/ui/button.js";
import { LighterSection } from "./LighterSection.js";
import { ModelsSection } from "../../../models/ModelsSection.js";
import { LocalRuntimeSection } from "./LocalRuntimeSection.js";
import { SettingsHead } from "./SettingsHead.js";
import { SettingsBiometricRow } from "./SettingsBiometricRow.js";
import { SettingsLockRow } from "./SettingsLockRow.js";
import { SettingsPasswordRow } from "./password/SettingsPasswordRow.js";
import { SettingsRecoveryRow } from "./password/SettingsRecoveryRow.js";
import {
  localRuntimeRegisterStatus,
  settingsSectionStatus,
  type SectionMeta,
} from "./settings-sections.js";
import { useNativeRuntimeStatus } from "../../../runtime/bootstrap/useNativeRuntimeStatus.js";

/** The Local runtime section's head: its word is the runtime's live state. */
function LocalRuntimeHead({ meta }: { readonly meta: SectionMeta }): JSX.Element {
  const { status } = useNativeRuntimeStatus();
  return (
    <SettingsHead
      title={meta.name}
      status={localRuntimeRegisterStatus(status)}
      lead={meta.lead ?? meta.hint}
    />
  );
}
import { CloudLinkSection } from "./CloudLinkSection.js";
import { SuperboardKeySection } from "./SuperboardKeySection.js";
import { ChainEndpointsSection } from "./ChainEndpointsSection.js";
import { UserMcpSection } from "./UserMcpSection.js";
import type { UserMcpListDto } from "@shared/schemas/user-mcp.js";
import type { UserProfile } from "@shared/schemas/user-profile.js";
import { ProfileSection } from "./ProfileSection.js";
import { AuditLogSection } from "./AuditLogSection.js";
import { SpendingSection } from "../../../spend/SpendingSection.js";

export function SettingsSectionView({
  meta,
  env,
  superboard,
  userMcp = null,
  profile = null,
  completedSteps,
  onReturn,
  inferenceProvider = null,
  addKey = null,
  onInferenceChoiceChange,
}: {
  readonly meta: SectionMeta;
  readonly env: EnvState | null;
  readonly superboard: SuperboardKeyStatus | null;
  /** The Tools (MCP) list, for its head's status word; `null` until it loads. */
  readonly userMcp?: UserMcpListDto | null;
  /** The user profile, for the Profile head's status word; `null` until it loads. */
  readonly profile?: UserProfile | null;
  readonly completedSteps: ReadonlyArray<WizardStepId>;
  readonly onReturn: () => void;
  /** Models only: the side a deep link names (null: the side chats run on). */
  readonly inferenceProvider?: ProviderName | null;
  /** Models only: Add key open on this provider (the picker's Connect). */
  readonly addKey?: OwnKeyProviderId | null;
  /** Models only: the side now in view, as the route's provider value. */
  readonly onInferenceChoiceChange?: (choice: ProviderName) => void;
}): JSX.Element {
  const stepProps = {
    completedSteps,
    // Back-edit advance passes "review" (wizard-internal semantics);
    // in Settings any save simply returns to Preferences.
    onAdvance: (_next: WizardStepId) => onReturn(),
    flowMode: "back-edit" as const,
  };
  return (
    <div
      className="flex w-full flex-col gap-4"
      data-vex-settings-section={meta.id}
    >
      {meta.id === "localRuntime" ? (
        <LocalRuntimeHead meta={meta} />
      ) : meta.id === "auditLog" || meta.id === "cloudLink" || meta.id === "inference" || meta.id === "spending" ? null /* each draws its own head */ : meta.stepId === undefined ? (
        <SettingsHead
          title={meta.name}
          status={settingsSectionStatus(
            meta.id,
            env,
            superboard,
            null,
            userMcp,
            profile,
          )}
          lead={meta.lead ?? meta.hint}
        />
      ) : null}
      {meta.id === "inference" ? (
        <ModelsSection
          env={env}
          requested={inferenceProvider}
          addKey={addKey}
          {...(onInferenceChoiceChange !== undefined && { onSideChange: onInferenceChoiceChange })}
        />
      ) : (
        renderSectionContent(meta, stepProps)
      )}
      {meta.id === "vault" ? <div><SettingsPasswordRow /><SettingsRecoveryRow /><SettingsBiometricRow /><SettingsLockRow /></div> : null}
      {meta.id === "apiKeys" ? <ChainEndpointsSection /> : null}
      {meta.id === "wallets" ? <><WalletRemovalSection /><ExportPrivateKeySection env={env} /></> : null}
    </div>
  );
}

function renderSectionContent(
  meta: SectionMeta,
  props: {
    readonly completedSteps: ReadonlyArray<WizardStepId>;
    readonly onAdvance: (next: WizardStepId) => void;
    readonly flowMode: "back-edit";
  },
): JSX.Element | null {
  switch (meta.id) {
    case "profile":
      return <ProfileSection />;
    case "cloudLink":
      return <CloudLinkSection />;
    case "superboardKey":
      return <SuperboardKeySection />;
    case "userMcp":
      return <UserMcpSection />;
    case "lighterPoints":
      return <LighterSection />;
    case "localRuntime":
      return <LocalRuntimeSection />;
    case "auditLog":
      return <AuditLogSection />;
    case "spending":
      return <SpendingSection />;
  }
  switch (meta.stepId) {
    case undefined:
      return null;
    case "keystore":
      return <KeystoreStep {...props} />;
    case "wallets":
      return <WalletsStep {...props} />;
    case "apiKeys":
      return <ApiKeysStep {...props} />;
    case "embedding":
      return <EmbeddingStep {...props} />;
    case "agentCore":
      return <AgentCoreStep {...props} />;
    case "provider":
      // Settings > Models draws its own page (`ModelsSection`); the provider
      // step form remains the setup wizard's.
      return <ProviderStep {...props} />;
  }
}

/**
 * Per-chain private-key export - preserved verbatim from the retired
 * reconfigure Review surface: gated on the chain actually existing, and
 * the modal itself (master-password re-entry, clipboard write + scrub)
 * is unchanged. Export exists nowhere else.
 */
function ExportPrivateKeySection({
  env,
}: {
  readonly env: EnvState | null;
}): JSX.Element {
  const [exportingChain, setExportingChain] = useState<WalletChain | null>(null);
  const evmOk = env?.walletStatus.evm === "present";
  const solanaOk = env?.walletStatus.solana === "present";
  return (
    <>
      {/* A row under a hairline rule (no boxes): the name, the consequence copy
          and the two export keys at the right. */}
      <section
        aria-label="Export a private key"
        className="vex-pref vex-pref--top"
        data-vex-settings-export
      >
        <div>
          <h2 className="vex-pref__title">Export a private key</h2>
          <p className="vex-pref__help">
            Decrypts one wallet key with your master password and copies it to
            the clipboard, then scrubs the clipboard. Anyone holding this key
            controls the wallet - export only onto a machine you trust.
          </p>
        </div>
        <div className="vex-pref__control">
          <Button
            variant="quiet"
            size="sm"
            disabled={!evmOk}
            onClick={() => setExportingChain("evm")}
            data-vex-settings-export-chain="evm"
          >
            Export EVM key
          </Button>
          <Button
            variant="quiet"
            size="sm"
            disabled={!solanaOk}
            onClick={() => setExportingChain("solana")}
            data-vex-settings-export-chain="solana"
          >
            Export Solana key
          </Button>
        </div>
      </section>
      {exportingChain !== null ? (
        <ExportPrivateKeyModal
          chain={exportingChain}
          onClose={() => setExportingChain(null)}
        />
      ) : null}
    </>
  );
}
