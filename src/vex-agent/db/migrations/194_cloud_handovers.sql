-- CLOUD HANDOVERS: a mission the user continued in VEX Cloud.
--
-- WHY THIS EXISTS. The same mission must never trade in two places. While a
-- row blocks its mission, no run of it may be created here and it cannot be
-- renewed. The row is written in the same transaction that proves the mission
-- quiet, and before anything is sent, so it survives a crash or a restart at
-- any point of the sending.
--
-- state
--   sending    written before the sending; no clear answer yet. BLOCKS.
--   offered    VEX Cloud has it, and the user may start it there. BLOCKS.
--   started    VEX Cloud said it was started there. BLOCKS, for good.
--   withdrawn  VEX Cloud took it back before it was started. Free again.
--   released   the sending was clearly refused, or VEX Cloud answered that it
--              has no such sending or that the link ended, and the user
--              confirmed that the mission is not running there. Free again.
--
-- request_key   the key of the sending, to ask about it or take it back.
-- request_text  the exact sending, kept only while its answer is unclear, so
--               trying again is the same sending and never a second one.
-- link_id       the connection it was sent over: another account's link
--               knows nothing of it.
--
-- NOTHING HERE TRADES. No row cancels or closes an order or a position.
--
-- IDEMPOTENT: CREATE ... IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS cloud_handovers (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mission_id      TEXT NOT NULL REFERENCES missions(id) ON DELETE CASCADE,
  mission_run_id  TEXT NOT NULL REFERENCES mission_runs(id) ON DELETE CASCADE,
  session_id      TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  link_id         TEXT NOT NULL CHECK (char_length(link_id) BETWEEN 1 AND 64),
  request_key     UUID NOT NULL UNIQUE,
  request_text    TEXT,
  state           TEXT NOT NULL DEFAULT 'sending' CHECK (
    state IN ('sending', 'offered', 'started', 'withdrawn', 'released')
  ),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT cloud_handovers_text_chk CHECK ((state = 'sending') = (request_text IS NOT NULL))
);

-- One mission is in one place: at most one blocking row.
CREATE UNIQUE INDEX IF NOT EXISTS cloud_handovers_one_blocking
  ON cloud_handovers (mission_id) WHERE state IN ('sending', 'offered', 'started');
