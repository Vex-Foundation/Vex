/**
 * The member's own profile picture (migration 190): one row for the one local
 * user, or none.
 *
 * This repo stores and returns bytes; it does not judge them. The type and
 * size are checked at the IPC boundary (`vex-app/src/shared/schemas/
 * profile-picture.ts`, in the preload and again in main) before a write gets
 * here, and the table's CHECKs refuse anything outside the same bounds.
 *
 * PRIVATE TO THE PERSON'S OWN SCREENS. Only main's Settings IPC
 * (`vex-app/src/main/ipc/settings-profile-picture.ts`) imports this file. No
 * prompt, tool, Studio or MCP surface reads it, and nothing here logs or sends
 * the bytes anywhere (`src/__tests__/vex-agent/db/repos/profile-picture.test.ts`
 * keeps it that way).
 */

import { execute, queryOne } from "../client.js";

export type ProfilePictureMime = "image/jpeg" | "image/png" | "image/webp";

export interface StoredProfilePicture {
  readonly mime: string;
  readonly bytes: Uint8Array;
  readonly updatedAt: Date;
}

interface ProfilePictureRow {
  mime: string;
  bytes: Uint8Array;
  updated_at: Date;
}

/** The stored picture, or null when none is set. */
export async function getProfilePicture(): Promise<StoredProfilePicture | null> {
  const row = await queryOne<ProfilePictureRow>(
    "SELECT mime, bytes, updated_at FROM user_profile_picture WHERE id = 1",
  );
  if (row === null) return null;
  return { mime: row.mime, bytes: new Uint8Array(row.bytes), updatedAt: row.updated_at };
}

/** Stores the picture in place of any earlier one. */
export async function setProfilePicture(picture: {
  readonly mime: ProfilePictureMime;
  readonly bytes: Uint8Array;
}): Promise<void> {
  await execute(
    `INSERT INTO user_profile_picture (id, mime, bytes, updated_at)
     VALUES (1, $1, $2, NOW())
     ON CONFLICT (id) DO UPDATE
       SET mime = EXCLUDED.mime, bytes = EXCLUDED.bytes, updated_at = EXCLUDED.updated_at`,
    [picture.mime, Buffer.from(picture.bytes.buffer, picture.bytes.byteOffset, picture.bytes.byteLength)],
  );
}

/** Deletes the picture, if any; removing none is a no-op. */
export async function clearProfilePicture(): Promise<void> {
  await execute("DELETE FROM user_profile_picture WHERE id = 1");
}
