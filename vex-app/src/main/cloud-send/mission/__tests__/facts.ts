/** A small ended mission that swapped once on Base, for the tests here. */

import type { MissionHandoverFacts } from "@vex-agent/db/repos/mission-handover-facts.js";

type Over = Partial<MissionHandoverFacts["mission"]> & { readonly run?: MissionHandoverFacts["run"] };

export function facts({ run, ...mission }: Over = {}, over: Partial<MissionHandoverFacts> = {}): MissionHandoverFacts {
  return {
    mission: {
      id: "m1", rootSessionId: "s1", status: "completed", title: "Funding", goal: "Trade ETH.", constraintsJson: {},
      successCriteriaJson: ["Up 5%"], stopConditionsJson: ["Down 5%"], riskProfile: "low", capitalSourceJson: {},
      allowedProtocols: ["uniswap"], allowedChains: ["base"], allowedWallets: [], createdAt: "2026-12-27T10:00:00.000Z",
      updatedAt: "2026-12-27T10:00:00.000Z", approvedAt: null, acceptedContractHash: null, acceptedContractAt: null,
      acceptedContractBy: null, contractHashVersion: null, renewedFromMissionId: null, ...mission,
    },
    run: run ?? {
      id: "r1", status: "stopped", startedAt: new Date("2026-12-27T10:00:00.000Z"), endedAt: new Date("2026-12-28T11:00:00.000Z"),
      baselineJson: null, contractSnapshotJson: null,
    },
    used: [{ toolId: "uniswap.swap.execute", chainId: "8453", chain: null, environment: null }],
    usedLighter: [], orders: [], pairs: [], positions: [], positionsUnread: false, otherPositions: [],
    done: [], recent: [], bought: [], failed: 0,
    ...over,
  };
}
