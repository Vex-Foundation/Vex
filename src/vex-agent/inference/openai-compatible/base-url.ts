/**
 * The custom address rule for an OpenAI-compatible endpoint.
 *
 * On Desktop the endpoint is the user's own choice on the user's own machine,
 * so a custom address is allowed, including a model served locally. What is
 * NOT allowed is sending a model key, a prompt or a wallet context over plain
 * http to anything but this machine:
 *
 *   - `https` is accepted for any host;
 *   - `http` is accepted ONLY when the host is exactly `localhost` or
 *     `127.0.0.1`, as written by the user. A name that merely starts with
 *     `localhost` (`localhost.evil.com`), a trailing-dot or numeric spelling of
 *     the loopback (`localhost.`, `127.1`, `0x7f.1`), and a public name that
 *     happens to resolve to a loopback address are all refused: the check is
 *     on the literal host, never on what a resolver says;
 *   - userinfo (`user:pass@host`) is refused for every scheme, because it is
 *     the classic way to make an address read as one host and connect to
 *     another (`http://localhost@evil.com`), and a credential belongs in the
 *     vault, not in a URL;
 *   - a query string or fragment is refused: the address is a base the
 *     transport appends paths to.
 *
 * The result is normalised (lowercase scheme and host, no trailing slash) so
 * one endpoint is one stored value.
 */

/** Hosts plain http may reach: this machine, spelled exactly. */
const HTTP_LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);

/** Longest address accepted; far beyond any real base URL. */
const MAX_BASE_URL_LENGTH = 2048;

export type BaseUrlRejection =
  | "empty"
  | "too_long"
  | "malformed"
  | "unsupported_scheme"
  | "http_not_loopback"
  | "userinfo"
  | "query_or_fragment";

export type BaseUrlCheck =
  | { readonly ok: true; readonly url: string; readonly loopback: boolean }
  | { readonly ok: false; readonly reason: BaseUrlRejection };

/**
 * The host exactly as written in `raw`'s authority, lowercased, without the
 * port. `null` when the authority cannot be read. Read from the RAW text on
 * purpose: the WHATWG parser rewrites `127.1` and `0x7f.1` to `127.0.0.1`,
 * which would let a spelling the user never typed pass an exact-match rule.
 */
function literalHost(raw: string): string | null {
  const match = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(raw);
  const authority = match?.[1];
  if (authority === undefined) return null;
  if (authority.includes("@")) return null;
  // IPv6 literal: `[::1]:8080`. Never a plain-http loopback here.
  if (authority.startsWith("[")) {
    const end = authority.indexOf("]");
    return end === -1 ? null : authority.slice(0, end + 1).toLowerCase();
  }
  const colon = authority.lastIndexOf(":");
  return (colon === -1 ? authority : authority.slice(0, colon)).toLowerCase();
}

/** Check and normalise a user-supplied OpenAI-compatible base URL. */
export function checkBaseUrl(input: string): BaseUrlCheck {
  const raw = input.trim();
  if (raw.length === 0) return { ok: false, reason: "empty" };
  if (raw.length > MAX_BASE_URL_LENGTH) return { ok: false, reason: "too_long" };
  // Control characters and whitespace inside an address are never legitimate,
  // and some parsers strip them silently, which would change the host.
  if (/[\s\u0000-\u001f\u007f\\]/.test(raw)) return { ok: false, reason: "malformed" };

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: "malformed" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, reason: "unsupported_scheme" };
  }
  if (parsed.username !== "" || parsed.password !== "" || /^[a-z]+:\/\/[^/?#]*@/i.test(raw)) {
    return { ok: false, reason: "userinfo" };
  }
  if (parsed.search !== "" || parsed.hash !== "" || raw.includes("?") || raw.includes("#")) {
    return { ok: false, reason: "query_or_fragment" };
  }
  if (parsed.hostname === "") return { ok: false, reason: "malformed" };

  const host = literalHost(raw);
  if (host === null) return { ok: false, reason: "malformed" };
  const loopback = HTTP_LOOPBACK_HOSTS.has(host) && parsed.hostname === host;
  if (parsed.protocol === "http:" && !loopback) {
    return { ok: false, reason: "http_not_loopback" };
  }

  const path = parsed.pathname.replace(/\/+$/, "");
  return { ok: true, url: `${parsed.protocol}//${parsed.host}${path}`, loopback };
}

/** True when `input` is an address the custom rule accepts. */
export function isAllowedBaseUrl(input: string): boolean {
  return checkBaseUrl(input).ok;
}
