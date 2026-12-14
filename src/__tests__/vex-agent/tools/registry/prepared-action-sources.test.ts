/**
 * The prepared-action source table is the ONE list the `dryRun` refusal reads
 * (`protocols/runtime/preview-flag.ts`), so it must name every tool the
 * follow-up validator maps from. This suite proves it from the validator's
 * behaviour, not from tool names: any tool identity the validator does not
 * answer `unknown_mapping` for, against any follow-up target, is a source.
 */

import { describe, expect, it } from "vitest";
import type { PreparedActionFollowUp } from "@vex-agent/tools/types.js";
import { PROTOCOL_TOOLS } from "@vex-agent/tools/protocols/catalog.js";
import { getAllTools } from "@vex-agent/tools/registry/lookup.js";
import { validatePreparedActionFollowUp } from "@vex-agent/tools/registry/prepared-action-follow-ups.js";
import {
  PREPARED_ACTION_FOLLOW_UP_SOURCES,
  isPreparedActionFollowUpSource,
} from "@vex-agent/tools/registry/prepared-action-sources.js";

const IDENTITIES = [
  ...PROTOCOL_TOOLS.map((tool) => tool.toolId),
  ...getAllTools().map((tool) => tool.name),
];

/** One malformed candidate per possible target: a protocol execute, or an internal tool by name. */
const CANDIDATES: readonly PreparedActionFollowUp[] = [
  ...PROTOCOL_TOOLS.map((tool): PreparedActionFollowUp => ({
    toolName: "execute_tool",
    args: { toolId: tool.toolId, params: {} },
    expiresAt: "2030-01-01T00:00:00.000Z",
    approvalPreview: { toolName: tool.toolId, criticalArgs: {} },
  })),
  ...getAllTools().map((tool): PreparedActionFollowUp => ({
    toolName: tool.name,
    args: {},
    expiresAt: "2030-01-01T00:00:00.000Z",
    approvalPreview: { toolName: tool.name, criticalArgs: {} },
  })),
];

describe("the prepared-action source table", () => {
  it("names every identity the validator maps from, and nothing else", () => {
    const mapped = new Set<string>();
    for (const identity of IDENTITIES) {
      for (const candidate of CANDIDATES) {
        const validation = validatePreparedActionFollowUp(identity, candidate);
        if (validation.ok || validation.reason !== "unknown_mapping") mapped.add(identity);
      }
    }
    expect([...mapped].sort()).toEqual([...PREPARED_ACTION_FOLLOW_UP_SOURCES].sort());
  });

  it("every source is a live tool identity", () => {
    for (const source of PREPARED_ACTION_FOLLOW_UP_SOURCES) {
      expect(IDENTITIES).toContain(source);
    }
  });

  it("every protocol approval_prepare tool is a source, so the dryRun refusal covers it", () => {
    for (const tool of PROTOCOL_TOOLS.filter((manifest) => manifest.actionKind === "approval_prepare")) {
      expect(isPreparedActionFollowUpSource(tool.toolId)).toBe(true);
    }
  });
});
