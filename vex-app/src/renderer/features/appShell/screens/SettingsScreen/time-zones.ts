/**
 * The time zones the Settings Profile section offers: every IANA zone this
 * runtime's `Intl` knows, plus UTC, sorted. A runtime without
 * `Intl.supportedValuesOf` offers UTC only, so the list never names a zone
 * the write schema would refuse.
 */

type SupportedValuesOf = (key: "timeZone") => string[];

/**
 * All selectable zones, UTC first. `supportedValuesOf` is injectable for
 * tests; `null` stands for a runtime without it.
 */
export function listTimeZones(
  supportedValuesOf: SupportedValuesOf | null = readSupportedValuesOf(),
): readonly string[] {
  let zones: string[] = [];
  try {
    zones = supportedValuesOf === null ? [] : supportedValuesOf("timeZone");
  } catch {
    zones = [];
  }
  const rest = [...new Set(zones.filter((zone) => zone !== "UTC"))].sort();
  return ["UTC", ...rest];
}

function readSupportedValuesOf(): SupportedValuesOf | null {
  const fn: unknown = (Intl as { supportedValuesOf?: unknown }).supportedValuesOf;
  return typeof fn === "function" ? (key) => (fn as SupportedValuesOf).call(Intl, key) : null;
}

/** This device's zone, as `Intl` resolves it; UTC when it names none. */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** A zone as people read it: "America/New_York" -> "America/New York". */
export function timeZoneLabel(zone: string): string {
  return zone.replace(/_/g, " ");
}

/**
 * The zones matching a search, best first: a zone whose city starts with the
 * query, then any zone containing it. Case, spaces and underscores are ignored.
 */
export function searchTimeZones(zones: readonly string[], query: string, limit = 8): readonly string[] {
  const needle = normalize(query);
  if (needle === "") return [];
  const starts: string[] = [];
  const contains: string[] = [];
  for (const zone of zones) {
    const hay = normalize(zone);
    const city = normalize(zone.slice(zone.lastIndexOf("/") + 1));
    if (city.startsWith(needle)) starts.push(zone);
    else if (hay.includes(needle)) contains.push(zone);
  }
  return [...starts, ...contains].slice(0, limit);
}

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_]+/g, "");
}
