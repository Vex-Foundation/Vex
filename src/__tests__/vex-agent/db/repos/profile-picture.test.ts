/**
 * The profile picture repo (migration 190): the SQL it sends, and the line
 * that keeps the picture on the person's own screens.
 *
 * Regressions this catches:
 * - a write that is not an upsert on the singleton row (a second picture, or
 *   a replace that fails once one is set);
 * - bytes handed to the driver as anything but a Buffer of the same bytes;
 * - a read that returns the driver's Buffer view instead of a copy of it;
 * - any engine code (a prompt, a tool, Studio, MCP, the agent loop) that
 *   reads the table or imports the repo: only main's Settings IPC may.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockExecute = vi.fn();
const mockQueryOne = vi.fn();

vi.mock("@vex-agent/db/client.js", () => ({
  execute: (...a: unknown[]) => mockExecute(...a),
  query: vi.fn().mockResolvedValue([]),
  queryOne: (...a: unknown[]) => mockQueryOne(...a),
}));

const { clearProfilePicture, getProfilePicture, setProfilePicture } = await import(
  "@vex-agent/db/repos/profile-picture.js"
);

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

beforeEach(() => {
  vi.clearAllMocks();
  mockExecute.mockResolvedValue(1);
});

describe("profile picture repo", () => {
  it("reads null when no picture is set", async () => {
    mockQueryOne.mockResolvedValueOnce(null);
    expect(await getProfilePicture()).toBeNull();
    const [sql] = mockQueryOne.mock.calls[0] as [string];
    expect(sql).toMatch(/FROM user_profile_picture WHERE id = 1/);
  });

  it("reads the stored type, bytes and time", async () => {
    const at = new Date("2026-12-10T10:00:00Z");
    mockQueryOne.mockResolvedValueOnce({ mime: "image/jpeg", bytes: Buffer.from(JPEG), updated_at: at });
    const stored = await getProfilePicture();
    expect(stored?.mime).toBe("image/jpeg");
    expect(stored?.updatedAt).toBe(at);
    expect(stored?.bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(stored?.bytes ?? [])).toEqual(Array.from(JPEG));
  });

  it("writes the singleton row as an upsert, the bytes as a Buffer", async () => {
    await setProfilePicture({ mime: "image/jpeg", bytes: JPEG });
    const [sql, params] = mockExecute.mock.calls[0] as [string, unknown[]];
    expect(sql).toMatch(/INSERT INTO user_profile_picture \(id, mime, bytes, updated_at\)/);
    expect(sql).toMatch(/VALUES \(1, \$1, \$2, NOW\(\)\)/);
    expect(sql).toMatch(/ON CONFLICT \(id\) DO UPDATE/);
    expect(params[0]).toBe("image/jpeg");
    expect(Buffer.isBuffer(params[1])).toBe(true);
    expect(Array.from(params[1] as Buffer)).toEqual(Array.from(JPEG));
  });

  it("writes only the view's own bytes when handed a slice of a larger buffer", async () => {
    const backing = new Uint8Array([9, 9, ...JPEG, 9]);
    await setProfilePicture({ mime: "image/jpeg", bytes: backing.subarray(2, 2 + JPEG.length) });
    const [, params] = mockExecute.mock.calls[0] as [string, unknown[]];
    expect(Array.from(params[1] as Buffer)).toEqual(Array.from(JPEG));
  });

  it("clear deletes the singleton row", async () => {
    await clearProfilePicture();
    const [sql] = mockExecute.mock.calls[0] as [string];
    expect(sql).toBe("DELETE FROM user_profile_picture WHERE id = 1");
  });
});

/** Every .ts file under `dir`, skipping tests. */
function sourcesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      out.push(...sourcesUnder(full));
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

describe("the picture stays on the person's own screens", () => {
  const root = path.resolve(__dirname, "../../../../..");
  const repo = path.join(root, "src", "vex-agent", "db", "repos", "profile-picture.ts");
  const ipc = path.join(root, "vex-app", "src", "main", "ipc", "settings-profile-picture.ts");

  it("no engine, tool or library code reads the table or imports the repo", () => {
    const readers = sourcesUnder(path.join(root, "src")).filter((file) => {
      if (file === repo) return false;
      const text = readFileSync(file, "utf8");
      return /user_profile_picture|repos\/profile-picture/.test(text);
    });
    expect(readers.map((file) => path.relative(root, file))).toEqual([]);
  });

  it("in the app, only main's Settings IPC imports the repo", () => {
    const readers = sourcesUnder(path.join(root, "vex-app", "src")).filter((file) =>
      /repos\/profile-picture/.test(readFileSync(file, "utf8")),
    );
    expect(readers.map((file) => path.relative(root, file))).toEqual([path.relative(root, ipc)]);
  });
});
