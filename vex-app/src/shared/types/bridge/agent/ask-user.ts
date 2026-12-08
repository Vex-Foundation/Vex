import type { Result } from "../../../ipc/result.js";
import type {
  AskUserAnswerInput,
  AskUserEventDto,
  AskUserListInput,
  AskUserListResult,
  AskUserSettleResultDto,
  AskUserSkipInput,
} from "../../../schemas/ask-user.js";

/**
 * Ask-user: the questions the agent asked in the middle of a turn.
 *
 * `answer` and `skip` settle a question; main checks the answers against the
 * stored row, and the turn resumes. A refusal (`already_settled`,
 * `invalid_answers`, ...) is a value in the result; an IPC error means the
 * database could not be reached. An answer is never an approval.
 */
export interface AskUserBridge {
  /** One session's questions, oldest first, for the transcript. */
  readonly list: (input: AskUserListInput) => Promise<Result<AskUserListResult>>;
  /** Every waiting question, across sessions, for Needs you. */
  readonly listPending: () => Promise<Result<AskUserListResult>>;
  readonly answer: (input: AskUserAnswerInput) => Promise<Result<AskUserSettleResultDto>>;
  readonly skip: (input: AskUserSkipInput) => Promise<Result<AskUserSettleResultDto>>;
  /** A question was asked or settled (ids only). Re-read on it. Returns the unsubscribe. */
  readonly onChanged: (cb: (event: AskUserEventDto) => void) => () => void;
}
