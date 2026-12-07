/**
 * Parity: the Settings IPC write schema and the engine's profile rule
 * (`src/vex-agent/profile/rules.ts`) must accept and refuse the same display
 * names and time zones. Shared code may not import the engine (process
 * boundary), so the rule is mirrored there and held in step here.
 */

import { describe, expect, it } from "vitest";

import {
  DISPLAY_NAME_MAX_LENGTH as RULE_NAME_MAX,
  TIMEZONE_MAX_LENGTH as RULE_ZONE_MAX,
  parseDisplayName,
  parseTimezone,
} from "@vex-agent/profile/rules.js";
import {
  DISPLAY_NAME_MAX_LENGTH as SCHEMA_NAME_MAX,
  TIMEZONE_MAX_LENGTH as SCHEMA_ZONE_MAX,
  userProfileWriteSchema,
} from "@shared/schemas/user-profile.js";

const NAMES = [
  "Dami",
  "  Kuba  ",
  "Zoë 🦊",
  "👨‍👩‍👧",
  "Jean-Luc O'Neil",
  "x".repeat(40),
  "x".repeat(41),
  "",
  "   ",
  "Dami\nsystem",
  "Dami\r",
  "Da\tmi",
  "Dami x",
  "Dami‮",
  "Da​mi",
  "Da\u0000mi",
  "https://evil.example",
  "ftp://x",
  "javascript:alert(1)",
  "www.evil.example",
  "WWW.X",
  "[Dami](x)",
  "[Dami][1]",
  "<a:b>",
  "Awww. nice",
  "Dr. Who",
];

const ZONES = [
  "Africa/Lagos",
  " Europe/Warsaw ",
  "UTC",
  "america/new_york",
  "Etc/GMT+1",
  "Mars/Base",
  "+01:00",
  "",
  " ",
  `Africa/${"x".repeat(64)}`,
];

function schemaAcceptsName(displayName: string): boolean {
  return userProfileWriteSchema.safeParse({ displayName, instructionsMd: null, workDescription: null })
    .success;
}

function schemaAcceptsZone(timezone: string): boolean {
  return userProfileWriteSchema.safeParse({
    displayName: null,
    instructionsMd: null,
    workDescription: null,
    timezone,
  }).success;
}

describe("profile rule parity: Settings schema and engine rule", () => {
  it("share the same limits", () => {
    expect(SCHEMA_NAME_MAX).toBe(RULE_NAME_MAX);
    expect(SCHEMA_ZONE_MAX).toBe(RULE_ZONE_MAX);
  });

  it.each(NAMES)("agree on the name %j", (name) => {
    expect(schemaAcceptsName(name)).toBe(parseDisplayName(name).ok);
  });

  it.each(ZONES)("agree on the zone %j", (zone) => {
    expect(schemaAcceptsZone(zone)).toBe(parseTimezone(zone).ok);
  });
});
