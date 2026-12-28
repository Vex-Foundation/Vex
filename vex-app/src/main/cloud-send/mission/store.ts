/** The mission store over the engine's own tables. The engine loads only when the user first asks. */

import { resolveFrozenDeadlineMs } from "@vex-agent/engine/mission/mission-deadline.js";
import type { MissionStore } from "./missions.js";

export const engineMissionStore: MissionStore = {
  facts: async (sessionId) =>
    (await import("@vex-agent/db/repos/mission-handover-facts.js")).readMissionHandoverFacts(sessionId),
  /** Estimates over the wallets the start was measured on; null when either is not known. */
  async money({ run }) {
    try {
      const [{ readMissionBaseline }, { getPortfolioValuation }] = await Promise.all([
        import("@vex-agent/engine/mission/baseline.js"),
        import("@vex-agent/db/repos/balances.js"),
      ]);
      const baseline = readMissionBaseline(run.baselineJson);
      if (baseline === null || baseline.portfolio === null) return { startUsd: null, nowUsd: null };
      const now = await getPortfolioValuation([...baseline.scope.addresses]);
      return { startUsd: baseline.portfolio.totalUsdEstimate, nowUsd: now.totalUsdEstimate };
    } catch {
      return { startUsd: null, nowUsd: null };
    }
  },
  endsAt({ run }) {
    const ms = resolveFrozenDeadlineMs(run.startedAt?.toISOString() ?? null, run.contractSnapshotJson);
    return ms === null ? null : new Date(ms);
  },
  blocking: async (missionId) => (await import("@vex-agent/db/repos/cloud-handovers.js")).findBlockingHandover(missionId),
  quiet: async (mission) => (await import("@vex-agent/engine/mission/cloud-handover.js")).readMissionQuiet(mission),
  record: async (row) => (await import("@vex-agent/engine/mission/cloud-handover.js")).recordMissionHandover(row),
  settle: async (requestKey, from, to) =>
    (await import("@vex-agent/db/repos/cloud-handovers.js")).settleHandover(requestKey, from, to),
};
