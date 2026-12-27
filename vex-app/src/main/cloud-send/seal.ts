/**
 * A mark of exactly what one item would send besides words the user edits.
 *
 * The list gives it to the renderer and a pick gives it back, so an item that
 * changed since it was shown is refused. It is made with a key that lives and
 * ends with this process: it says nothing about the item, and fits no other.
 */

import { createHmac, randomBytes } from "node:crypto";
import type { CloudSendKind } from "@shared/schemas/cloud-send.js";
import type { Draft } from "./items.js";

/** Null for an item that cannot go. */
export type Seal = (kind: CloudSendKind, draft: Draft) => string | null;

export function createSeal(): Seal {
  const key = randomBytes(32);
  return (kind, { option, fixed }) =>
    fixed === null ? null : createHmac("sha256", key).update(JSON.stringify([kind, option.id, fixed])).digest("base64url");
}
