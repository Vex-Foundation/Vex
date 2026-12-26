/**
 * Settings nav data (docs/design/R3-MINIMAL.md section 9.6): the five groups
 * (App, Security and wallets, The agent, Connections, Records), the section rows (id,
 * hosted wizard step, copy, line icon) and the pure status-word derivation the
 * nav renders. Status words derive from the same `useEnvState()` payload the
 * retired review cards read.
 */

import type { CloudLinkView } from "@shared/schemas/cloud-link.js";
import { CLOUD_LINK_HINT, CLOUD_LINK_LEAD, CLOUD_LINK_NAME, cloudLinkRegisterStatus } from "./cloud-link-copy.js";
import type { EnvState } from "@shared/schemas/onboarding.js";
import type { SuperboardKeyStatus } from "@shared/schemas/superboard-key.js";
import type { UserMcpListDto } from "@shared/schemas/user-mcp.js";
import type { UserProfile } from "@shared/schemas/user-profile.js";
import type { NativeRuntimeStatus } from "@shared/schemas/system.js";
import type { SpendLimitsView } from "@shared/schemas/spend-limits.js";
import type { WizardStepId } from "@shared/schemas/wizard.js";
import type { LineIconName } from "../../../../components/icons/line/index.js";
import type { SwatchState } from "../../../../components/ui/swatch.js";
import type { SettingsSection } from "../../../../stores/uiStore.js";
import { AUDIT_LOG_HINT, AUDIT_LOG_LEAD, AUDIT_LOG_TITLE } from "./audit-log-copy.js";
import {
  formatUsd,
  NO_LIMIT,
  SPENDING_LEAD,
  SPENDING_SECTION_HINT,
  SPENDING_SECTION_NAME,
} from "../../../spend/spend-copy.js";
import {
  LIGHTER_SECTION_HINT,
  LIGHTER_SECTION_NAME,
} from "./lighter-trading-setup-copy.js";
import {
  LOCAL_RUNTIME_LEDE,
  LOCAL_RUNTIME_SECTION_HINT,
  LOCAL_RUNTIME_SECTION_NAME,
} from "./local-runtime-copy.js";

/** The nav's group heads, in order. */
export type SettingsGroupName =
  | "App"
  | "Security and wallets"
  | "The agent"
  | "Connections"
  | "Records";

export interface SectionMeta {
  readonly id: SettingsSection;
  readonly stepId?: Exclude<WizardStepId, "review">;
  readonly group: Exclude<SettingsGroupName, "App">;
  readonly icon: LineIconName;
  readonly name: string;
  readonly hint: string;
  /**
   * The lead under the section head, where the section draws its own head
   * (the sections hosting a wizard step form keep that form's own head).
   * Defaults to the hint.
   */
  readonly lead?: string;
  /** Listed only when main runs the bundled native runtime. */
  readonly nativeOnly?: true;
}

/** Nav order is the custody gradient: secrets first, tuning next, integrations last. */
export const SETTINGS_SECTIONS: ReadonlyArray<SectionMeta> = [
  {
    id: "vault",
    stepId: "keystore",
    group: "Security and wallets",
    icon: "vault",
    name: "Vault",
    hint: "The master password that encrypts everything on this machine",
  },
  {
    // Spending limits for Full access (owner decision, 2026-12-14): what
    // Vex may spend on its own, right after the password that guards it.
    id: "spending",
    group: "Security and wallets",
    icon: "shield",
    name: SPENDING_SECTION_NAME,
    hint: SPENDING_SECTION_HINT,
    lead: SPENDING_LEAD,
  },
  {
    id: "wallets",
    stepId: "wallets",
    group: "Security and wallets",
    icon: "wallet",
    name: "Wallets",
    hint: "EVM and Solana wallets - add, remove, recover, back up, or export",
  },
  {
    id: "apiKeys",
    stepId: "apiKeys",
    group: "Security and wallets",
    icon: "key",
    name: "API keys",
    hint: "Jupiter, Tavily, Rettiwt, and chain endpoint overrides",
  },
  {
    id: "profile",
    group: "The agent",
    icon: "user",
    name: "Profile",
    hint: "Your picture, the name Vex calls you, and your time zone",
    lead: "Your picture, how Vex addresses you and the zone it states times in. Stored on this computer.",
  },
  {
    id: "inference",
    stepId: "provider",
    group: "The agent",
    icon: "model",
    name: "Models",
    hint: "Vex Inference or your own API keys, the default model, and Fallback",
  },
  {
    id: "memory",
    stepId: "embedding",
    group: "The agent",
    icon: "database",
    name: "Memory",
    hint: "The embedding endpoint behind long-term recall",
  },
  {
    id: "tuning",
    stepId: "agentCore",
    group: "The agent",
    icon: "tuning",
    name: "Tuning",
    hint: "Context, output, and sampling limits",
  },
  {
    id: "localRuntime",
    group: "The agent",
    icon: "desktop",
    name: LOCAL_RUNTIME_SECTION_NAME,
    hint: LOCAL_RUNTIME_SECTION_HINT,
    lead: LOCAL_RUNTIME_LEDE,
    nativeOnly: true,
  },
  {
    id: "cloudLink",
    group: "Connections",
    icon: "desktop",
    name: CLOUD_LINK_NAME,
    hint: CLOUD_LINK_HINT,
    lead: CLOUD_LINK_LEAD,
  },
  {
    id: "superboardKey",
    group: "Connections",
    icon: "link",
    name: "Superboard key",
    hint: "One code you paste into Superboard",
    lead: "One code, generated once. Paste it in Superboard.",
  },
  {
    id: "userMcp",
    group: "Connections",
    icon: "spark",
    name: "Tools (MCP)",
    hint: "MCP servers you add, and the read-only tools your chats may use",
    lead: "Add an MCP server of your own. Its tools stay off until you turn them on.",
  },
  {
    id: "lighterPoints",
    group: "Connections",
    icon: "lighter",
    name: LIGHTER_SECTION_NAME,
    hint: LIGHTER_SECTION_HINT,
  },
  {
    id: "auditLog",
    group: "Records",
    icon: "activity",
    name: AUDIT_LOG_TITLE,
    hint: AUDIT_LOG_HINT,
    lead: AUDIT_LOG_LEAD,
  },
];

/** The rows this install lists: the native-only ones only on the native runtime. */
export function visibleSettingsSections(native: boolean): ReadonlyArray<SectionMeta> {
  return SETTINGS_SECTIONS.filter((meta) => native || meta.nativeOnly !== true);
}

/** What the nav can select: a section, or Preferences (the App group's one row). */
export type SettingsNavId = SettingsSection | "preferences";

export interface SettingsNavItem {
  readonly id: SettingsNavId;
  readonly name: string;
  readonly icon: LineIconName;
}

export interface SettingsNavGroup {
  readonly name: SettingsGroupName;
  readonly items: ReadonlyArray<SettingsNavItem>;
}

const GROUP_ORDER: ReadonlyArray<Exclude<SettingsGroupName, "App">> = [
  "Security and wallets",
  "The agent",
  "Connections",
  "Records",
];

/**
 * The five groups with their rows, in the order the nav draws them. The
 * native-only rows are listed only on the native runtime.
 */
export function settingsNav(native: boolean): ReadonlyArray<SettingsNavGroup> {
  const sections = visibleSettingsSections(native);
  return [
    {
      name: "App",
      items: [{ id: "preferences", name: "Preferences", icon: "preferences" }],
    },
    ...GROUP_ORDER.map((name) => ({
      name,
      items: sections.filter((meta) => meta.group === name).map((meta) => ({
        id: meta.id,
        name: meta.name,
        icon: meta.icon,
      })),
    })),
  ];
}

export type SettingsStatusTone = "success" | "neutral" | "warning";

export interface SettingsStatus {
  readonly word: string;
  readonly tone: SettingsStatusTone;
}

/** Status is a fill, not a hue: set is solid, neutral an outline, attention a target. */
export function settingsStatusSwatch(tone: SettingsStatusTone): SwatchState {
  switch (tone) {
    case "success":
      return "done";
    case "neutral":
      return "idle";
    case "warning":
      return "warning";
  }
}

/**
 * Status-word derivation. `env === null` covers loading and failed reads
 * alike: a bare hyphen, never a guessed state. Tuning is the one honest
 * exception - envState does not expose AGENT_* values, so its word stays
 * a neutral "Saved".
 */
export function superboardRegisterStatus(
  status: SuperboardKeyStatus | null,
): SettingsStatus {
  if (status === null) return { word: "-", tone: "neutral" };
  switch (status.kind) {
    case "not_ready":
      return { word: "Not ready", tone: "warning" };
    case "missing":
      return { word: "Not set", tone: "warning" };
    case "pending":
      return status.attempt.kind === "failed"
        ? { word: "Not linked", tone: "warning" }
        : { word: "Linking", tone: "neutral" };
    case "registered":
      // The row states the link, not the rotation capability: available and
      // unavailable alike stay Linked, never dimmed. Only a rotation in
      // flight earns its own word.
      if (status.rotation.kind === "pending") return { word: "Rotating", tone: "neutral" };
      return { word: "Linked", tone: "success" };
  }
}

/**
 * The local runtime's word, from main's live status: running, on its way up
 * (a start or a restart), stopped, or failed. Null before the first status.
 */
export function localRuntimeRegisterStatus(
  status: NativeRuntimeStatus | null,
): SettingsStatus {
  if (status === null) return { word: "-", tone: "neutral" };
  switch (status.phase) {
    case "ready":
      return { word: "Running", tone: "success" };
    case "failed":
      return { word: "Stopped with an error", tone: "warning" };
    case "idle":
      return { word: "Stopped", tone: "neutral" };
    case "postgres":
    case "model":
    case "embeddings":
      return { word: "Starting", tone: "neutral" };
  }
}

/** "2 in use" when tools are on; a server not answering outranks it. */
export function userMcpRegisterStatus(list: UserMcpListDto | null): SettingsStatus {
  if (list === null) return { word: "-", tone: "neutral" };
  if (list.servers.some((server) => server.status === "error")) return { word: "Not answering", tone: "warning" };
  if (list.enabledCount > 0) return { word: `${list.enabledCount} in use`, tone: "success" };
  return { word: list.servers.length > 0 ? "None in use" : "None added", tone: "neutral" };
}

/**
 * Spending's word, from the live limits: "$100 / $500" while they stand,
 * "Paused" while Pause all holds every money action, "Off" with both limits
 * off. A limit that is off reads "No limit" beside the other one.
 */
export function spendingRegisterStatus(view: SpendLimitsView | null): SettingsStatus {
  if (view === null) return { word: "-", tone: "neutral" };
  if (view.paused) return { word: "Paused", tone: "warning" };
  if (view.perTradeUsd === null && view.dailyUsd === null) return { word: "Off", tone: "neutral" };
  const word = (value: number | null): string => (value === null ? NO_LIMIT : formatUsd(value));
  return { word: `${word(view.perTradeUsd)} / ${word(view.dailyUsd)}`, tone: "success" };
}

/** "Set" once the user named themselves or chose a zone; a dash until the profile loads. */
export function profileRegisterStatus(profile: UserProfile | null): SettingsStatus {
  if (profile === null) return { word: "-", tone: "neutral" };
  const set = (profile.displayName ?? null) !== null || (profile.timezone ?? null) !== null;
  return set ? { word: "Set", tone: "success" } : { word: "Not set", tone: "neutral" };
}

export function settingsSectionStatus(
  section: SettingsSection,
  env: EnvState | null,
  superboard: SuperboardKeyStatus | null = null,
  runtime: NativeRuntimeStatus | null = null,
  userMcp: UserMcpListDto | null = null,
  profile: UserProfile | null = null,
  spend: SpendLimitsView | null = null,
  cloudLink: CloudLinkView | null = null,
): SettingsStatus {
  if (section === "cloudLink") return cloudLinkRegisterStatus(cloudLink);
  if (section === "spending") return spendingRegisterStatus(spend);
  if (section === "profile") return profileRegisterStatus(profile);
  if (section === "superboardKey") return superboardRegisterStatus(superboard);
  if (section === "userMcp") return userMcpRegisterStatus(userMcp);
  if (section === "localRuntime") return localRuntimeRegisterStatus(runtime);
  // The log has no state to name: it only grows. The nav draws no word for it.
  if (section === "auditLog") return { word: "-", tone: "neutral" };
  if (env === null) return { word: "-", tone: "neutral" };
  switch (section) {
    case "vault":
      return env.hasKeystorePassword
        ? { word: "Protected", tone: "success" }
        : { word: "Not set", tone: "warning" };
    case "wallets": {
      const evm = env.walletStatus.evm === "present";
      const solana = env.walletStatus.solana === "present";
      if (evm && solana) return { word: "Both chains", tone: "success" };
      if (evm) return { word: "EVM only", tone: "neutral" };
      if (solana) return { word: "Solana only", tone: "neutral" };
      return { word: "None", tone: "warning" };
    }
    case "apiKeys": {
      if (!env.apiKeys.jupiterConfigured) {
        return { word: "Jupiter missing", tone: "warning" };
      }
      return { word: "Configured", tone: "success" };
    }
    case "inference":
      // The active provider is the word: the account behind Vex Inference is
      // the section's own live read, never claimed here.
      if (!env.provider.configured) return { word: "Not set", tone: "warning" };
      return {
        word: env.provider.name === "vexcloud" ? "Vex Inference" : "Own key",
        tone: "success",
      };
    case "memory": {
      if (!env.embeddings.allFieldsConfigured) {
        return { word: "Not set", tone: "neutral" };
      }
      return env.embeddings.reachable
        ? { word: "Reachable", tone: "success" }
        : { word: "Not reachable", tone: "warning" };
    }
    case "tuning":
      return { word: "Saved", tone: "neutral" };
    case "lighterPoints":
      // envState says nothing about the campaign, and the points read is the
      // section's own on-demand work. A guessed word here would be a claim
      // about a live provider nobody asked yet.
      return { word: "Open", tone: "neutral" };
  }
}
