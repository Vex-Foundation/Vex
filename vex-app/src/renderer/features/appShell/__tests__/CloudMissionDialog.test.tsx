// @vitest-environment jsdom
/** "Continue in VEX Cloud" for a mission: what is shown, what a press does, and the way back. */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CloudMissionContinueInput,
  CloudMissionInput,
  CloudMissionSent,
  CloudMissionState,
  CloudMissionTakeBackInput,
  CloudMissionTakeBackResult,
  CloudMissionView,
} from "@shared/schemas/cloud-mission.js";
import { useUiStore } from "../../../stores/uiStore.js";
import { CloudContinueControl } from "../CloudContinueControl.js";
import { FREE, HANDED, HANDED_KEYS, MISSION, UNSURE } from "../cloud-mission-copy.js";

const ID = "00000000-0000-4000-8000-0000000000e1";
const READY: CloudMissionView = {
  status: "ready", missionId: "m1", title: "Funding", goal: "Trade ETH.", running: true, goesOn: ["Lighter"], cannotGoOn: ["Pendle"],
  staysBehind: ["Open order: sell 0.1 ETH at 2000, on Lighter."], notes: ["Its name is long."], progress: "It ran a day.", seal: "seal-1",
};
const handed = (state: CloudMissionState): CloudMissionView => ({ status: "handed_over", missionId: "m1", state });
const refused = (problem: "unavailable" | "mission_not_quiet" | "mission_cannot_move" | "not_connected", message: string) => ({
  status: "refused" as const, problem, message, items: [],
});
const good = <T,>(data: T) => ({ ok: true as const, data });

let view: CloudMissionView;
const go = vi.fn(async (_input: CloudMissionContinueInput) => good<CloudMissionSent>({ status: "sent", expiresAt: "2027-01-04T12:00:00.000Z", opened: true }));
const again = vi.fn(async (_input: CloudMissionInput) => good<CloudMissionSent>({ status: "sent", expiresAt: "2027-01-04T12:00:00.000Z", opened: true }));
const back = vi.fn(async (_input: CloudMissionTakeBackInput) => good<CloudMissionTakeBackResult>({ status: "free" }));
const openMission = vi.fn(async (_input: CloudMissionInput) => good({ status: "opened" as const }));

beforeEach(() => {
  view = READY;
  for (const call of [go, again, back, openMission]) call.mockClear();
  Object.defineProperty(window, "vex", {
    configurable: true,
    value: {
      sessions: { get: async () => good({ id: ID, mode: "mission", permission: "full", title: "Funding" }) },
      cloudLink: { view: async () => good({ status: "connected", account: "ada@example.com", expiresAt: "2027-06-01T00:00:00.000Z" }) },
      cloudSend: {
        mission: async () => good(view), continueMission: go, sendMissionAgain: again, takeBackMission: back, openMission,
        missionHandover: async () => good({ state: null }),
      },
    },
  });
});
afterEach(cleanup);

async function open(): Promise<void> {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CloudContinueControl activeSessionId={ID} />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole("button", { name: MISSION.name }));
}
const press = async (name: string): Promise<void> => {
  fireEvent.click(await screen.findByRole("button", { name }));
};
const names = (): (string | null)[] => [...document.querySelectorAll("dialog button")].map((one) => one.textContent).filter((text) => text !== "");

describe("a mission that can move", () => {
  it("says what goes, what does not and what it needs, and sends nothing by itself", async () => {
    await open();
    for (const text of [MISSION.stops, "Lighter", "Pendle", "Open order: sell 0.1 ETH at 2000, on Lighter.", MISSION.mayMiss, "Its name is long.", ...MISSION.needsList, ...MISSION.facts])
      expect(await screen.findByText(text)).toBeTruthy();
    expect(go).not.toHaveBeenCalled();
  });

  it("sends the edited note and shows where the mission is", async () => {
    await open();
    fireEvent.change(await screen.findByRole("textbox", { name: MISSION.noteLabel }), { target: { value: "Mine." } });
    go.mockImplementationOnce(async () => {
      view = handed("offered");
      return good({ status: "sent", expiresAt: "2027-01-04T12:00:00.000Z", opened: false });
    });
    await press(MISSION.stopAndGo);
    expect(await screen.findByRole("heading", { name: HANDED.offered.title })).toBeTruthy();
    expect(go.mock.calls).toEqual([[{ sessionId: ID, missionId: "m1", seal: "seal-1", progress: "Mine." }]]);
    expect(await screen.findByText(/January 4, 2027/)).toBeTruthy();
    expect(screen.getByText(HANDED_KEYS.notOpened)).toBeTruthy();
    await press(HANDED_KEYS.open);
    await waitFor(() => expect(screen.queryByText(HANDED_KEYS.notOpened)).toBeNull());
  });

  it("keeps the note and says that the mission is stopped now after a refusal", async () => {
    await open();
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "Mine." } });
    go.mockImplementationOnce(async () => {
      view = { ...READY, running: false, seal: "seal-2" };
      return good(refused("mission_not_quiet", "Nothing was sent: an order is open."));
    });
    await press(MISSION.stopAndGo);
    expect((await screen.findAllByText("Nothing was sent: an order is open.")).length).toBeGreaterThan(0);
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("Mine.");
    expect(screen.getByText(MISSION.stopped)).toBeTruthy();
    fireEvent.click(document.querySelector('dialog [data-vex-button="primary"]') as HTMLElement);
    await waitFor(() => expect(go).toHaveBeenLastCalledWith({ sessionId: ID, missionId: "m1", seal: "seal-2", progress: "Mine." }));
  });

  it("holds a note that is too long", async () => {
    await open();
    fireEvent.change(await screen.findByRole("textbox"), { target: { value: "x".repeat(4_001) } });
    expect(screen.getByRole<HTMLButtonElement>("button", { name: MISSION.stopAndGo }).disabled).toBe(true);
  });
});

describe("a mission that cannot move", () => {
  it("says why and offers no way to send it", async () => {
    view = refused("mission_cannot_move", "VEX Cloud has no Pendle.");
    await open();
    expect((await screen.findAllByText("VEX Cloud has no Pendle.")).length).toBeGreaterThan(0);
    await waitFor(() => expect(names()).toEqual([MISSION.cancel]));
  });

  it("leads to Settings when it is not connected", async () => {
    view = refused("not_connected", "Connect first.");
    await open();
    await press(MISSION.settings);
    expect(useUiStore.getState().shellRoute).toMatchObject({ kind: "settings", section: "cloudLink" });
  });
});

describe("a mission that was sent", () => {
  it("without a clear answer: again, or back", async () => {
    view = handed("sending");
    await open();
    again.mockImplementationOnce(async () => {
      view = handed("offered");
      return good({ status: "sent", expiresAt: "2027-01-04T12:00:00.000Z", opened: true });
    });
    await press(HANDED_KEYS.again);
    expect(await screen.findByRole("heading", { name: HANDED.offered.title })).toBeTruthy();
    expect(go).not.toHaveBeenCalled();
  });

  it("comes back in one press when VEX Cloud gives it back", async () => {
    view = handed("offered");
    await open();
    await press(HANDED_KEYS.takeBack);
    expect(await screen.findByRole("heading", { name: FREE.title })).toBeTruthy();
    expect(back.mock.calls).toEqual([[{ sessionId: ID, missionId: "m1", confirmed: false }]]);
  });

  it("comes back without an answer only after the user said they looked", async () => {
    view = handed("offered");
    await open();
    back.mockImplementationOnce(async () => good({ status: "unsure" }));
    await press(HANDED_KEYS.takeBack);
    expect(await screen.findByRole("heading", { name: UNSURE.title })).toBeTruthy();
    expect(back).toHaveBeenCalledTimes(1);
    await press(UNSURE.back);
    expect(await screen.findByRole("heading", { name: HANDED.offered.title })).toBeTruthy();
    back.mockImplementationOnce(async () => good({ status: "unsure" }));
    await press(HANDED_KEYS.takeBack);
    await press(UNSURE.confirm);
    expect(await screen.findByText(FREE.lineChecked)).toBeTruthy();
    expect(back).toHaveBeenLastCalledWith({ sessionId: ID, missionId: "m1", confirmed: true });
  });

  it("offers no confirmation without an answer", async () => {
    view = handed("offered");
    await open();
    back.mockImplementationOnce(async () => good(refused("unavailable", "VEX Cloud gave no answer.")));
    await press(HANDED_KEYS.takeBack);
    expect((await screen.findAllByText("VEX Cloud gave no answer.")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: UNSURE.confirm })).toBeNull();
    // Nor is it left standing when the answer is lost after the question.
    back.mockImplementationOnce(async () => good({ status: "unsure" }));
    await press(HANDED_KEYS.takeBack);
    back.mockImplementationOnce(async () => good(refused("unavailable", "VEX Cloud gave no answer.")));
    await press(UNSURE.confirm);
    expect(await screen.findByRole("heading", { name: HANDED.offered.title })).toBeTruthy();
    expect(screen.queryByRole("button", { name: UNSURE.confirm })).toBeNull();
  });

  it("never comes back once it was started", async () => {
    view = handed("offered");
    await open();
    back.mockImplementationOnce(async () => {
      view = handed("started");
      return good({ status: "started" });
    });
    await press(HANDED_KEYS.takeBack);
    expect(await screen.findByRole("heading", { name: HANDED.started.title })).toBeTruthy();
    expect(names()).toEqual([HANDED_KEYS.close, HANDED_KEYS.open]);
  });
});
