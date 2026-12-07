-- FOLLOWED WALLETS: the wallet addresses the user follows, and the new
-- activity the poller found on them.
--
-- WHY THIS EXISTS. The user can follow any address (their own or anyone's) and
-- be told when it makes new transactions. That needs a cursor per wallet (the
-- newest transaction already seen) so old history is never reported as news,
-- and a durable row per notice so one raised while no window was open is
-- replayed on the next start.
--
-- NOTHING HERE TRADES. A row is an address to read and a notice to show. No
-- column names a key, an amount to spend, an approval or an order, and no
-- wake, mission or order code reads these tables.
--
-- One install, one user: no user_id column.
--
-- followed_wallets         one row per followed address.
--   chain                  the canonical slug `resolveWatchChain` returns
--                          (an EVM slug or 'solana').
--   chain_id               the EVM chain id; NULL on Solana, which has none.
--   address                lowercase on EVM, base58 as written on Solana
--                          (`normalizeAddressForFamily`).
--   label                  the user's own words, 1 to 40 characters, or NULL.
--   cursor                 the newest transaction hash (EVM) or signature
--                          (Solana) already seen; NULL until the first read,
--                          which only stores it.
--   checked_at             when the poller last read this wallet; NULL means
--                          never, and the oldest check is read first.
--   read_status            'pending' before the first read, 'ok' after a
--                          good one, 'unavailable' when the last read failed.
--   read_reason            why the last read failed (a short code), else NULL.
--   origin                 'chat' (the agent tool, in session_id) or 'app'
--                          (the Watchlist page).
--
-- followed_wallet_activity one row per notice: new transactions since the
--                          cursor, found in one read.
--   latest                 the newest transaction in that read.
--   count                  how many are new, 1 to 50.
--   capped                 TRUE when the cursor was not on the page, so the
--                          count is a lower bound ("50+").
--   direction              the newest one's direction on EVM ('sent',
--                          'received' or 'self'); NULL on Solana.
--   acknowledged_at        when the user closed the notice; a row with this
--                          NULL is replayed to the app on next start.
--
-- The activity row carries its wallet's chain through a composite foreign key,
-- so the direction CHECK can refuse a direction on Solana and the two can
-- never disagree. UNIQUE (wallet_id, latest) makes a replayed write a no-op.
--
-- IDEMPOTENT: CREATE ... IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS followed_wallets (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chain        TEXT NOT NULL CHECK (char_length(chain) BETWEEN 1 AND 64),
  chain_id     INTEGER CHECK (chain_id IS NULL OR chain_id > 0),
  address      TEXT NOT NULL CHECK (char_length(address) BETWEEN 1 AND 128),
  label        TEXT CHECK (label IS NULL OR char_length(label) BETWEEN 1 AND 40),
  cursor       TEXT CHECK (cursor IS NULL OR char_length(cursor) BETWEEN 1 AND 128),
  checked_at   TIMESTAMPTZ,
  read_status  TEXT NOT NULL DEFAULT 'pending' CHECK (read_status IN ('pending', 'ok', 'unavailable')),
  read_reason  TEXT CHECK (read_reason IS NULL OR char_length(read_reason) BETWEEN 1 AND 64),
  origin       TEXT NOT NULL CHECK (origin IN ('chat', 'app')),
  session_id   TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT followed_wallets_chain_address_key UNIQUE (chain, address),
  -- The composite key the activity rows point at.
  CONSTRAINT followed_wallets_id_chain_key UNIQUE (id, chain),
  -- Solana has no chain id; every EVM chain has one.
  CONSTRAINT followed_wallets_chain_id_chk CHECK ((chain = 'solana') = (chain_id IS NULL)),
  -- A reason only on a failed read.
  CONSTRAINT followed_wallets_read_reason_chk CHECK ((read_status = 'unavailable') = (read_reason IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS followed_wallet_activity (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id        UUID NOT NULL,
  chain            TEXT NOT NULL,
  latest           TEXT NOT NULL CHECK (char_length(latest) BETWEEN 1 AND 128),
  count            INTEGER NOT NULL CHECK (count BETWEEN 1 AND 50),
  capped           BOOLEAN NOT NULL DEFAULT false,
  direction        TEXT CHECK (direction IS NULL OR direction IN ('sent', 'received', 'self')),
  detected_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  acknowledged_at  TIMESTAMPTZ,
  CONSTRAINT followed_wallet_activity_wallet_fkey FOREIGN KEY (wallet_id, chain)
    REFERENCES followed_wallets (id, chain) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT followed_wallet_activity_wallet_latest_key UNIQUE (wallet_id, latest),
  -- Solana carries no direction; on EVM the newest transaction always has one.
  CONSTRAINT followed_wallet_activity_direction_chk CHECK ((chain = 'solana') = (direction IS NULL))
);

-- The poller's read: the least recently checked wallet first, never-read first.
CREATE INDEX IF NOT EXISTS followed_wallets_due_idx
  ON followed_wallets (checked_at ASC NULLS FIRST, created_at);

-- The replay: notices the user has not closed, newest first.
CREATE INDEX IF NOT EXISTS followed_wallet_activity_unacked_idx
  ON followed_wallet_activity (detected_at DESC) WHERE acknowledged_at IS NULL;
