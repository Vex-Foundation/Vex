/**
 * Whether an MCP server's web address may carry a sign-in.
 *
 * Such servers often hide one in the path. So a path passes only when every
 * part of it reads as words or a version, and a doubtful one is refused.
 */

import { holdsSecret } from "./secrets.js";

/** Parts that name the protocol and read as no word. */
const KNOWN: ReadonlySet<string> = new Set(["mcp", "sse", "http", "https", "rpc", "ws", "streamable", "streamablehttp", "modelcontextprotocol"]);

function decoded(path: string): string | null {
  let out = path;
  for (let turn = 0; turn < 3 && out.includes("%"); turn += 1) {
    try {
      out = decodeURIComponent(out);
    } catch {
      return null;
    }
  }
  return out.includes("%") ? null : out;
}

/** One word, a short number or a version, such as `docs`, `v2`, `context7`. */
function readsPlain(piece: string): boolean {
  if (KNOWN.has(piece.toLowerCase()) || /^v?\d{1,3}$/i.test(piece)) return true;
  const word = /^([A-Z]?[a-z]{1,12}|[A-Z]{2,5})\d?$/.exec(piece)?.[1]?.toLowerCase();
  if (word === undefined) return false;
  return word.length <= 3 || (/[aeiouy]/.test(word) && !/[^aeiouy]{5}/.test(word) && !/[aeiouy]{4}/.test(word));
}

function pathReadsPlain(part: string): boolean {
  const pieces = part.replace(/^@/, "").split(/[-_.]/);
  return part === "" || (pieces.length <= 5 && pieces.every(readsPlain));
}

/** A host name with digits all through it, or a long one with any. */
function hostHides(part: string): boolean {
  const mixed = /\d/.test(part) && /[a-z]/i.test(part);
  return mixed && (part.length >= 20 || (part.length >= 8 && (part.match(/\d+/g) ?? []).length > 1));
}

export function addressHoldsSecret(address: string): boolean {
  const url = new URL(address);
  const path = decoded(url.pathname);
  if (path === null || holdsSecret(address) || holdsSecret(path)) return true;
  return url.hostname.split(".").some(hostHides) || !path.split("/").every(pathReadsPlain);
}
