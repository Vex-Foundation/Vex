import type { ChainEndpoints } from "../../../schemas/chain-endpoints.js";
import type {
  AddUserMcpServerInput,
  RecheckUserMcpServerInput,
  RemoveUserMcpServerInput,
  SetUserMcpTokenInput,
  SetUserMcpToolAutoRunInput,
  SetUserMcpToolEnabledInput,
  UserMcpListDto,
} from "../../../schemas/user-mcp.js";
import type { Result } from "../../../ipc/result.js";
import type { AbortableInvocation } from "../common.js";
import type {
  NotificationStatus,
  Preferences,
  SetNotificationPreferencesInput,
} from "../../../schemas/preferences.js";
import type { SuperboardKeyStatus } from "../../../schemas/superboard-key.js";
import type { UserProfile, UserProfilePatch } from "../../../schemas/user-profile.js";
import type { ProfilePictureView, SetProfilePictureInput } from "../../../schemas/profile-picture.js";
import type {
  ForgetLighterCredentialConnectionInput,
  ForgetLighterCredentialConnectionResult,
  GetLighterIntegrationInput,
  InspectLighterCredentialConnectionsInput,
  InspectLighterCredentialConnectionsResult,
  LighterIntegrationState,
  SetLighterIntegrationInput,
} from "../../../schemas/lighter-integration.js";
import type { LighterPointsResult } from "../../../schemas/lighter-points.js";
import type {
  ApplyLighterLeverageResult,
  CancelLighterLeverageInput,
  CancelLighterLeverageResult,
  ConfirmLighterLeverageInput,
  GetLighterLeverageOverviewInput,
  GetLighterTradingLimitsInput,
  LighterLeverageOverview,
  LighterLeverageProposal,
  LighterTradingLimits,
  PrepareLighterLeverageInput,
  ReconcileLighterLeverageInput,
  SetLighterTradingLimitsInput,
} from "../../../schemas/lighter-trading-limits.js";
import type {
  SetSpendPauseInput,
  SpendLimitsView,
  UpdateSpendLimitsInput,
} from "../../../schemas/spend-limits.js";

export interface SettingsBridge {
  readonly getChainEndpoints: (input: { chainId: number }) => Promise<Result<ChainEndpoints>>;
  readonly setChainEndpoints: (input: ChainEndpoints) => Promise<Result<ChainEndpoints>>;
  readonly listUserMcp: () => Promise<Result<UserMcpListDto>>;
  readonly addUserMcpServer: (input: AddUserMcpServerInput) => Promise<Result<UserMcpListDto>>;
  readonly removeUserMcpServer: (input: RemoveUserMcpServerInput) => Promise<Result<UserMcpListDto>>;
  readonly setUserMcpToken: (input: SetUserMcpTokenInput) => Promise<Result<UserMcpListDto>>;
  readonly setUserMcpToolEnabled: (input: SetUserMcpToolEnabledInput) => Promise<Result<UserMcpListDto>>;
  readonly setUserMcpToolAutoRun: (input: SetUserMcpToolAutoRunInput) => Promise<Result<UserMcpListDto>>;
  readonly recheckUserMcpServer: (input: RecheckUserMcpServerInput) => Promise<Result<UserMcpListDto>>;
  readonly getPreferences: () => Promise<Result<Preferences>>;
  readonly setTelemetryConsent: (input: {
    readonly enabled: boolean;
  }) => Promise<Result<Preferences>>;
  /**
   * The OS notifications main raises outside a turn: price alerts,
   * followed-wallet activity, Vex needs you and its app icon count. One
   * switch or several.
   */
  readonly setNotificationPreferences: (
    input: SetNotificationPreferencesInput,
  ) => Promise<Result<Preferences>>;
  /** Whether the OS refused Vex's notifications, as far as Electron can tell, and the platform. */
  readonly getNotificationStatus: () => Promise<Result<NotificationStatus>>;
  readonly getLighterIntegration: (
    input: GetLighterIntegrationInput,
  ) => Promise<Result<LighterIntegrationState>>;
  readonly setLighterIntegration: (
    input: SetLighterIntegrationInput,
  ) => Promise<Result<LighterIntegrationState>>;
  readonly inspectLighterCredentialConnections: (
    input?: InspectLighterCredentialConnectionsInput,
  ) => Promise<Result<InspectLighterCredentialConnectionsResult>>;
  readonly forgetLighterCredentialConnection: (
    input: ForgetLighterCredentialConnectionInput,
  ) => Promise<Result<ForgetLighterCredentialConnectionResult>>;
  /**
   * The Lighter points campaign for every registered wallet. Abortable: the
   * renderer cancels it on unmount and before starting a newer read, which is
   * what reaches main's `ctx.signal` and stops the provider reads behind it.
   */
  readonly lighterPoints: () => AbortableInvocation<LighterPointsResult>;
  /**
   * The agent's share of this wallet's Lighter capital. A PREFERENCE the agent
   * reads; the privileged executor is what enforces it. Writes are
   * compare-and-set on `revision`, so a second editor is told rather than
   * silently overwritten.
   */
  readonly getLighterTradingLimits: (
    input: GetLighterTradingLimitsInput,
  ) => Promise<Result<LighterTradingLimits>>;
  readonly setLighterTradingLimits: (
    input: SetLighterTradingLimitsInput,
  ) => Promise<Result<LighterTradingLimits>>;
  /** Live leverage per market for this wallet's Lighter account. */
  readonly getLighterLeverageOverview: (
    input: GetLighterLeverageOverviewInput,
  ) => Promise<Result<LighterLeverageOverview>>;
  /**
   * PREPARE half of the leverage change: the renderer sends a SELECTOR, main
   * resolves and persists the immutable proposal the modal renders.
   */
  readonly prepareLighterLeverage: (
    input: PrepareLighterLeverageInput,
  ) => Promise<Result<LighterLeverageProposal>>;
  /**
   * CONFIRM half: only the proposal id travels, so the renderer can never hand
   * main the terms it wants signed. Abortable, and the cancellation reaches the
   * executor's authority checks BEFORE the nonce reservation and BEFORE
   * submission; it can never recall a transaction already sent.
   */
  readonly confirmLighterLeverage: (
    input: ConfirmLighterLeverageInput,
  ) => AbortableInvocation<ApplyLighterLeverageResult>;
  /** Cancel only a proposal that has not entered the signing lifecycle. */
  readonly cancelLighterLeverage: (
    input: CancelLighterLeverageInput,
  ) => Promise<Result<CancelLighterLeverageResult>>;
  /** Recover an unresolved change. Never signs or submits again. */
  readonly reconcileLighterLeverage: (
    input: ReconcileLighterLeverageInput,
  ) => Promise<Result<ApplyLighterLeverageResult>>;
  /**
   * Spending limits for Full access: the per-trade and daily limits, Pause
   * all and the last 24 hours' use. Writes are compare-and-set on `revision`
   * (`spend.revision_conflict`). A change that widens what Vex may spend (a
   * limit raised or turned off, Pause all turned off) needs `reauth`, or it is
   * refused with `spend.reauth_required`; lowering a limit or pausing does not.
   */
  readonly getSpendLimits: () => Promise<Result<SpendLimitsView>>;
  readonly updateSpendLimits: (input: UpdateSpendLimitsInput) => Promise<Result<SpendLimitsView>>;
  readonly setSpendPause: (input: SetSpendPauseInput) => Promise<Result<SpendLimitsView>>;
  /**
   * Main-pushed view after any change to the limits or to the last 24 hours'
   * use. Returns an idempotent unsubscribe; an off-contract payload is dropped
   * at the preload boundary.
   */
  readonly onSpendLimitsChanged: (cb: (view: SpendLimitsView) => void) => () => void;
  /** "Vex setup" user profile — DB-backed (soul singleton), replaces persona.md. */
  readonly getUserProfile: () => Promise<Result<UserProfile>>;
  /** Writes only the fields present; an absent field keeps its stored value. */
  readonly setUserProfile: (patch: UserProfilePatch) => Promise<Result<UserProfile>>;
  /**
   * The member's own picture (Settings > Profile > Picture): a `data:` URL, or
   * null for the drawn disc. Kept on this computer; never in a prompt.
   */
  readonly getProfilePicture: () => Promise<Result<ProfilePictureView>>;
  /** Stores a JPEG, PNG or WebP (by content) of at most 200 KB and 1024 px a side. */
  readonly setProfilePicture: (input: SetProfilePictureInput) => Promise<Result<ProfilePictureView>>;
  /** Deletes the picture; answers null. */
  readonly clearProfilePicture: () => Promise<Result<ProfilePictureView>>;
  readonly getSuperboardKey: () => Promise<Result<SuperboardKeyStatus>>;
  readonly generateSuperboardKey: () => Promise<Result<SuperboardKeyStatus>>;
  readonly rotateSuperboardKey: () => Promise<Result<SuperboardKeyStatus>>;
}
