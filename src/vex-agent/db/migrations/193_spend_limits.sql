-- Spending limits for Full access, and the ledger that enforces them.
--
-- Contract: vex-app/docs/SPEND_LIMITS.md.
--
-- 1. `spend_limits` is the PERSON'S OWN CEILING on what Vex may spend without
--    asking, in US dollars. One row (id = 1). NULL on a limit means that limit
--    is off. `paused` makes every covered money action ask first. Only the
--    person changes it, through IPC from the renderer; the agent has no tool
--    and no prompt path that writes here. `revision` is the compare-and-set
--    token a Settings surface holds while a person edits.
--
-- 2. `spend_ledger` is the ROLLING 24-HOUR ACCOUNT of what Vex spent on its
--    own. Admission inserts a `reserved` row inside the same transaction that
--    decides the action fits, under one advisory lock, so two concurrent
--    actions cannot both squeeze under the daily limit. Success turns the row
--    `committed`, failure or refusal turns it `released`. A row left
--    `reserved` by a crash keeps counting until `expires_at` (24 hours after
--    it was made), when the next admission releases it.
--
--    No foreign key to `sessions`: deleting a chat must not erase what Vex
--    spent from it today, or the daily limit would widen.
--
-- Amounts are US dollars, never token amounts. No key, signature or vault
-- material is stored here.
--
-- IDEMPOTENT: CREATE ... IF NOT EXISTS, and the seed row only when missing.

CREATE TABLE IF NOT EXISTS spend_limits (
  id             SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  per_trade_usd  NUMERIC NULL CHECK (
    per_trade_usd IS NULL OR (per_trade_usd >= 0 AND per_trade_usd <= 1000000)
  ),
  daily_usd      NUMERIC NULL CHECK (
    daily_usd IS NULL OR (daily_usd >= 0 AND daily_usd <= 1000000)
  ),
  paused         BOOLEAN NOT NULL DEFAULT false,
  -- When the person last saw and confirmed the limits. NULL until the first
  -- Full-access choice shows them.
  confirmed_at   TIMESTAMPTZ NULL,
  revision       INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO spend_limits (id, per_trade_usd, daily_usd, paused, confirmed_at, revision)
VALUES (1, 100, 500, false, NULL, 1)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS spend_ledger (
  id              UUID PRIMARY KEY,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at      TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
  session_id      TEXT NOT NULL,
  mission_run_id  TEXT NULL,
  project_id      TEXT NULL,
  tool_name       TEXT NOT NULL CHECK (length(tool_name) BETWEEN 1 AND 200),
  action_kind     TEXT NOT NULL CHECK (length(action_kind) BETWEEN 1 AND 200),
  usd             NUMERIC NOT NULL CHECK (usd >= 0),
  status          TEXT NOT NULL DEFAULT 'reserved' CHECK (
    status IN ('reserved', 'committed', 'released')
  ),
  settled_at      TIMESTAMPTZ NULL,
  CHECK (expires_at > created_at),
  -- A settled row carries when it settled; an open reservation does not.
  CHECK ((status = 'reserved') = (settled_at IS NULL))
);

CREATE INDEX IF NOT EXISTS spend_ledger_created_at_idx ON spend_ledger (created_at);
CREATE INDEX IF NOT EXISTS spend_ledger_status_idx ON spend_ledger (status);
