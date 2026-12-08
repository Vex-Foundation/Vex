/**
 * Fixture loader for the keyless venue clients.
 *
 * Every fixture is a real response body captured from the venue's public
 * endpoint, stored as the venue's own `.json` bytes with a `.provenance.json`
 * sibling naming the endpoint, the request, the capture time and the sha256
 * of the bytes. The loader re-hashes on every read, so a fixture that is
 * edited or replaced fails loudly instead of quietly changing what the
 * clients are proven against. The same discipline as
 * `src/__tests__/dexscreener-site/_fixtures.ts`.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

export interface VenueFixtureProvenance {
  readonly fixture: string;
  readonly encoding: "json";
  readonly endpoint: string;
  readonly method: "GET" | "POST";
  readonly requestParams: Readonly<Record<string, unknown>>;
  readonly requestBody?: string;
  readonly requestHeaders: Readonly<Record<string, string>>;
  readonly capturedAt: string;
  readonly httpStatus: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly capturedBy: string;
  readonly note?: string;
}

export interface VenueFixture {
  /** The captured body, exactly as the venue sent it. */
  readonly body: string;
  readonly provenance: VenueFixtureProvenance;
}

export function loadVenueFixture(name: string): VenueFixture {
  const provenance = JSON.parse(
    readFileSync(path.join(FIXTURE_DIR, `${name}.provenance.json`), "utf8"),
  ) as VenueFixtureProvenance;
  const bytes = readFileSync(path.join(FIXTURE_DIR, `${name}.json`));
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== provenance.sha256) {
    throw new Error(`fixture ${name}.json hashes to ${digest} but its provenance records ${provenance.sha256}`);
  }
  if (bytes.byteLength !== provenance.bytes) {
    throw new Error(`fixture ${name}.json is ${bytes.byteLength} bytes but its provenance records ${provenance.bytes}`);
  }
  return { body: bytes.toString("utf8"), provenance };
}

/** The fixture as the HTTP response the venue sent. */
export function fixtureResponse(fixture: VenueFixture): Response {
  return new Response(fixture.body, {
    status: fixture.provenance.httpStatus,
    headers: { "content-type": "application/json" },
  });
}
