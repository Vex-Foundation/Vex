-- 191: the audit log. One row per change to the user's own setup: wallets,
-- exchange keys, the AI permission and trading defaults, mission contracts,
-- approval decisions, Pause all, auto top-up rules, withdrawals, MCP servers,
-- followed wallets, price alerts and the profile. Settings > Records > Audit
-- log reads it, newest first.
--
-- APPEND-ONLY. A trigger refuses every UPDATE and DELETE, and another every
-- TRUNCATE, so application code that is wrong cannot rewrite what happened.
-- Fixing a wrong row means writing a new one. "Reset local data" deletes the
-- whole database cluster on disk, this table with it; nothing else removes a
-- row.
--
-- A RECORD, NEVER A GATE. Nothing reads this table to decide anything: no
-- approval, signature, order, transfer, wake or tool. The writer
-- (`db/repos/audit-events.ts`) never throws into the change it records.
--
-- NO SECRETS. `details` holds only the public words a row shows (a network, a
-- venue, an address, a label); no API key, seed phrase, password or private
-- key is ever written. The writer keeps a closed list of keys and drops any
-- value that looks like a secret.
--
-- One install, one user: no user_id column.
--
--   seq            the total order, independent of clock skew; the page
--                  pages by it (`seq < before`).
--   entity_type    what changed ('wallet', 'exchange_key', 'mission', ...),
--                  a snake_case code the app names.
--   entity_id      which one: a row id, a public address or a fixed name
--                  ('pause_all'). Text: desktop ids are not all UUIDs.
--   action         what happened to it ('created', 'renamed', 'approved').
--   from_state,    the move, when the change moved something
--   to_state       ('restricted' -> 'full'); both NULL otherwise.
--   actor_type     'user' (a click), 'agent' (an agent tool after approval)
--                  or 'service' (the app on its own, named in actor_service).
--   actor_service  the service's code; set exactly when actor_type is
--                  'service'.
--   idempotency_key  makes a replayed write a no-op; NULL for most rows.
--   details        a JSON object of short public strings (see above).
--
-- IDEMPOTENT: CREATE ... IF NOT EXISTS, CREATE OR REPLACE.

CREATE TABLE IF NOT EXISTS audit_events (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seq              BIGINT GENERATED ALWAYS AS IDENTITY,
  entity_type      TEXT NOT NULL CHECK (entity_type ~ '^[a-z][a-z0-9_]{0,63}$'),
  entity_id        TEXT NOT NULL CHECK (char_length(entity_id) BETWEEN 1 AND 200),
  action           TEXT NOT NULL CHECK (action ~ '^[a-z][a-z0-9_]{0,63}$'),
  from_state       TEXT CHECK (from_state IS NULL OR char_length(from_state) BETWEEN 1 AND 64),
  to_state         TEXT CHECK (to_state IS NULL OR char_length(to_state) BETWEEN 1 AND 64),
  actor_type       TEXT NOT NULL CHECK (actor_type IN ('user', 'agent', 'service')),
  actor_service    TEXT CHECK (actor_service IS NULL OR actor_service ~ '^[a-z][a-z0-9_]{0,63}$'),
  idempotency_key  TEXT CHECK (idempotency_key IS NULL OR char_length(idempotency_key) BETWEEN 1 AND 200),
  details          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT audit_events_seq_key UNIQUE (seq),
  -- A service names itself; a person or the agent does not.
  CONSTRAINT audit_events_actor_service_chk CHECK ((actor_type = 'service') = (actor_service IS NOT NULL)),
  -- A move has both ends or neither.
  CONSTRAINT audit_events_states_chk CHECK ((from_state IS NULL) = (to_state IS NULL)),
  CONSTRAINT audit_events_details_object_chk CHECK (jsonb_typeof(details) = 'object')
);

-- The page's read: newest first, all or one group of entity types.
CREATE INDEX IF NOT EXISTS audit_events_entity_seq_idx
  ON audit_events (entity_type, seq DESC);

CREATE UNIQUE INDEX IF NOT EXISTS audit_events_idempotency_key
  ON audit_events (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE OR REPLACE FUNCTION audit_events_reject_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on "%" is not allowed: the audit log is append-only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE OR REPLACE TRIGGER audit_events_append_only
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_reject_mutation();

CREATE OR REPLACE TRIGGER audit_events_no_truncate
  BEFORE TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION audit_events_reject_mutation();
