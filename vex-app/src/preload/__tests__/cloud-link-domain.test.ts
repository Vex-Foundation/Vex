import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn(async (_channel: string, _envelope: unknown) => ({ ok: true, data: { status: "locked" } }));
vi.mock("electron", () => ({ ipcRenderer: { invoke, on: vi.fn(), removeListener: vi.fn(), send: vi.fn() } }));

const { cloudLink } = await import("../shell/cloud-link.js");
const { CH } = await import("../../shared/ipc/channels.js");

beforeEach(() => invoke.mockClear());

describe("the cloudLink bridge", () => {
  it("offers these six calls, each on its own channel", async () => {
    expect(Object.keys(cloudLink).sort()).toEqual(["answer", "cancel", "disconnect", "refresh", "start", "view"]);
    for (const name of ["view", "refresh", "start", "cancel", "disconnect"] as const) {
      await cloudLink[name]();
      expect(invoke.mock.lastCall?.[0]).toBe(CH.cloudLink[name]);
    }
    await cloudLink.answer({ mine: true });
    expect(invoke.mock.lastCall?.[0]).toBe(CH.cloudLink.answer);
  });

  it("refuses anything beside the answer, so no address or pass can be sent", async () => {
    const extra = { mine: true, url: "https://evil.test" } as { mine: boolean };
    expect((await cloudLink.answer(extra)).ok).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });
});
