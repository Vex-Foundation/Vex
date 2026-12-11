import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decodeSessionModelSource,
  encodeSessionModelSource,
} from "../../../vex-agent/db/repos/session-model.js";

const sql = readFileSync(
  resolve(process.cwd(), "src/vex-agent/db/migrations/192_sessions_model_source.sql"),
  "utf8",
);

describe("a chat's chosen source (migration 192)", () => {
  it("the column is nullable, idempotent, and only rides a pick", () => {
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS model_source TEXT");
    expect(sql).toContain("sessions_model_source_chk");
    expect(sql).toContain("model_provider IS NOT NULL");
    expect(sql).toContain("^key:[A-Za-z0-9_-]{1,64}$");
    // The column holds an id, never the key itself.
    expect(sql).not.toMatch(/api_?key\s+TEXT/i);
  });

  it("encodes a key by its id, Vex Inference as vex, and the default as null", () => {
    expect(encodeSessionModelSource(undefined)).toBeNull();
    expect(encodeSessionModelSource({ kind: "vex" })).toBe("vex");
    expect(encodeSessionModelSource({ kind: "key", keyId: "k_0123456789abcdef" })).toBe("key:k_0123456789abcdef");
  });

  it("reads back what it wrote, and anything it cannot read as the default", () => {
    expect(decodeSessionModelSource("vex")).toEqual({ kind: "vex" });
    expect(decodeSessionModelSource("key:legacy-openrouter")).toEqual({ kind: "key", keyId: "legacy-openrouter" });
    for (const value of [null, undefined, "", "key:", "key:has space", "VEX", "openrouter", `key:${"x".repeat(65)}`]) {
      expect(decodeSessionModelSource(value)).toBeUndefined();
    }
  });
});
