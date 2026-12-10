-- SESSIONS: what a chat runs on when it does not run on the default.
--
-- WHY THIS EXISTS. A chat's model pick (migration 182) always ran on the
-- account's default: the default own key, or Vex Inference. VEX Cloud lets a
-- chat pick which of the user's saved keys it runs on, and desktop now does
-- too, so the pick also names its source. It lives beside the pick because
-- the turns nobody typed (wake continuations, approval and form resumes)
-- must run on the same key as the turn the operator typed.
--
-- model_source  NULL: the default (every row written before this migration,
--               and every pick made on the default). `key:{id}`: one of the
--               user's saved own keys, by its id (`OWN_MODEL_KEYS` in the
--               vault, which holds the key itself; this column never does).
--               `vex`: Vex Inference while chats otherwise run on own keys.
--
-- A source only rides a pick: it is NULL whenever `model_provider` is. A key
-- that was removed, or no longer verified, leaves a stale id here; the engine
-- then runs the turn on the default and says so
-- (`engine/core/runner/session-model.ts`), and the next pick replaces it.
--
-- Mission runs do NOT read this column: a mission's model is part of its
-- accepted contract and never names a key.
--
-- IDEMPOTENT: ADD COLUMN IF NOT EXISTS; the CHECK is added only once.

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS model_source TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sessions_model_source_chk'
  ) THEN
    ALTER TABLE sessions
      ADD CONSTRAINT sessions_model_source_chk
      CHECK (
        model_source IS NULL
        OR (
          model_provider IS NOT NULL
          AND (model_source = 'vex' OR model_source ~ '^key:[A-Za-z0-9_-]{1,64}$')
        )
      );
  END IF;
END
$$;
