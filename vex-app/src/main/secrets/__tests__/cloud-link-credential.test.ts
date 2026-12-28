/** The VEX Cloud link through the REAL encrypted vault on a temp file. */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const vaultDir = mkdtempSync(join(tmpdir(), "vex-cloud-link-vault-"));
const vaultFile = join(vaultDir, "secrets.vault");
const session = vi.hoisted(() => ({ unlocked: true }));

vi.mock("../session.js", () => ({
  requireUnlockedMasterPassword: () =>
    session.unlocked ? { ok: true, data: "correct horse battery staple" } : { ok: false, error: { code: "locked" } },
}));
vi.mock("../vault-key-cache.js", () => ({
  unlockedSessionVaultOptions: () => ({ filePath: vaultFile }),
}));

import { writeSecretVaultExtraSecrets } from "@vex-lib/local-secret-vault.js";
import { CloudLinkLockedError, endCloudLink, hasCloudLinkEnded, readCloudLink, type StoredCloudLink, writeCloudLink } from "../cloud-link-credential.js";

const LINK: StoredCloudLink = {
  linkId: "link-1",
  pass: `vxd_${"p".repeat(43)}`,
  account: "me@example.com",
  expiresAt: "2027-12-26T00:00:00.000Z",
  status: "active",
};

beforeEach(() => {
  session.unlocked = true;
});
afterAll(() => rmSync(vaultDir, { recursive: true, force: true }));

describe("the VEX Cloud link in the vault", () => {
  it("is written, read back and removed, never in plain text and never in the environment", async () => {
    await writeCloudLink(LINK);
    expect(await readCloudLink()).toEqual({ kind: "link", link: LINK });
    expect(readFileSync(vaultFile, "utf8")).not.toContain(LINK.pass);
    expect(JSON.stringify(process.env)).not.toContain(LINK.pass);
    await writeCloudLink(null);
    expect(await readCloudLink()).toEqual({ kind: "none" });
  });

  it("cannot be read or changed while the vault is locked", async () => {
    session.unlocked = false;
    expect(await readCloudLink()).toEqual({ kind: "locked" });
    await expect(writeCloudLink(LINK)).rejects.toBeInstanceOf(CloudLinkLockedError);
  });

  it("remembers a link whose end Cloud confirmed, and not one that was only removed here", async () => {
    await writeCloudLink(LINK);
    await writeCloudLink(null);
    expect(await hasCloudLinkEnded("link-1")).toBe(false);
    await writeCloudLink(LINK);
    await endCloudLink("link-1");
    expect(await readCloudLink()).toEqual({ kind: "none" });
    await writeCloudLink({ ...LINK, linkId: "link-2" });
    await endCloudLink("link-2");
    await endCloudLink("link-2");
    expect(await Promise.all(["link-1", "link-2", "link-3"].map(hasCloudLinkEnded))).toEqual([true, true, false]);
    session.unlocked = false;
    expect(await hasCloudLinkEnded("link-1")).toBe(false);
    await expect(endCloudLink("link-1")).rejects.toBeInstanceOf(CloudLinkLockedError);
    // Many real key derivations: slow on a Windows CI machine.
  }, 60_000);

  it("an entry this version cannot read counts as no link", async () => {
    await writeSecretVaultExtraSecrets(
      "correct horse battery staple",
      { "cloud-link:v1": '{"status":"from the future"}' },
      { filePath: vaultFile },
    );
    expect(await readCloudLink()).toEqual({ kind: "none" });
  });
});
