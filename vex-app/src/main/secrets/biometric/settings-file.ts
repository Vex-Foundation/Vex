/**
 * The person's Touch ID / Windows Hello choice, on disk.
 *
 * NO SECRET LIVES HERE. The file says whether the feature is on, which kind,
 * a digest of the enrolled-finger state at the moment it was turned on (so a
 * finger added or removed while Vex was closed is caught at the first unlock
 * after launch; the digest is the OS's opaque state hash, hashed again by the
 * addon, and reveals nothing about a fingerprint), and a notice main owes the
 * person when the feature switched itself off. The sealed password is held in
 * memory on macOS and in a separate DPAPI-wrapped record on Windows.
 */

import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { biometricKindSchema, biometricNoticeSchema } from "@shared/schemas/biometric-unlock.js";

export const biometricSettingsSchema = z
  .object({
    version: z.literal(1),
    enabled: z.boolean(),
    kind: biometricKindSchema.nullable(),
    stateHash: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
    notice: biometricNoticeSchema.nullable(),
  })
  .strict();
export type BiometricSettings = z.infer<typeof biometricSettingsSchema>;

export const DEFAULT_BIOMETRIC_SETTINGS: BiometricSettings = Object.freeze({
  version: 1,
  enabled: false,
  kind: null,
  stateHash: null,
  notice: null,
});

/** A missing or unreadable file is "off": the safe reading. */
export async function readBiometricSettings(filePath: string): Promise<BiometricSettings> {
  try {
    const parsed = biometricSettingsSchema.safeParse(JSON.parse(await fs.readFile(filePath, "utf8")));
    return parsed.success ? parsed.data : DEFAULT_BIOMETRIC_SETTINGS;
  } catch {
    return DEFAULT_BIOMETRIC_SETTINGS;
  }
}

export async function writeBiometricSettings(filePath: string, value: BiometricSettings): Promise<void> {
  const validated = biometricSettingsSchema.parse(value);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify(validated, null, 2), { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, filePath);
  } catch (cause) {
    await fs.unlink(tmp).catch(() => undefined);
    throw cause;
  }
}
