/**
 * The master-password change on disk (vault and wallet keystores) and its
 * unlock-time recovery. Main process only; see `./password-rekey/` for the
 * design of the journal and the order of every step.
 */

export {
  PasswordRekeyError,
  rekeyFiles,
  type PasswordRekeyErrorCode,
  type RekeyFilesInput,
  type RekeyPlanTarget,
  type RekeyResult,
} from "./password-rekey/transaction.js";
export {
  hasInterruptedRekey,
  recoverInterruptedRekey,
  type RecoverRekeyInput,
  type RekeyRecovery,
} from "./password-rekey/recovery.js";
export { planRekeyTargets, type PlanRekeyTargetsInput } from "./password-rekey/targets.js";
export { REKEY_JOURNAL_NAME } from "./password-rekey/journal.js";
export { setAsideInterruptedRekey } from "./password-rekey/abandon.js";
