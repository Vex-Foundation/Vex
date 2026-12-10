-- 190: the member's own profile picture (Settings > Profile > Picture). VEX
-- Cloud keeps one per member (its `user_avatars`, PLAN D47); desktop has one
-- local user, so this is a singleton, like `soul`.
--
-- WHAT IT HOLDS. The picture's bytes as the renderer sent them (a 256 x 256
-- JPEG cut from the centre of the file the person chose), the type read from
-- those bytes by their magic number, never from a file name, and when it was
-- last set. The write boundary (`vex-app/src/shared/schemas/profile-picture.ts`,
-- checked in both the preload and main) refuses anything but a JPEG, PNG or
-- WebP of at most 200 KB and at most 1024 px a side; the CHECKs here are the
-- defensive margin under it.
--
-- WHERE IT GOES. Only to the person's own screens, through main's
-- `vex.settings.getProfilePicture`. No prompt, tool, Studio or MCP surface
-- reads this table, and nothing sends it off the machine.
--
-- No row means no picture: Remove deletes the row.
--
-- Idempotent: re-running the file is a no-op (CREATE TABLE IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS user_profile_picture (
  id          SMALLINT PRIMARY KEY DEFAULT 1,
  mime        TEXT NOT NULL,
  bytes       BYTEA NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- One local user, one picture.
  CONSTRAINT user_profile_picture_singleton CHECK (id = 1),
  CONSTRAINT user_profile_picture_mime_chk CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp')),
  -- 200 KB, the boundary's own cap (Cloud's MAX_AVATAR_BYTES).
  CONSTRAINT user_profile_picture_size_chk CHECK (octet_length(bytes) BETWEEN 1 AND 204800)
);
