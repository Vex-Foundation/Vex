-- 187: ask-user requests. A question the agent asked the user in the middle of
-- a turn (the AskUser tool). The turn parks holding the tool call with no
-- result; the row is what the resume answers, exactly once.
--
-- An answer is never an approval. Nothing here references approval_intents,
-- and settling a row writes no approval.
--
-- Lifecycle:
--   pending -> answered | skipped | expired | dismissed_by_message
-- `answers` is filled only when the user answered. `result_message_id` is the
-- tool result the resume appended, stamped in the same transaction as the
-- append. It carries no foreign key, as in 170: compaction moves that message
-- into messages_archive and a key to the live table would block the move.
-- `resume_consumed_at` marks the resumed turn as done; a settled row without
-- it is a turn still owed.
--
-- At most one pending question per session.
--
-- Idempotent: re-running the file is a no-op.

CREATE TABLE IF NOT EXISTS ask_user_requests (
  id UUID PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  tool_call_id TEXT NOT NULL,
  questions JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'answered', 'skipped', 'expired', 'dismissed_by_message')),
  answers JSONB NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  result_message_id BIGINT NULL,
  resume_consumed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT ask_user_requests_session_call_key UNIQUE (session_id, tool_call_id),
  CONSTRAINT ask_user_requests_questions_shape CHECK (
    jsonb_typeof(questions) = 'array'
    AND jsonb_array_length(questions) BETWEEN 1 AND 4
  ),
  CONSTRAINT ask_user_requests_answers_only_when_answered CHECK (
    (status = 'answered') = (answers IS NOT NULL)
  ),
  CONSTRAINT ask_user_requests_result_only_when_settled CHECK (
    status <> 'pending' OR (result_message_id IS NULL AND resume_consumed_at IS NULL)
  ),
  CONSTRAINT ask_user_requests_expiry_after_creation CHECK (expires_at > created_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS ask_user_requests_one_pending_per_session
  ON ask_user_requests(session_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS ask_user_requests_expiry_idx
  ON ask_user_requests(expires_at ASC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS ask_user_requests_resume_idx
  ON ask_user_requests(updated_at ASC)
  WHERE status <> 'pending' AND resume_consumed_at IS NULL;
