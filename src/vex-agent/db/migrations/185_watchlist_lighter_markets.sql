-- WATCHLIST AND PRICE ALERTS ON LIGHTER MARKETS: widen 184's two tables so a
-- row can follow, or alert on, a Lighter perp or spot market as well as a DEX
-- token.
--
-- NOTHING HERE TRADES. A Lighter row is still a bookmark or a notify-once
-- condition; no column names an account, an order or an amount.
--
-- asset_kind     'token' (184's rows, unchanged), 'lighter_perp' or
--                'lighter_spot'.
-- A Lighter row:
--   chain        the Lighter environment, 'core' or 'rhc'. Core and RHC are
--                separate catalogues, so the environment is part of the key.
--   address      the market id in that environment's catalogue, as decimal
--                text (0 to 65535).
--   asset_key    'lighter:<environment>:<market id>', unique as before.
--   quote_asset  what the price is in: USDC on Core perps, USDG on RHC perps,
--                and the symbol's own quote on spot ('ETH/USDC' -> USDC).
--                Required on a Lighter row.
-- A token row keeps quote_asset NULL: its price is USD, as in 184.
--
-- The market id is bounded by a pattern, never a cast: a CHECK's terms have no
-- fixed evaluation order, and a cast would throw on a token's address.
--
-- IDEMPOTENT: every constraint is dropped if it exists and added again, and
-- the column is added only if it is missing.

ALTER TABLE watchlist_items ADD COLUMN IF NOT EXISTS quote_asset TEXT;
ALTER TABLE price_alerts ADD COLUMN IF NOT EXISTS quote_asset TEXT;

ALTER TABLE watchlist_items DROP CONSTRAINT IF EXISTS watchlist_items_asset_kind_check;
ALTER TABLE watchlist_items ADD CONSTRAINT watchlist_items_asset_kind_check
  CHECK (asset_kind IN ('token', 'lighter_perp', 'lighter_spot'));

ALTER TABLE price_alerts DROP CONSTRAINT IF EXISTS price_alerts_asset_kind_check;
ALTER TABLE price_alerts ADD CONSTRAINT price_alerts_asset_kind_check
  CHECK (asset_kind IN ('token', 'lighter_perp', 'lighter_spot'));

ALTER TABLE watchlist_items DROP CONSTRAINT IF EXISTS watchlist_items_quote_asset_check;
ALTER TABLE watchlist_items ADD CONSTRAINT watchlist_items_quote_asset_check
  CHECK (quote_asset IS NULL OR quote_asset ~ '^[A-Za-z0-9]{1,16}$');

ALTER TABLE price_alerts DROP CONSTRAINT IF EXISTS price_alerts_quote_asset_check;
ALTER TABLE price_alerts ADD CONSTRAINT price_alerts_quote_asset_check
  CHECK (quote_asset IS NULL OR quote_asset ~ '^[A-Za-z0-9]{1,16}$');

-- The shape of each kind. A token keeps no quote asset; a Lighter market names
-- its environment, its market id, its key and its quote asset.
ALTER TABLE watchlist_items DROP CONSTRAINT IF EXISTS watchlist_items_kind_shape_chk;
ALTER TABLE watchlist_items ADD CONSTRAINT watchlist_items_kind_shape_chk CHECK (
  (asset_kind = 'token' AND quote_asset IS NULL)
  OR (
    asset_kind IN ('lighter_perp', 'lighter_spot')
    AND chain IN ('core', 'rhc')
    AND address ~ '^(0|[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])$'
    AND asset_key = 'lighter:' || chain || ':' || address
    AND quote_asset IS NOT NULL
  )
);

ALTER TABLE price_alerts DROP CONSTRAINT IF EXISTS price_alerts_kind_shape_chk;
ALTER TABLE price_alerts ADD CONSTRAINT price_alerts_kind_shape_chk CHECK (
  (asset_kind = 'token' AND quote_asset IS NULL)
  OR (
    asset_kind IN ('lighter_perp', 'lighter_spot')
    AND chain IN ('core', 'rhc')
    AND address ~ '^(0|[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])$'
    AND asset_key = 'lighter:' || chain || ':' || address
    AND quote_asset IS NOT NULL
  )
);
