/**
 * Integration: the soul repo's user profile write against real Postgres.
 * `setUserProfile` takes a patch: a missing key keeps the stored value, a
 * null key clears it, and an empty patch is refused before any write.
 */

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { closePool, execute } from "@vex-agent/db/client.js";
import {
  EmptyUserProfilePatchError,
  getUserProfile,
  setUserProfile,
  type UserProfile,
} from "@vex-agent/db/repos/soul.js";

const FULL: UserProfile = {
  displayName: "Kuba",
  instructionsMd: "Tone: concise.",
  workDescription: "Trader",
  stylePreset: "frank",
  characteristics: ["warm", "emoji"],
  riskAppetite: "balanced",
  timezone: "Africa/Lagos",
};

async function clearProfile(): Promise<void> {
  await execute(
    `UPDATE soul SET user_display_name = NULL, user_instructions_md = NULL,
       user_work_description = NULL, user_style_preset = NULL,
       user_risk_appetite = NULL, user_characteristics = NULL,
       user_timezone = NULL
     WHERE id = 1`,
  );
}

// A full reset in an earlier file of this lane (`resetDb` TRUNCATEs every
// table) removes the singleton row migration 001 seeds, so restore it.
beforeEach(async () => {
  await execute("INSERT INTO soul (id) VALUES (1) ON CONFLICT DO NOTHING");
  await clearProfile();
});

afterAll(async () => {
  await clearProfile();
  await closePool();
});

describe("soul user profile: patch writes", () => {
  it("writes every field of a full patch", async () => {
    await setUserProfile(FULL);
    expect(await getUserProfile()).toEqual(FULL);
  });

  it("a name-only write keeps the instructions, style preset and traits", async () => {
    await setUserProfile(FULL);
    await setUserProfile({ displayName: "Dami" });
    expect(await getUserProfile()).toEqual({ ...FULL, displayName: "Dami" });
  });

  it("treats an undefined key as missing", async () => {
    await setUserProfile(FULL);
    await setUserProfile({ displayName: "Dami", instructionsMd: undefined });
    expect((await getUserProfile()).instructionsMd).toBe("Tone: concise.");
  });

  it("a null key clears only that field, and [] clears the traits", async () => {
    await setUserProfile(FULL);
    await setUserProfile({ instructionsMd: null, characteristics: [] });
    expect(await getUserProfile()).toEqual({
      ...FULL,
      instructionsMd: null,
      characteristics: [],
    });
  });

  it("refuses an empty patch and writes nothing", async () => {
    await setUserProfile(FULL);
    await expect(setUserProfile({})).rejects.toBeInstanceOf(EmptyUserProfilePatchError);
    expect(await getUserProfile()).toEqual(FULL);
  });
});

describe("soul user profile: the time zone", () => {
  it("reads null until a zone is stored", async () => {
    expect((await getUserProfile()).timezone).toBeNull();
  });

  it("writes and reads a zone", async () => {
    await setUserProfile({ timezone: "Europe/Warsaw" });
    expect((await getUserProfile()).timezone).toBe("Europe/Warsaw");
  });

  it("a save from the setup dialog, which sends no zone, keeps the stored zone", async () => {
    await setUserProfile({ timezone: "Africa/Lagos" });
    // The dialog's write: every personalization field, and no timezone key.
    await setUserProfile({
      displayName: "Kuba",
      instructionsMd: null,
      workDescription: null,
      stylePreset: null,
      characteristics: [],
      riskAppetite: null,
    });
    const profile = await getUserProfile();
    expect(profile.displayName).toBe("Kuba");
    expect(profile.timezone).toBe("Africa/Lagos");
  });

  it("a null zone clears it back to following the device", async () => {
    await setUserProfile({ timezone: "Africa/Lagos" });
    await setUserProfile({ timezone: null });
    expect((await getUserProfile()).timezone).toBeNull();
  });
});
