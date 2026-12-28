import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn(async (_channel: string, _envelope: { requestId: string; payload: unknown }) => ({ ok: true, data: {} }));
vi.mock("electron", () => ({ ipcRenderer: { invoke, on: vi.fn(), removeListener: vi.fn(), send: vi.fn() } }));

const { cloudSend } = await import("../shell/cloud-send.js");
const { CH } = await import("../../shared/ipc/channels.js");

beforeEach(() => invoke.mockClear());

describe("the cloudSend bridge", () => {
  it("offers these calls, each on its own channel", async () => {
    expect(Object.keys(cloudSend).sort()).toEqual([
      "chat", "continueChat", "continueMission", "mission", "missionHandover", "openContinued", "openMission", "openReview",
      "options", "sendItems", "sendMissionAgain", "summarizeChat", "takeBackMission",
    ]);
    await cloudSend.options();
    await cloudSend.openReview();
    await cloudSend.sendItems({ picks: [{ kind: "memory", id: "1", seal: "s", text: "Edited." }] });
    await cloudSend.summarizeChat({ sessionId: "c", useModel: true }).promise;
    await cloudSend.chat({ sessionId: "c" });
    await cloudSend.continueChat({ sessionId: "c", seal: "s", text: "Note." });
    await cloudSend.openContinued({ sessionId: "c" });
    const mission = { sessionId: "c", missionId: "m" };
    await cloudSend.mission({ sessionId: "c" });
    await cloudSend.continueMission({ ...mission, seal: "s", progress: "Note." });
    await cloudSend.sendMissionAgain(mission);
    await cloudSend.openMission(mission);
    await cloudSend.missionHandover(mission);
    await cloudSend.takeBackMission({ ...mission, confirmed: false });
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([
      CH.cloudSend.options, CH.cloudSend.openReview, CH.cloudSend.send, CH.cloudSend.summarizeChat,
      CH.cloudSend.chat, CH.cloudSend.continueChat, CH.cloudSend.openContinued,
      CH.cloudSend.mission, CH.cloudSend.continueMission, CH.cloudSend.sendMissionAgain, CH.cloudSend.openMission,
      CH.cloudSend.missionHandover, CH.cloudSend.takeBackMission,
    ]);
  });

  it("refuses content beside an id, so nothing but edited words can cross", async () => {
    const extra = { kind: "wallet", id: "1", seal: "s", address: "0xabc" } as { kind: "wallet"; id: string; seal: string };
    expect((await cloudSend.sendItems({ picks: [extra] })).ok).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("cancels its own summary by request id", async () => {
    const call = cloudSend.summarizeChat({ sessionId: "c", useModel: true });
    call.cancel();
    await call.promise;
    const [first, second] = invoke.mock.calls;
    expect(second?.[0]).toBe(CH.cancel);
    expect(second?.[1].payload).toEqual({ correlationId: first?.[1].requestId });
  });
});
