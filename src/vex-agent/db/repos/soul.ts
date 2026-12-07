/**
 * Soul repo — singleton agent identity.
 */

import { queryOne, execute } from "../client.js";
import { jsonb } from "../params.js";

interface SoulRow { content_md: string; pfp_url: string | null; updated_at: string }

export async function getSoul(): Promise<{ contentMd: string; pfpUrl: string | null } | null> {
  const row = await queryOne<SoulRow>("SELECT content_md, pfp_url FROM soul WHERE id = 1");
  if (!row || !row.content_md) return null;
  return { contentMd: row.content_md, pfpUrl: row.pfp_url };
}

export async function upsertSoul(contentMd: string, pfpUrl?: string): Promise<void> {
  await execute(
    `UPDATE soul SET content_md = $1, pfp_url = COALESCE($2, pfp_url), updated_at = NOW() WHERE id = 1`,
    [contentMd, pfpUrl ?? null],
  );
}

/**
 * User-configured "Vex setup" personalization — replaces the retired
 * persona.md file. `stylePreset`/`characteristics`/`riskAppetite` are
 * advisory-only (043): they NEVER affect approvals, permissions, or any
 * other safety/execution behavior. This repo layer stays string-loose —
 * enum membership is enforced at the IPC Zod boundary
 * (`vex-app/src/shared/schemas/user-profile.ts`) and defensively re-checked
 * (unknown tokens silently skipped) at prompt-render time
 * (`engine/prompts/identity.ts`).
 */
export interface UserProfile {
  readonly displayName: string | null;
  readonly instructionsMd: string | null;
  readonly workDescription: string | null;
  readonly stylePreset: string | null;
  /** Never null at this layer — an unset/invalid stored value reads back as `[]`. */
  readonly characteristics: readonly string[];
  readonly riskAppetite: string | null;
  /** The user's IANA time zone (186); null means follow this device's zone. */
  readonly timezone: string | null;
}

interface UserProfileRow {
  user_display_name: string | null;
  user_instructions_md: string | null;
  user_work_description: string | null;
  user_style_preset: string | null;
  user_risk_appetite: string | null;
  user_characteristics: unknown;
  user_timezone: string | null;
}

/**
 * `user_characteristics` is untrusted until validated (043 CHECK only
 * guarantees "JSON array", not "array of strings"). Anything other than a
 * JSON array of strings — wrong shape, corrupt row, pre-migration null —
 * degrades to "no traits set" rather than surfacing a bad value.
 */
function parseCharacteristics(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) return [];
  return raw.every((entry): entry is string => typeof entry === "string") ? raw : [];
}

/** Missing row (should not happen — `soul` is a seeded singleton) degrades to all-null/empty. */
export async function getUserProfile(): Promise<UserProfile> {
  const row = await queryOne<UserProfileRow>(
    `SELECT user_display_name, user_instructions_md, user_work_description,
            user_style_preset, user_risk_appetite, user_characteristics,
            user_timezone
       FROM soul WHERE id = 1`,
  );
  return {
    displayName: row?.user_display_name ?? null,
    instructionsMd: row?.user_instructions_md ?? null,
    workDescription: row?.user_work_description ?? null,
    stylePreset: row?.user_style_preset ?? null,
    riskAppetite: row?.user_risk_appetite ?? null,
    characteristics: parseCharacteristics(row?.user_characteristics ?? null),
    timezone: row?.user_timezone ?? null,
  };
}

/**
 * A partial profile write. A key that is absent (or `undefined`) keeps the
 * stored value; a `null` key clears it (for `characteristics`, `[]` clears).
 */
export type UserProfilePatch = { readonly [K in keyof UserProfile]?: UserProfile[K] };

/** Thrown for a patch that names no profile field: there is nothing to write. */
export class EmptyUserProfilePatchError extends Error {
  constructor() {
    super("setUserProfile: the patch names no profile field");
    this.name = "EmptyUserProfilePatchError";
  }
}

/** Each patchable field and its column, in one fixed order. */
const USER_PROFILE_COLUMNS: ReadonlyArray<{
  readonly key: keyof UserProfile;
  readonly column: string;
  readonly cast?: "jsonb";
}> = [
  { key: "displayName", column: "user_display_name" },
  { key: "instructionsMd", column: "user_instructions_md" },
  { key: "workDescription", column: "user_work_description" },
  { key: "stylePreset", column: "user_style_preset" },
  { key: "riskAppetite", column: "user_risk_appetite" },
  { key: "characteristics", column: "user_characteristics", cast: "jsonb" },
  { key: "timezone", column: "user_timezone" },
];

/**
 * Patch semantics: one UPDATE over only the keys present, so a caller that
 * sets one field (a name-only save, an agent tool) never clears the others.
 * An empty patch is refused rather than turned into a no-op write.
 */
export async function setUserProfile(patch: UserProfilePatch): Promise<void> {
  const assignments: string[] = [];
  const values: unknown[] = [];
  for (const { key, column, cast } of USER_PROFILE_COLUMNS) {
    const value = patch[key];
    if (value === undefined) continue;
    values.push(cast === "jsonb" ? jsonb(value) : value);
    assignments.push(`${column} = $${values.length}${cast === "jsonb" ? "::jsonb" : ""}`);
  }
  if (assignments.length === 0) throw new EmptyUserProfilePatchError();
  await execute(
    `UPDATE soul SET ${assignments.join(", ")}, updated_at = NOW() WHERE id = 1`,
    values,
  );
}
