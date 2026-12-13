/**
 * v17: Studio's last project becomes persisted state.
 *
 * The hop first stored the whole LAST STUDIO LOCATION, `runtimeMode` and
 * `activeProjectId`, so a relaunch reopened Studio. Owner decision,
 * 2026-12-13: every launch opens the Agent shell instead, so the mode left
 * the whitelist and the hop seeds only the project id. This suite pins the
 * hop and the properties that make storing the id safe - the payload is
 * expanded, never rewritten, and a reader from before the hop is unaffected
 * because it does not whitelist the key.
 *
 * The COERCION of the id, and the merge dropping a stored mode, are pinned
 * next door in `uiStore-persist-hardening.test.ts`, and the id's EXISTENCE
 * check (an id the project list does not contain opens nothing) in
 * `StudioCenter.test.tsx`.
 */

import { describe, expect, it } from "vitest";
import {
  migrateUiState,
  PERSISTED_UI_KEYS,
} from "../uiStore/persistence.js";

describe("uiStore v17 - the last Studio location", () => {
  it("seeds a pre-v17 payload with the values a fresh install has", () => {
    const before = { themePreference: "system", bookOpen: true };
    const after = migrateUiState(before, 16) as Record<string, unknown>;

    expect(after["activeProjectId"]).toBeNull();
    // The mode is no longer seeded: it is not persisted at all.
    expect(after).not.toHaveProperty("runtimeMode");
    // EXPAND-ONLY at v17: every key the old payload carried is still there.
    // The theme slot is the one a LATER hop rewrites: v23 lands every stored
    // choice on the dark room.
    expect(after["themePreference"]).toBe("chronos");
    expect(after["bookOpen"]).toBe(true);
  });

  it("never overwrites a project a current-version payload already carries", () => {
    const stored = {
      runtimeMode: "studio",
      activeProjectId: "9c1b0e8e-0000-4000-8000-000000000000",
    };
    const after = migrateUiState(stored, 17) as Record<string, unknown>;

    expect(after["activeProjectId"]).toBe("9c1b0e8e-0000-4000-8000-000000000000");
  });

  it("keeps a pre-v17 project id rather than seeding over it", () => {
    const stored = { activeProjectId: "9c1b0e8e-0000-4000-8000-000000000000" };
    const after = migrateUiState(stored, 16) as Record<string, unknown>;

    expect(after["activeProjectId"]).toBe("9c1b0e8e-0000-4000-8000-000000000000");
  });

  it("leaves a payload that is not an object alone", () => {
    expect(migrateUiState(null, 1)).toBeNull();
    expect(migrateUiState("vex-ui", 1)).toBe("vex-ui");
  });

  it("whitelists the project id and not the mode", () => {
    expect(PERSISTED_UI_KEYS).toContain("activeProjectId");
    expect(PERSISTED_UI_KEYS).not.toContain("runtimeMode");
  });
});
