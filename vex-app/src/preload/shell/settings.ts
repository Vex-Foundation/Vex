import { chainEndpointsSchema, getChainEndpointsInputSchema, setChainEndpointsInputSchema, type ChainEndpoints } from "../../shared/schemas/chain-endpoints.js";
import { z } from "zod";
import {
  addUserMcpServerInputSchema,
  listUserMcpInputSchema,
  recheckUserMcpServerInputSchema,
  removeUserMcpServerInputSchema,
  setUserMcpTokenInputSchema,
  setUserMcpToolAutoRunInputSchema,
  setUserMcpToolEnabledInputSchema,
  userMcpListDtoSchema,
  type AddUserMcpServerInput,
  type RecheckUserMcpServerInput,
  type RemoveUserMcpServerInput,
  type SetUserMcpTokenInput,
  type SetUserMcpToolAutoRunInput,
  type SetUserMcpToolEnabledInput,
  type UserMcpListDto,
} from "../../shared/schemas/user-mcp.js";
import { CH, EV } from "../../shared/ipc/channels.js";
import {
  userProfilePatchSchema,
  type UserProfilePatch,
} from "../../shared/schemas/user-profile.js";
import {
  emptyProfilePictureInputSchema,
  profilePictureViewSchema,
  setProfilePictureInputSchema,
  type ProfilePictureView,
  type SetProfilePictureInput,
} from "../../shared/schemas/profile-picture.js";
import { err, type Result } from "../../shared/ipc/result.js";
import type { SettingsBridge } from "../../shared/types/bridge/shell/settings.js";
import {
  forgetLighterCredentialConnectionInputSchema,
  getLighterIntegrationInputSchema,
  inspectLighterCredentialConnectionsInputSchema,
  setLighterIntegrationInputSchema,
  type ForgetLighterCredentialConnectionInput,
  type GetLighterIntegrationInput,
  type InspectLighterCredentialConnectionsInput,
  type SetLighterIntegrationInput,
} from "../../shared/schemas/lighter-integration.js";
import { readLighterPointsInputSchema } from "../../shared/schemas/lighter-points.js";
import {
  cancelLighterLeverageInputSchema,
  confirmLighterLeverageInputSchema,
  getLighterLeverageOverviewInputSchema,
  getLighterTradingLimitsInputSchema,
  prepareLighterLeverageInputSchema,
  reconcileLighterLeverageInputSchema,
  setLighterTradingLimitsInputSchema,
  type CancelLighterLeverageInput,
  type ConfirmLighterLeverageInput,
  type GetLighterLeverageOverviewInput,
  type GetLighterTradingLimitsInput,
  type PrepareLighterLeverageInput,
  type ReconcileLighterLeverageInput,
  type SetLighterTradingLimitsInput,
} from "../../shared/schemas/lighter-trading-limits.js";
import {
  setNotificationPreferencesInputSchema,
  type SetNotificationPreferencesInput,
} from "../../shared/schemas/preferences.js";
import {
  getSpendLimitsInputSchema,
  setSpendPauseInputSchema,
  spendLimitsViewSchema,
  updateSpendLimitsInputSchema,
  type SetSpendPauseInput,
  type SpendLimitsView,
  type UpdateSpendLimitsInput,
} from "../../shared/schemas/spend-limits.js";
import { abortableInvoke, invokeWithSchema, subscribe } from "../_dispatch.js";

/**
 * The picture main answers with, checked again here: a `data:` URL of one of
 * the three types whose bytes are that type, or null. Anything else never
 * reaches the renderer.
 */
function checkedProfilePicture(result: Result<ProfilePictureView>): Result<ProfilePictureView> {
  if (!result.ok) return result;
  const parsed = profilePictureViewSchema.safeParse(result.data);
  if (parsed.success) return { ...result, data: parsed.data };
  return err({
    code: "validation.invalid_input",
    domain: "preload",
    message: "The stored picture could not be read.",
    retryable: false,
    userActionable: false,
    redacted: true,
    correlationId: crypto.randomUUID(),
  });
}

/** Main's spending-limits view, checked again here before the renderer sees it. */
function checkedSpendLimits(result: Result<SpendLimitsView>): Result<SpendLimitsView> {
  if (!result.ok) return result;
  const parsed = spendLimitsViewSchema.safeParse(result.data);
  if (parsed.success) return { ...result, data: parsed.data };
  return err({
    code: "internal.contract_violation",
    domain: "preload",
    message: "The spending limits could not be read.",
    retryable: false,
    userActionable: false,
    redacted: true,
    correlationId: crypto.randomUUID(),
  });
}

const setTelemetryConsentInputSchema = z
  .object({ enabled: z.boolean() })
  .strict();

export const settings = {
  async getChainEndpoints(input: { chainId: number }) {
    const result = await invokeWithSchema<ChainEndpoints>(CH.settings.getChainEndpoints, input, getChainEndpointsInputSchema);
    return result.ok ? { ...result, data: chainEndpointsSchema.parse(result.data) } : result;
  },
  async setChainEndpoints(input: ChainEndpoints) {
    const result = await invokeWithSchema<ChainEndpoints>(CH.settings.setChainEndpoints, input, setChainEndpointsInputSchema);
    return result.ok ? { ...result, data: chainEndpointsSchema.parse(result.data) } : result;
  },
  async listUserMcp() {
    const result = await invokeWithSchema<UserMcpListDto>(CH.settings.listUserMcp, {}, listUserMcpInputSchema);
    return result.ok ? { ...result, data: userMcpListDtoSchema.parse(result.data) } : result;
  },
  async addUserMcpServer(input: AddUserMcpServerInput) {
    const result = await invokeWithSchema<UserMcpListDto>(CH.settings.addUserMcpServer, input, addUserMcpServerInputSchema);
    return result.ok ? { ...result, data: userMcpListDtoSchema.parse(result.data) } : result;
  },
  async removeUserMcpServer(input: RemoveUserMcpServerInput) {
    const result = await invokeWithSchema<UserMcpListDto>(CH.settings.removeUserMcpServer, input, removeUserMcpServerInputSchema);
    return result.ok ? { ...result, data: userMcpListDtoSchema.parse(result.data) } : result;
  },
  async setUserMcpToken(input: SetUserMcpTokenInput) {
    const result = await invokeWithSchema<UserMcpListDto>(CH.settings.setUserMcpToken, input, setUserMcpTokenInputSchema);
    return result.ok ? { ...result, data: userMcpListDtoSchema.parse(result.data) } : result;
  },
  async setUserMcpToolEnabled(input: SetUserMcpToolEnabledInput) {
    const result = await invokeWithSchema<UserMcpListDto>(CH.settings.setUserMcpToolEnabled, input, setUserMcpToolEnabledInputSchema);
    return result.ok ? { ...result, data: userMcpListDtoSchema.parse(result.data) } : result;
  },
  async setUserMcpToolAutoRun(input: SetUserMcpToolAutoRunInput) {
    const result = await invokeWithSchema<UserMcpListDto>(CH.settings.setUserMcpToolAutoRun, input, setUserMcpToolAutoRunInputSchema);
    return result.ok ? { ...result, data: userMcpListDtoSchema.parse(result.data) } : result;
  },
  async recheckUserMcpServer(input: RecheckUserMcpServerInput) {
    const result = await invokeWithSchema<UserMcpListDto>(CH.settings.recheckUserMcpServer, input, recheckUserMcpServerInputSchema);
    return result.ok ? { ...result, data: userMcpListDtoSchema.parse(result.data) } : result;
  },
  getPreferences() {
    return invokeWithSchema(CH.settings.getPreferences, {});
  },
  setTelemetryConsent(input: { enabled: boolean }) {
    return invokeWithSchema(
      CH.settings.setTelemetryConsent,
      input,
      setTelemetryConsentInputSchema
    );
  },
  setNotificationPreferences(input: SetNotificationPreferencesInput) {
    return invokeWithSchema(
      CH.settings.setNotificationPreferences,
      input,
      setNotificationPreferencesInputSchema,
    );
  },
  getNotificationStatus() {
    return invokeWithSchema(CH.settings.getNotificationStatus, {});
  },
  getLighterIntegration(input: GetLighterIntegrationInput) {
    return invokeWithSchema(
      CH.settings.getLighterIntegration,
      input,
      getLighterIntegrationInputSchema,
    );
  },
  setLighterIntegration(input: SetLighterIntegrationInput) {
    return invokeWithSchema(
      CH.settings.setLighterIntegration,
      input,
      setLighterIntegrationInputSchema,
    );
  },
  inspectLighterCredentialConnections(
    input: InspectLighterCredentialConnectionsInput = {},
  ) {
    return invokeWithSchema(
      CH.settings.inspectLighterCredentialConnections,
      input,
      inspectLighterCredentialConnectionsInputSchema,
    );
  },
  forgetLighterCredentialConnection(
    input: ForgetLighterCredentialConnectionInput,
  ) {
    return invokeWithSchema(
      CH.settings.forgetLighterCredentialConnection,
      input,
      forgetLighterCredentialConnectionInputSchema,
    );
  },
  // Abortable: unmounting the Settings section or pressing Refresh again
  // cancels the in-flight read, which is what reaches main's `ctx.signal`.
  lighterPoints() {
    return abortableInvoke(CH.settings.lighterPoints, {}, readLighterPointsInputSchema);
  },
  getLighterTradingLimits(input: GetLighterTradingLimitsInput) {
    return invokeWithSchema(
      CH.settings.getLighterTradingLimits,
      input,
      getLighterTradingLimitsInputSchema,
    );
  },
  setLighterTradingLimits(input: SetLighterTradingLimitsInput) {
    return invokeWithSchema(
      CH.settings.setLighterTradingLimits,
      input,
      setLighterTradingLimitsInputSchema,
    );
  },
  async getSpendLimits() {
    return checkedSpendLimits(
      await invokeWithSchema<SpendLimitsView>(CH.settings.getSpendLimits, {}, getSpendLimitsInputSchema),
    );
  },
  async updateSpendLimits(input: UpdateSpendLimitsInput) {
    return checkedSpendLimits(
      await invokeWithSchema<SpendLimitsView>(CH.settings.updateSpendLimits, input, updateSpendLimitsInputSchema),
    );
  },
  async setSpendPause(input: SetSpendPauseInput) {
    return checkedSpendLimits(
      await invokeWithSchema<SpendLimitsView>(CH.settings.setSpendPause, input, setSpendPauseInputSchema),
    );
  },
  onSpendLimitsChanged(cb: (view: SpendLimitsView) => void) {
    return subscribe(EV.settings.spendLimitsChanged, spendLimitsViewSchema, cb);
  },
  getLighterLeverageOverview(input: GetLighterLeverageOverviewInput) {
    return invokeWithSchema(
      CH.settings.getLighterLeverageOverview,
      input,
      getLighterLeverageOverviewInputSchema,
    );
  },
  prepareLighterLeverage(input: PrepareLighterLeverageInput) {
    return invokeWithSchema(
      CH.settings.prepareLighterLeverage,
      input,
      prepareLighterLeverageInputSchema,
    );
  },
  // Abortable: closing the confirmation modal cancels the in-flight confirm,
  // which reaches main's `ctx.signal` and refuses BEFORE the nonce reservation
  // and BEFORE submission. It cannot recall a transaction already sent.
  confirmLighterLeverage(input: ConfirmLighterLeverageInput) {
    return abortableInvoke(
      CH.settings.confirmLighterLeverage,
      input,
      confirmLighterLeverageInputSchema,
    );
  },
  cancelLighterLeverage(input: CancelLighterLeverageInput) {
    return invokeWithSchema(
      CH.settings.cancelLighterLeverage,
      input,
      cancelLighterLeverageInputSchema,
    );
  },
  reconcileLighterLeverage(input: ReconcileLighterLeverageInput) {
    return invokeWithSchema(
      CH.settings.reconcileLighterLeverage,
      input,
      reconcileLighterLeverageInputSchema,
    );
  },
  getUserProfile() {
    return invokeWithSchema(CH.settings.getUserProfile, {});
  },
  setUserProfile(patch: UserProfilePatch) {
    return invokeWithSchema(CH.settings.setUserProfile, patch, userProfilePatchSchema);
  },
  // The member's own picture: the bytes are judged by content here, with the
  // same strict schema main parses them with, before anything crosses, and
  // the answer is checked on its way back.
  async getProfilePicture() {
    return checkedProfilePicture(
      await invokeWithSchema<ProfilePictureView>(CH.settings.getProfilePicture, {}, emptyProfilePictureInputSchema),
    );
  },
  async setProfilePicture(input: SetProfilePictureInput) {
    return checkedProfilePicture(
      await invokeWithSchema<ProfilePictureView>(CH.settings.setProfilePicture, input, setProfilePictureInputSchema),
    );
  },
  async clearProfilePicture() {
    return checkedProfilePicture(
      await invokeWithSchema<ProfilePictureView>(CH.settings.clearProfilePicture, {}, emptyProfilePictureInputSchema),
    );
  },
  getSuperboardKey() {
    return invokeWithSchema(CH.settings.getSuperboardKey, {});
  },
  generateSuperboardKey() {
    return invokeWithSchema(CH.settings.generateSuperboardKey, {});
  },
  rotateSuperboardKey() {
    return invokeWithSchema(CH.settings.rotateSuperboardKey, {});
  },
} satisfies SettingsBridge;
