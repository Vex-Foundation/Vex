-- 186: soul user time zone. The user's chosen IANA time zone, read at
-- hydration and used by the runtime clock's "Current time local (...)" line.
--
-- Nullable: null means "follow this device's zone" (TZ, then the OS zone,
-- then UTC; see `src/vex-agent/engine/runtime-clock.ts`). Zone validity is
-- checked by `Intl.DateTimeFormat` at the write boundaries
-- (`src/vex-agent/profile/rules.ts`); this CHECK is a defensive shape margin
-- only, mirroring the 042 pattern: a stored zone is never blank and never
-- longer than 64 characters (the longest IANA name is 32).
--
-- 185 is taken by an open branch.
--
-- Idempotent: re-running the file is a no-op (IF NOT EXISTS on the column,
-- scoped pg_constraint guard on the CHECK).

ALTER TABLE soul ADD COLUMN IF NOT EXISTS user_timezone TEXT;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'soul_user_timezone_shape'
       AND conrelid = 'soul'::regclass
  ) THEN
    ALTER TABLE soul ADD CONSTRAINT soul_user_timezone_shape
      CHECK (
        user_timezone IS NULL
        OR (btrim(user_timezone) <> '' AND char_length(user_timezone) <= 64)
      );
  END IF;
END $$;
