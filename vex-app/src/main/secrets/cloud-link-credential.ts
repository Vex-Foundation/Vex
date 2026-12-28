/**
 * This computer's link to a VEX Cloud account, in the encrypted vault.
 *
 * One `extraSecrets` entry, so the pass is never copied into `process.env`
 * and no child process, Studio terminal or model tool inherits it. Written
 * and read only here, in main, and refused while the vault is locked. The
 * pass is never returned to the renderer and never logged.
 */

import { unlockSecretVault, writeSecretVaultExtraSecrets } from "@vex-lib/local-secret-vault.js";
import { z } from "zod";
import { requireUnlockedMasterPassword } from "./session.js";
import { unlockedSessionVaultOptions } from "./vault-key-cache.js";

const KEY = "cloud-link:v1";
/** Ids of links whose end Cloud confirmed: no secret, but written together with the removal. */
const ENDED_KEY = "cloud-link-ended:v1";
/** Far more than a person makes; the oldest go first. */
const ENDED_MAX = 500;
const endedSchema = z.array(z.string().min(1).max(64));

const storedLinkSchema = z.object({
  linkId: z.string().min(1).max(64),
  pass: z.string().regex(/^vxd_[A-Za-z0-9_-]{43}$/),
  /** How the person recognised the account: its email, or its wallet. */
  account: z.string().min(1).max(320),
  expiresAt: z.string().min(1).max(40),
  /**
   * `confirming`: saved just before Cloud was asked, so a lost answer leaves
   * no link this app has forgotten. `ending`: the user disconnected and Cloud
   * has not confirmed it yet; the pass is kept only to finish that.
   */
  status: z.enum(["confirming", "active", "ending"]),
});
export type StoredCloudLink = z.infer<typeof storedLinkSchema>;

export type CloudLinkRead =
  | { readonly kind: "locked" }
  | { readonly kind: "none" }
  | { readonly kind: "link"; readonly link: StoredCloudLink };

export class CloudLinkLockedError extends Error {
  override readonly name = "CloudLinkLockedError";
  constructor() {
    super("The vault is locked, so the VEX Cloud link cannot be changed.");
  }
}

let mutationTail: Promise<unknown> = Promise.resolve();

/** Store the link, or remove it with `null`. Throws `CloudLinkLockedError` while locked. */
export function writeCloudLink(link: StoredCloudLink | null): Promise<void> {
  const run = async (): Promise<void> => {
    const password = requireUnlockedMasterPassword();
    if (!password.ok) throw new CloudLinkLockedError();
    await writeSecretVaultExtraSecrets(
      password.data,
      { [KEY]: link === null ? null : JSON.stringify(storedLinkSchema.parse(link)) },
      unlockedSessionVaultOptions("secrets_write"),
    );
  };
  const result = mutationTail.then(run, run);
  mutationTail = result.catch(() => undefined);
  return result;
}

function parseEnded(raw: unknown): readonly string[] {
  if (typeof raw !== "string") return [];
  try {
    return endedSchema.parse(JSON.parse(raw));
  } catch {
    return [];
  }
}

/**
 * Removes the link because Cloud confirmed that it ended, and remembers that
 * in the same write. `writeCloudLink(null)` only forgets it here, which
 * proves nothing about Cloud.
 */
export function endCloudLink(linkId: string): Promise<void> {
  const run = async (): Promise<void> => {
    const password = requireUnlockedMasterPassword();
    if (!password.ok) throw new CloudLinkLockedError();
    const contents = await unlockSecretVault(password.data, unlockedSessionVaultOptions("secret_read"));
    const others = parseEnded(contents.extraSecrets?.[ENDED_KEY]).filter((id) => id !== linkId);
    await writeSecretVaultExtraSecrets(
      password.data,
      { [KEY]: null, [ENDED_KEY]: JSON.stringify([...others, linkId].slice(-ENDED_MAX)) },
      unlockedSessionVaultOptions("secrets_write"),
    );
  };
  const result = mutationTail.then(run, run);
  mutationTail = result.catch(() => undefined);
  return result;
}

/** True only when Cloud confirmed the end of this link. A locked vault answers false. */
export async function hasCloudLinkEnded(linkId: string): Promise<boolean> {
  const password = requireUnlockedMasterPassword();
  if (!password.ok) return false;
  try {
    const contents = await unlockSecretVault(password.data, unlockedSessionVaultOptions("secret_read"));
    return parseEnded(contents.extraSecrets?.[ENDED_KEY]).includes(linkId);
  } catch {
    return false;
  }
}

/** The stored link. An entry this version cannot read counts as none. */
export async function readCloudLink(): Promise<CloudLinkRead> {
  const password = requireUnlockedMasterPassword();
  if (!password.ok) return { kind: "locked" };
  let raw: unknown;
  try {
    const contents = await unlockSecretVault(password.data, unlockedSessionVaultOptions("secret_read"));
    raw = contents.extraSecrets?.[KEY];
  } catch {
    return { kind: "locked" };
  }
  if (typeof raw !== "string" || raw.length === 0) return { kind: "none" };
  try {
    return { kind: "link", link: storedLinkSchema.parse(JSON.parse(raw)) };
  } catch {
    return { kind: "none" };
  }
}
