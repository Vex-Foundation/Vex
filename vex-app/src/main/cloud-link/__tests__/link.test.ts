import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { CloudLinkRead, StoredCloudLink } from "../../secrets/cloud-link-credential.js";
import type { CloudLinkApi, CloudLinkCall, ExchangeRequest } from "../api-client.js";
import { type CloudLinkDeps, createCloudLink } from "../link.js";

const ACCOUNT = "me@example.com";
const EXPIRES = "2027-12-26T00:00:00.000Z";
const CODE = "c".repeat(43);
const down = { ok: false, failure: "unavailable" } as const;
const ended = { ok: false, failure: "link_ended" } as const;

/** One computer: its vault, its browser, and a Cloud that answers what the test says. */
function computer(over: Partial<CloudLinkApi> = {}) {
  let vault: StoredCloudLink | null = null;
  let locked = false;
  let comeBack: (code: string | null) => void = () => undefined;
  const closed = vi.fn();
  const opened: URL[] = [];
  const exchange = vi.fn(async (_request: ExchangeRequest, _signal: AbortSignal) => ({
    ok: true as const,
    value: { linkId: "link-1", account: { email: ACCOUNT, wallet: null } },
  }));
  const api = {
    exchange,
    confirm: vi.fn(async () => ({ ok: true as const, value: { expiresAt: EXPIRES } })),
    status: vi.fn(async () => ({ ok: true as const, value: { status: "active" as const, expiresAt: EXPIRES } })),
    end: vi.fn(async () => ({ ok: true as const, value: { status: "revoked" as const } })),
    withdrawImport: vi.fn(async () => ({ ok: true as const, value: { status: "unknown" as const } })),
    ...over,
  };
  const gone = new Set<string>();
  const deps: CloudLinkDeps = {
    api,
    read: async (): Promise<CloudLinkRead> =>
      locked ? { kind: "locked" } : vault === null ? { kind: "none" } : { kind: "link", link: vault },
    write: async (link) => {
      if (locked) throw new Error("locked");
      vault = link;
    },
    end: async (linkId) => {
      if (locked) throw new Error("locked");
      vault = null;
      gone.add(linkId);
    },
    hasEnded: async (linkId) => gone.has(linkId),
    listen: async () => ({
      port: 51234,
      code: new Promise((resolve) => {
        comeBack = resolve;
      }),
      close: () => {
        closed();
        comeBack(null);
      },
    }),
    openBrowser: async (url) => {
      opened.push(new URL(url));
    },
    comeForward: vi.fn(),
    origin: () => "https://cloud.test",
    computer: { platform: "macos", appVersion: "0.5.0" },
    wait: async () => undefined,
  };
  const link = createCloudLink(deps);
  return {
    link,
    api,
    deps,
    opened,
    closed,
    vault: () => vault,
    put: (value: StoredCloudLink | null) => {
      vault = value;
    },
    lock: () => {
      locked = true;
    },
    approve: async () => {
      comeBack(CODE);
      await vi.waitFor(async () => expect((await link.view()).status).not.toBe("waiting"));
    },
  };
}

const saved = (status: StoredCloudLink["status"]): StoredCloudLink => ({
  linkId: "link-1",
  pass: `vxd_${"p".repeat(43)}`,
  account: ACCOUNT,
  expiresAt: EXPIRES,
  status,
});

describe("connecting", () => {
  it("opens the page, asks about the account, and saves the link only after a yes", async () => {
    const pc = computer();
    expect(await pc.link.start()).toEqual({ status: "waiting" });
    await pc.approve();
    expect(await pc.link.view()).toEqual({ status: "asking", account: ACCOUNT });
    expect(pc.vault()).toBeNull();
    expect(pc.api.confirm).not.toHaveBeenCalled();
    expect(await pc.link.answer(true)).toEqual({ status: "connected", account: ACCOUNT, expiresAt: EXPIRES });
    expect(pc.vault()?.status).toBe("active");
  });

  it("comes to the front once the browser is done, and not when it never came back", async () => {
    const pc = computer();
    await pc.link.start();
    expect(pc.deps.comeForward).not.toHaveBeenCalled();
    await pc.approve();
    expect(pc.deps.comeForward).toHaveBeenCalledTimes(1);
    const cancelled = computer();
    await cancelled.link.start();
    await cancelled.link.cancel();
    expect(cancelled.deps.comeForward).not.toHaveBeenCalled();
  });

  it("puts no secret and no name in the address, and proves itself in the exchange", async () => {
    const pc = computer();
    await pc.link.start();
    await pc.approve();
    const url = pc.opened[0];
    const sent = vi.mocked(pc.api.exchange).mock.calls[0]?.[0] as ExchangeRequest;
    expect(url?.origin).toBe("https://cloud.test");
    expect([...(url?.searchParams.keys() ?? [])].sort()).toEqual(["challenge", "port", "state"]);
    expect(url?.searchParams.get("challenge")).toBe(createHash("sha256").update(sent.proof).digest("base64url"));
    expect(url?.href).not.toContain(sent.proof);
    await pc.link.answer(true);
    const pass = pc.vault()?.pass ?? "";
    expect(sent.passHash).toBe(createHash("sha256").update(pass).digest("hex"));
    expect(JSON.stringify(sent)).not.toContain(pass);
  });

  it("no, it is not my account: the link is ended and nothing is saved", async () => {
    const pc = computer();
    await pc.link.start();
    await pc.approve();
    expect(await pc.link.answer(false)).toEqual({ status: "none", problem: null });
    expect(pc.api.end).toHaveBeenCalledOnce();
    expect(pc.api.confirm).not.toHaveBeenCalled();
    expect(pc.vault()).toBeNull();
  });

  it("repeats the exchange while Cloud cannot answer, with the same pass", async () => {
    let calls = 0;
    const exchange = vi.fn(async (_request: ExchangeRequest): Promise<CloudLinkCall<{ linkId: string; account: { email: string | null; wallet: string | null } }>> =>
      ++calls < 3 ? down : { ok: true, value: { linkId: "l", account: { email: null, wallet: "0xabc" } } },
    );
    const pc = computer({ exchange });
    await pc.link.start();
    await pc.approve();
    expect(await pc.link.view()).toEqual({ status: "asking", account: "0xabc" });
    expect(new Set(exchange.mock.calls.map(([request]) => request.passHash)).size).toBe(1);
  });

  it("a refused code and a browser that never returns say so", async () => {
    const refused = computer({ exchange: async () => ({ ok: false, failure: "invalid_code" }) });
    await refused.link.start();
    await refused.approve();
    expect(await refused.link.view()).toEqual({ status: "none", problem: "invalid_code" });
    const silent = computer();
    await silent.link.start();
    silent.closed.mockClear();
    await silent.link.cancel();
    expect(silent.closed).toHaveBeenCalled();
    expect(await silent.link.view()).toEqual({ status: "none", problem: null });
  });

  it("a second start changes nothing while one is running", async () => {
    const pc = computer();
    await pc.link.start();
    await pc.link.start();
    expect(pc.opened).toHaveLength(1);
  });

  it("cancelled while Cloud was answering: the link it made is ended", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const exchange = vi.fn(async () => {
      await gate;
      return { ok: true as const, value: { linkId: "l", account: { email: ACCOUNT, wallet: null } } };
    });
    const pc = computer({ exchange });
    await pc.link.start();
    void pc.approve().catch(() => undefined);
    await vi.waitFor(() => expect(exchange).toHaveBeenCalled());
    await pc.link.cancel();
    release();
    await vi.waitFor(() => expect(pc.api.end).toHaveBeenCalledOnce());
    expect((await pc.link.view()).status).toBe("none");
  });

  it("does not start while the vault is locked", async () => {
    const pc = computer();
    pc.lock();
    expect(await pc.link.start()).toEqual({ status: "locked" });
    expect(pc.opened).toEqual([]);
  });
});

describe("an answer that never arrived", () => {
  it("a confirm is asked again later, and a new start does not forget the link", async () => {
    let up = false;
    const confirm = vi.fn(async (): Promise<CloudLinkCall<{ expiresAt: string }>> => (up ? { ok: true, value: { expiresAt: EXPIRES } } : down));
    const pc = computer({ confirm });
    await pc.link.start();
    await pc.approve();
    expect(await pc.link.answer(true)).toEqual({ status: "none", problem: "unavailable" });
    expect(pc.vault()?.status).toBe("confirming");
    await pc.link.start();
    expect(pc.opened).toHaveLength(1);
    up = true;
    expect((await pc.link.refresh()).status).toBe("connected");
  });

  it("a disconnect stops the link here at once and finishes in Cloud later", async () => {
    let up = false;
    const pc = computer({ end: async () => (up ? { ok: true, value: { status: "revoked" } } : down) });
    pc.put(saved("active"));
    expect(await pc.link.disconnect()).toEqual({ status: "ending", account: ACCOUNT });
    expect(pc.vault()?.status).toBe("ending");
    up = true;
    expect(await pc.link.refresh()).toEqual({ status: "none", problem: null });
    expect(pc.vault()).toBeNull();
  });
});

describe("a saved link", () => {
  it("disconnected while an old confirm is still being answered: it stays disconnected", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const confirm = vi.fn(async () => {
      await gate;
      return { ok: true as const, value: { expiresAt: EXPIRES } };
    });
    const pc = computer({ confirm });
    pc.put(saved("confirming"));
    const refreshing = pc.link.refresh();
    await vi.waitFor(() => expect(confirm).toHaveBeenCalled());
    const ending = pc.link.disconnect();
    release();
    await refreshing;
    expect((await ending).status).toBe("none");
    expect(pc.vault()).toBeNull();
  });

  it("is kept when Cloud cannot be reached, and removed when Cloud says it ended", async () => {
    const offline = computer({ status: async () => down });
    offline.put(saved("active"));
    expect((await offline.link.refresh()).status).toBe("connected");
    expect(offline.vault()).not.toBeNull();
    const revoked = computer({ status: async () => ended });
    revoked.put(saved("active"));
    expect(await revoked.link.refresh()).toEqual({ status: "none", problem: "link_ended" });
    expect(revoked.vault()).toBeNull();
  });
});

describe("using the link", () => {
  it("lends the pass only while connected", async () => {
    const step = vi.fn(async () => ({ ok: true as const, value: 1 }));
    const pc = computer();
    expect(await pc.link.use(step)).toEqual({ kind: "not_connected" });
    for (const status of ["confirming", "ending"] as const) {
      pc.put(saved(status));
      expect(await pc.link.use(step)).toEqual({ kind: "not_connected" });
    }
    expect(step).not.toHaveBeenCalled();
    pc.put(saved("active"));
    expect(await pc.link.use(step)).toEqual({ kind: "done", result: { ok: true, value: 1 } });
    expect(step).toHaveBeenCalledWith({ linkId: "link-1", pass: saved("active").pass, signal: expect.any(AbortSignal) });
    pc.lock();
    expect(await pc.link.use(step)).toEqual({ kind: "locked" });
  });

  it("removes the link when Cloud says it ended", async () => {
    const pc = computer();
    pc.put(saved("active"));
    expect(await pc.link.use(async () => ended)).toEqual({ kind: "done", result: ended });
    expect(pc.vault()).toBeNull();
    expect(await pc.link.view()).toEqual({ status: "none", problem: "link_ended" });
  });

  it.each(["disconnect", "stop"] as const)("%s ends a use at once, and one still waiting never starts", async (how) => {
    const pc = computer();
    pc.put(saved("active"));
    const started = vi.fn();
    const running = pc.link.use(async ({ signal }) => {
      started();
      await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
      return down;
    });
    const waiting = vi.fn(async () => down);
    const second = pc.link.use(waiting);
    await vi.waitFor(() => expect(started).toHaveBeenCalled());
    const ending = pc.link[how]();
    expect(await running).toEqual({ kind: "stopped" });
    expect(await second).toEqual({ kind: "stopped" });
    expect(waiting).not.toHaveBeenCalled();
    await ending;
    expect(pc.vault()).toEqual(how === "disconnect" ? null : saved("active"));
  });
});

describe("whether Cloud confirmed that a link ended", () => {
  it("knows it from a disconnect that was answered, never from one that was not", async () => {
    let up = false;
    const pc = computer({ end: async () => (up ? { ok: true, value: { status: "revoked" } } : down) });
    pc.put(saved("active"));
    await pc.link.disconnect();
    expect(await pc.link.hasEnded("link-1")).toBe(false);
    up = true;
    await pc.link.refresh();
    expect(await pc.link.hasEnded("link-1")).toBe(true);
  });

  it("knows it when Cloud says that the pass ended, on any call", async () => {
    const told: ((pc: ReturnType<typeof computer>) => Promise<unknown>)[] = [
      (pc) => pc.link.refresh(),
      (pc) => pc.link.disconnect(),
      (pc) => pc.link.use(async () => ended),
    ];
    for (const tell of told) {
      const pc = computer({ status: async () => ended, end: async () => ended });
      pc.put(saved("active"));
      await tell(pc);
      expect(pc.vault()).toBeNull();
      expect(await pc.link.hasEnded("link-1")).toBe(true);
    }
  });

  it("does not take a link that was removed here for one that ended", async () => {
    const pc = computer({ confirm: async () => ({ ok: false, failure: "not_available" }) });
    pc.put(saved("confirming"));
    await pc.link.refresh();
    expect(pc.vault()).toBeNull();
    expect(await pc.link.hasEnded("link-1")).toBe(false);
  });
});
