/**
 * The source side of the trusted prepare -> execute handoffs: every tool whose
 * successful result may carry a `preparedActionFollowUp` the engine then
 * dispatches itself (in Full access with no card, in Restricted as a card).
 *
 * A leaf module on purpose. `validatePreparedActionFollowUp`
 * (`./prepared-action-follow-ups.ts`) keys every mapping off these sets, and
 * the protocol runtime and the internal dispatcher read
 * {@link isPreparedActionFollowUpSource} to refuse a `dryRun` such a tool
 * cannot honour (`protocols/runtime/preview-flag.ts`); importing the
 * validator itself from there would pull its Lighter and wallet-funding
 * dependencies into the runtime. One table, so a new source cannot be wired
 * into the validator without also being covered by that refusal.
 */

import { VEX_INFERENCE_DEPOSIT_PREPARE_TOOL } from "../internal/vex-inference/card.js";

/** The wallet send prepare, the internal source of the `WalletSendConfirm` follow-up. */
export const PREPARED_ACTION_SOURCE_TOOL = "WalletSendPrepare" as const;

export const LIGHTER_FEE_AUTHORIZATION_PREPARE_SOURCE = "lighter.fees.approve.prepare" as const;
export const LIGHTER_POSITION_PROTECT_SOURCE = "lighter.position.protect" as const;

export const LIGHTER_ORDER_CREATE_PREPARE_SOURCES: ReadonlySet<string> = new Set([
  "lighter.order.preview",
  "lighter.order.create.prepare",
]);
export const LIGHTER_ORDER_CANCEL_PREPARE_SOURCES: ReadonlySet<string> = new Set([
  "lighter.order.cancel.prepare",
]);
export const LIGHTER_ORDER_MODIFY_PREPARE_SOURCES: ReadonlySet<string> = new Set([
  "lighter.order.modify.prepare",
]);
export const LIGHTER_ORDER_CANCEL_ALL_PREPARE_SOURCES: ReadonlySet<string> = new Set([
  "lighter.order.cancelAll.prepare",
]);
export const LIGHTER_POSITION_CLOSE_PREPARE_SOURCES: ReadonlySet<string> = new Set([
  "lighter.position.close.prepare",
]);
export const LIGHTER_DEPOSIT_PREPARE_SOURCES: ReadonlySet<string> = new Set([
  "lighter.deposit.prepare",
]);
export const LIGHTER_KEY_REGISTRATION_PREPARE_SOURCES: ReadonlySet<string> = new Set([
  "lighter.key.register.prepare",
]);
export const LIGHTER_WITHDRAWAL_PREPARE_SOURCES: ReadonlySet<string> = new Set([
  "lighter.withdraw.prepare",
]);
export const LIGHTER_WITHDRAWAL_CLAIM_PREPARE_SOURCES: ReadonlySet<string> = new Set([
  "lighter.withdraw.claim.prepare",
]);

/** Every source identity the validator maps from: protocol toolIds and internal tool names. */
export const PREPARED_ACTION_FOLLOW_UP_SOURCES: ReadonlySet<string> = new Set([
  PREPARED_ACTION_SOURCE_TOOL,
  VEX_INFERENCE_DEPOSIT_PREPARE_TOOL,
  LIGHTER_FEE_AUTHORIZATION_PREPARE_SOURCE,
  LIGHTER_POSITION_PROTECT_SOURCE,
  ...LIGHTER_ORDER_CREATE_PREPARE_SOURCES,
  ...LIGHTER_ORDER_CANCEL_PREPARE_SOURCES,
  ...LIGHTER_ORDER_MODIFY_PREPARE_SOURCES,
  ...LIGHTER_ORDER_CANCEL_ALL_PREPARE_SOURCES,
  ...LIGHTER_POSITION_CLOSE_PREPARE_SOURCES,
  ...LIGHTER_DEPOSIT_PREPARE_SOURCES,
  ...LIGHTER_KEY_REGISTRATION_PREPARE_SOURCES,
  ...LIGHTER_WITHDRAWAL_PREPARE_SOURCES,
  ...LIGHTER_WITHDRAWAL_CLAIM_PREPARE_SOURCES,
]);

/** Whether a successful call to this tool can hand the engine a follow-up to dispatch. */
export function isPreparedActionFollowUpSource(sourceIdentity: string): boolean {
  return PREPARED_ACTION_FOLLOW_UP_SOURCES.has(sourceIdentity);
}
